/**
 * Nightly alerts digest — price drops + status changes + relists (watchlist), new
 * listings (saved market bubbles incl. city alert rows), anonymous listing alerts
 * (price/status + `similar` new-inventory matching), and address watches.
 * ONE email per user (or lead email) per day per audience.
 *
 * Architecture: compare-at-read (spec docs/superpowers/specs/2026-06-10-granular-alerts-design.md).
 * Baselines: watchlist.list_price / last_known_status / terminal_since,
 * market_bubbles.notify_since + notified_keys (72h lookback dedup, migration 083),
 * listing_alerts.last_price / last_status / last_notified_at,
 * address_watches.last_listing_key.
 * Cadence is DAILY — it piggybacks the once-a-day sync and matches the 24h data
 * freshness rule (CLAUDE.md §4). No realtime claims.
 *
 * Consent: a digest is suppressed by profiles.marketing_opt_out (master), by the per-stream
 * "Saved home & area alerts" toggle, or by an active "Pause all emails for 30 days" — all
 * three via canSendAlerts (src/lib/email/sendPolicy.ts). Cadence deliberately does NOT
 * suppress it; see that function for why. A suppressed user still has their baselines
 * advanced, so re-subscribing never dumps a backlog. The anonymous listing-alert and
 * address-watch phases are email-keyed leads with their own one-click unsubscribe and are
 * outside email_prefs (which is keyed by user_id).
 *
 * Compliance: deterministic comparisons only — no LLM touches listing data (§4).
 * Sold prices NEVER appear in email (the sold row is a tease linking to the
 * gated listing page); the listing brokerage is shown on every row. Relist rows
 * show only the NEW ACTIVE (IDX/public) campaign's facts.
 * Idempotent: baselines/watermarks advance only after the provider ACCEPTS the send, so a
 * rejection retries tomorrow instead of eating the alert. "Accepts" is load-bearing — the
 * Resend SDK returns API errors in `{ error }` instead of throwing, so a try/catch here
 * counted rate-limited and over-quota sends as delivered and advanced the watermark past
 * news the subscriber never saw (2026-09, ~35 of ~124 digests a night). Every send now
 * goes through the pacer in src/lib/alerts/sendPacer.ts, which checks that field.
 *
 * Invoke: npx tsx scripts/worker/alerts.ts
 * Env:    SUPABASE_SERVICE_ROLE_KEY, NEXT_PUBLIC_SUPABASE_URL,
 *         TYPESENSE_ADMIN_API_KEY, RESEND_API_KEY,
 *         (optional) ALERTS_FROM_EMAIL, NEXT_PUBLIC_SITE_URL
 */

import 'dotenv/config';
import { createSendPacer, type SendPacer } from '@/lib/alerts/sendPacer';
import Typesense, { Client } from 'typesense';
import { getServiceRoleClient } from '@/lib/supabase/client';
import { buildAreaClause } from '@/lib/bubbles/stats';
import { fetchCatchmentPrograms } from '@/lib/schools/catchmentPrograms';
import { buildTransactionClause, SALE_PRICE_FLOOR } from '@/lib/filters/fundamentals';
import { bubbleAlertFilter } from '@/lib/alerts/bubbleFilterClause';
import { aboveGradeBedsRangeClause } from '@/lib/filters/filterRegistry';
import { pickScore, sanePriceCut, type PickEstimate } from '@/lib/alerts/pickRank';
import { isBackOnMarket } from '@/lib/alerts/pickAngles';
import {
  classifyStatusChange,
  isRelistScanBaseline,
  isTerminalStatus,
  resolvedBaseline,
} from '@/lib/alerts/transitions';
import {
  advanceNotifiedKeys,
  buildBubbleSections,
  bubbleSearchSinceMs,
  compareBubbleSpecificity,
  filterFreshMatches,
  parseNotifiedKeys,
  type BubbleMatches,
  type NewListingAlert,
  type NotifiedKey,
} from '@/lib/alerts/bubbleDigest';
import {
  renderAlertsDigest,
  type DigestPayload,
  type DropAlert,
  type StatusChangeAlert,
} from '@/lib/alerts/digest';
import {
  renderListingAlertEmail,
  type ListingAlertChange,
  type SimilarMatch,
  type SimilarSection,
} from '@/lib/alerts/listingAlertEmail';
import { classifyAddressWatch } from '@/lib/alerts/addressWatch';
import { renderAddressWatchEmail, type AddressWatchHit } from '@/lib/alerts/addressWatchEmail';
import { qualifiesAsDrop } from '@/lib/alerts/dropPolicy';
import { isLeaseTransaction } from '@/lib/search/searchRows';
import { findRelists, type RelistTargetFull } from '@/lib/watchlist/relistLookup';
import { addressesMatch, parseAddress } from '@/lib/watchlist/disposition';
import { unsubscribeUrl, marketingUnsubscribeUrl, emailActionUrl } from '@/lib/alerts/unsubscribe';
import { FILTER_PRESETS, PERSONA_PRESETS, briefActionUrl } from '@/lib/alerts/briefAction';
import { DESCRIPTION_SEARCH_PARAMS } from '@/lib/filters/descriptionFilters';
import { digestPersona } from '@/lib/alerts/digestPersona';
import type { FilterChipLink, PersonaSwitchLink } from '@/lib/alerts/digest';
import type { PersonaType } from '@/lib/personas/personaConfig';
import { undeliverableReason } from '@/lib/email/deliverability';
import { digestCadence } from '@/lib/email/digestCadence';
import { shouldAsk, suggestPart, wholeCityToNarrow } from '@/lib/areas/narrowAsk';
import { loadAsks, loadOpensByFeedCity, markShown } from '@/lib/areas/narrowAskStore';
import { narrowPageUrl } from '@/lib/areas/narrowLink';
import { partNamed } from '@/lib/dashboard/cityParts';
import type { NarrowAreaAsk } from '@/lib/alerts/digest';
import { SENDERS } from '@/lib/alerts/senders';
import {
  alertsFrequency,
  canSendAlerts,
  chosenAlertsFrequency,
  digestDueToday,
  DIGEST_MESSAGE_ID,
  type EmailPrefsRow,
} from '@/lib/email/sendPolicy';
import { EMAIL_METRICS, recordEmailSendMetrics } from '@/lib/ops/emailSendMetrics';
import { runPriceAlertsPhase } from './priceAlertPhase';
import { runOpenHouseAlertsPhase } from './openHouseAlertPhase';
import { enqueuePushes } from './pushEnqueue';

const TYPESENSE_HOST = '9uyapwh6e5qmvl34p-1.a1.typesense.net';
const TYPESENSE_PORT = 443;
const FROM = SENDERS.alerts.from;
const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.pureproperty.ca').replace(/\/$/, '');
/**
 * Sale scope for the unfiltered ('all') new-listing search — the exact clause bubble
 * stats uses (src/lib/bubbles/stats.ts), which this line's comment already claimed but
 * did not carry. The price floor alone was doing two jobs badly: it inferred "this is a
 * sale" from "this costs a lot", so a commercial lease quoted ANNUALLY (there is one at
 * ≥$100k today) was emailed as a new listing for sale. TransactionType says it exactly.
 */
const SALES_FLOOR = `${buildTransactionClause('sale')} && ListPrice:>=${SALE_PRICE_FLOOR}`;
/** Typesense's own per_page ceiling. */
const BUBBLE_PAGE_SIZE = 250;
/**
 * Candidate pool per area per night — how many of tonight's new listings we rank before
 * picking six. NOT a display cap: BUBBLE_EMAIL_ROW_CAP still bounds the email at six rows.
 *
 * 100 was too small for the one area that matters most. Toronto enters ~268 new sale
 * listings a night (measured 2026-09-12) and 82 of 189 alerting accounts follow it, while
 * every other subscribed area sits under 75. Ranking the newest 100 of 268 is not a
 * sample of the best — over that same night only 6 of the 20 best-priced listings fell
 * inside the newest 100, because recency and value are close to independent.
 *
 * 500 clears the busiest real area by 1.9x, so `matches.length` is the exact count
 * everywhere in practice and the "+" in the email effectively stops appearing.
 *
 * It is a per-DAY figure. A weekly reader's watermark is held across the week, so the
 * window grows and the pool is scaled to match — see poolCap below.
 */
const MAX_BUBBLE_FETCH = 500;
/** Absolute ceiling on that scaling: eight pages, enough for a held week of Toronto. */
const MAX_BUBBLE_POOL = 2000;
/** The terminal's description-search rules without the highlight fields the email never renders. */
const DESCRIPTION_ALERT_PARAMS = {
  query_by: DESCRIPTION_SEARCH_PARAMS.query_by,
  prefix: DESCRIPTION_SEARCH_PARAMS.prefix,
  num_typos: DESCRIPTION_SEARCH_PARAMS.num_typos,
  min_len_1typo: DESCRIPTION_SEARCH_PARAMS.min_len_1typo,
  min_len_2typo: DESCRIPTION_SEARCH_PARAMS.min_len_2typo,
  drop_tokens_threshold: DESCRIPTION_SEARCH_PARAMS.drop_tokens_threshold,
  typo_tokens_threshold: DESCRIPTION_SEARCH_PARAMS.typo_tokens_threshold,
};

interface WatchRow {
  id: string;
  user_id: string;
  listing_key: string;
  address: string | null;
  city: string | null;
  thumb: string | null;
  list_price: number | null;
  last_known_status: string | null;
  last_alerted_price: number | null;
  terminal_since: string | null;
}

interface BubbleRow {
  id: string;
  user_id: string;
  name: string;
  area_type: 'draw' | 'commute' | 'school' | 'city';
  polygon: [number, number][];
  source: { kind: string; schoolKey?: string; city?: string };
  notify_since: string | null;
  notified_keys: unknown;
  /** 'all' (default) | 'filtered' — apply the saved filter snapshot (migration 095). */
  alert_scope?: string;
  /** BubbleFiltersSnapshot jsonb — untyped at this boundary; bubbleAlertFilter parses defensively. */
  filters?: unknown;
  /** Only used to break ties in compareBubbleSpecificity — never in a query. */
  created_at?: string;
}

/** How long after a campaign dies without a transaction we keep scanning for a relist. */
const RELIST_SCAN_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;
/** multi_search batch size for the relist / address-watch lookups. */
const LOOKUP_BATCH = 40;

interface Current {
  price: number | null;
  status: string | null;
  address?: string;
  city?: string;
  thumb?: string;
  brokerage?: string;
  /** Feed TransactionType is a sale (not a lease) → a drop row offers the price opinion. */
  isSale?: boolean;
}

export function getTypesense(): Client {
  const key = process.env.TYPESENSE_ADMIN_API_KEY;
  if (!key) throw new Error('TYPESENSE_ADMIN_API_KEY is not set');
  return new Typesense.Client({
    nodes: [{ host: TYPESENSE_HOST, port: TYPESENSE_PORT, protocol: 'https' }],
    apiKey: key,
    connectionTimeoutSeconds: 10,
  });
}

/** Current state of a listing from the active `properties` index (null if gone). */
async function fetchCurrent(ts: Client, key: string): Promise<Current | null> {
  try {
    const doc = (await ts
      .collections('properties')
      .documents(key)
      .retrieve()) as Record<string, unknown>;
    const price = Number(doc.ListPrice);
    return {
      price: Number.isFinite(price) && price > 0 ? price : null,
      status: (doc.Status as string) ?? null,
      address: (doc.UnparsedAddress as string) || undefined,
      city: (doc.City as string) || undefined,
      thumb: (doc.thumbnailUrl as string) || (doc.primaryImageUrl as string) || undefined,
      brokerage: (doc.ListOfficeName as string) || undefined,
      isSale: typeof doc.TransactionType === 'string' && doc.TransactionType !== '' && !isLeaseTransaction(doc.TransactionType),
    };
  } catch {
    return null; // not in the active index (sold / off-market / removed)
  }
}

/** Was the vanished listing recorded as a SOLD deal? (sold_listings id = listing_key) */
async function fetchSoldHit(ts: Client, key: string): Promise<boolean> {
  try {
    const doc = (await ts
      .collections('sold_listings')
      .documents(key)
      .retrieve()) as Record<string, unknown>;
    return (doc.DealType as string) === 'sold';
  } catch {
    return false;
  }
}

interface ListingAlertRow {
  id: string;
  listing_key: string;
  email: string;
  address: string | null;
  city: string | null;
  kind: string; // price_status | relist | similar
  last_price: number | null;
  last_status: string | null;
  last_notified_at: string | null;
}

/** Anchor facts a `similar` subscription matches against (active index, else vault).
 *  `beds` is ABOVE-GRADE (total only as a fallback) — see fetchSimilarAnchor. */
interface SimilarAnchor {
  city: string;
  subtype: string;
  price: number;
  beds: number | null;
}

async function fetchSimilarAnchor(
  ts: Client,
  supabase: ReturnType<typeof getServiceRoleClient>,
  key: string
): Promise<SimilarAnchor | null> {
  // ABOVE-GRADE, falling back to the total when it is missing or 0 — the same rule
  // bedsLabel uses to RENDER beds and aboveGradeBedsClause uses to FILTER them. This read
  // BedroomsTotal until 2026-09-24, so a 3+1 anchor counted as a "4 bed" and its ±1 band
  // reached down to true 3-beds.
  const shape = (
    city: unknown, subtype: unknown, price: unknown, above: unknown, total: unknown
  ): SimilarAnchor | null => {
    const p = Number(price);
    if (!city || !subtype || !Number.isFinite(p) || p <= 0) return null;
    const a = Number(above);
    const t = Number(total);
    const b = Number.isFinite(a) && a > 0 ? a : Number.isFinite(t) && t > 0 ? t : null;
    return { city: String(city), subtype: String(subtype), price: p, beds: b };
  };
  try {
    const doc = (await ts.collections('properties').documents(key).retrieve()) as Record<string, unknown>;
    const a = shape(doc.City, doc.PropertySubType, doc.ListPrice, doc.BedroomsAboveGrade, doc.BedroomsTotal);
    if (a) return a;
  } catch {
    /* fall through to the vault — a similar sub should keep matching after the anchor sells */
  }
  try {
    const { data } = await supabase
      .from('listings')
      .select(
        'city:full_payload->>City, subtype:full_payload->>PropertySubType, price:full_payload->>ListPrice, ' +
          'above:full_payload->>BedroomsAboveGrade, beds:full_payload->>BedroomsTotal'
      )
      .eq('listing_key', key)
      .maybeSingle();
    const r = data as { city?: string; subtype?: string; price?: string; above?: string; beds?: string } | null;
    return r ? shape(r.city, r.subtype, r.price, r.above, r.beds) : null;
  } catch {
    return null;
  }
}

/** Escape a value for a backtick-quoted Typesense filter literal. */
const tsSafe = (s: string) => s.replace(/`/g, '');

/**
 * Listing-alerts phase — the ANONYMOUS email-capture leads (listing_alerts table), which
 * have no account so are invisible to the watchlist phase above. Same compare-at-read model:
 * seed a per-subscription baseline on first sight (silent), then email on a real price drop
 * or status change, advancing the baseline ONLY after a successful send (idempotent).
 * One digest per email address (a lead can watch several listings).
 *
 * `similar` subscriptions deliver new-inventory matching: active listings in the anchor's
 * City with the same PropertySubType, ask within ±20%, beds within ±1, that ENTERED after
 * the subscription's last_notified_at watermark. The watermark seeds silently on first
 * sight and advances ONLY after a successful send — so a quiet stretch keeps the window
 * open (late-published listings self-heal) and a Resend failure retries tomorrow.
 *
 * Exported + `dryRun` so it can be exercised in isolation without importing/running main()
 * (which would fire the live watchlist send). dryRun performs ZERO writes and ZERO sends.
 */
export async function runListingAlertsPhase(
  ts: Client,
  supabase: ReturnType<typeof getServiceRoleClient>,
  pacer: SendPacer,
  opts: { dryRun?: boolean } = {}
): Promise<{ processed: number; baselined: number; emailed: number; failed: number; similarMatched: number }> {
  const dryRun = !!opts.dryRun;
  const runStartIso = new Date().toISOString();

  // Page through active subscriptions (PostgREST caps a select at 1,000 rows).
  const rows: ListingAlertRow[] = [];
  const PAGE = 1000;
  let offset = 0;
  while (true) {
    const { data, error } = await supabase
      .from('listing_alerts')
      .select('id, listing_key, email, address, city, kind, last_price, last_status, last_notified_at')
      .eq('status', 'active')
      .order('id')
      .range(offset, offset + PAGE - 1);
    if (error) {
      // Pre-migration-051/052 deploys (missing table/columns) → skip the phase, never the run.
      console.warn(`[alerts] listing_alerts phase skipped: ${error.message}`);
      return { processed: 0, baselined: 0, emailed: 0, failed: 0, similarMatched: 0 };
    }
    const chunk = (data ?? []) as ListingAlertRow[];
    rows.push(...chunk);
    if (chunk.length < PAGE) break;
    offset += PAGE;
  }

  const similarRows = rows.filter((r) => r.kind === 'similar');
  const actionable = rows.filter((r) => r.kind !== 'similar');
  if (actionable.length === 0 && similarRows.length === 0) {
    return { processed: 0, baselined: 0, emailed: 0, failed: 0, similarMatched: 0 };
  }

  // Current state per distinct listing (one active-index lookup each).
  const currents = new Map<string, Current | null>();
  for (const key of new Set(actionable.map((r) => r.listing_key))) {
    currents.set(key, await fetchCurrent(ts, key));
  }
  // Vanished docs (baselined, non-terminal) get a sold-hit + vault-status fallback.
  const needsResolution = new Set<string>();
  for (const r of actionable) {
    if (currents.get(r.listing_key) === null && r.last_status !== null && !isTerminalStatus(r.last_status)) {
      needsResolution.add(r.listing_key);
    }
  }
  const soldHits = new Map<string, boolean>();
  const fallbackStatuses = new Map<string, string | null>();
  for (const key of needsResolution) {
    soldHits.set(key, await fetchSoldHit(ts, key));
    if (!soldHits.get(key)) {
      try {
        const { data } = await supabase
          .from('listings')
          .select('status:full_payload->>MlsStatus')
          .eq('listing_key', key)
          .maybeSingle();
        fallbackStatuses.set(key, (data as { status?: string } | null)?.status ?? null);
      } catch {
        fallbackStatuses.set(key, null);
      }
    }
  }

  interface Pending { id: string; patch: Record<string, unknown>; }
  const changesByEmail = new Map<string, ListingAlertChange[]>();
  const patchesByEmail = new Map<string, Pending[]>();
  const silentPatches: Pending[] = [];
  let baselined = 0;

  for (const r of actionable) {
    const cur = currents.get(r.listing_key) ?? null;

    // First sight → seed the baseline silently (no backlog email). For a listing that's
    // already gone (e.g. a `relist` sub on a de-listed home), store a resolved baseline so
    // a later back-on-market fires.
    if (r.last_status === null) {
      const initStatus =
        cur?.status ??
        (soldHits.get(r.listing_key) ? 'Sold' : fallbackStatuses.get(r.listing_key) || 'unavailable');
      if (!dryRun) silentPatches.push({ id: r.id, patch: { last_price: cur?.price ?? null, last_status: initStatus } });
      baselined++;
      continue;
    }

    const event = classifyStatusChange({
      prev: r.last_status,
      current: cur?.status ?? null,
      soldHit: soldHits.get(r.listing_key) ?? false,
      fallbackStatus: fallbackStatuses.get(r.listing_key) ?? null,
    });
    const drop =
      cur && cur.price != null && r.last_price != null && cur.price < r.last_price
        ? { oldPrice: r.last_price, newPrice: cur.price, opinion: cur.isSale === true }
        : null;

    if (event || drop) {
      const change: ListingAlertChange = {
        listing_key: r.listing_key,
        address: r.address || cur?.address || '',
        city: r.city || cur?.city || null,
        brokerage: cur?.brokerage ?? null,
        ...(drop ? { drop } : {}),
        ...(event ? { status: { kind: event.kind, detail: event.detail } } : {}),
      };
      changesByEmail.set(r.email, [...(changesByEmail.get(r.email) ?? []), change]);

      const patch: Record<string, unknown> = { last_notified_at: runStartIso };
      if (drop) patch.last_price = cur!.price;
      if (event) patch.last_status = resolvedBaseline(event) ?? cur?.status ?? r.last_status;
      else if (cur?.status != null) patch.last_status = cur.status;
      patchesByEmail.set(r.email, [...(patchesByEmail.get(r.email) ?? []), { id: r.id, patch }]);
    } else {
      // Silent baseline refresh — safe regardless of email outcome.
      const patch: Record<string, unknown> = {};
      if (cur?.price != null && cur.price !== r.last_price) patch.last_price = cur.price;
      if (cur?.status != null && cur.status !== r.last_status) patch.last_status = cur.status;
      if (Object.keys(patch).length && !dryRun) silentPatches.push({ id: r.id, patch });
    }
  }

  // ── `similar` subscriptions: new-inventory matching ────────────────────────
  const similarByEmail = new Map<string, SimilarSection[]>();
  let similarMatched = 0;
  const anchors = new Map<string, SimilarAnchor | null>();
  for (const r of similarRows) {
    // First sight → seed the watermark silently (no backlog of months-old "new" homes).
    if (r.last_notified_at === null) {
      if (!dryRun) silentPatches.push({ id: r.id, patch: { last_notified_at: runStartIso } });
      baselined++;
      continue;
    }
    if (!anchors.has(r.listing_key)) {
      anchors.set(r.listing_key, await fetchSimilarAnchor(ts, supabase, r.listing_key));
    }
    const anchor = anchors.get(r.listing_key);
    if (!anchor) continue; // anchor facts unavailable — nothing to match against

    const sinceMs = new Date(r.last_notified_at).getTime();
    const lo = Math.round(anchor.price * 0.8);
    const hi = Math.round(anchor.price * 1.2);
    // ±1 on ABOVE-GRADE beds. The band stays symmetric on purpose — a `similar`
    // subscription is a lead who clicked "homes like this" on ONE listing and never
    // stated a minimum, so 3 and 5 are both legitimate neighbours of a 4. What was wrong
    // was the FIELD: both sides read BedroomsTotal while every card renders above-grade,
    // so a 3+1 read as a 4 and the window reached true 3-beds.
    const bedsClause =
      anchor.beds != null
        ? ` && ${aboveGradeBedsRangeClause(Math.max(0, anchor.beds - 1), anchor.beds + 1)}`
        : '';
    try {
      const res = await ts.collections('properties').documents().search({
        q: '*',
        query_by: 'City',
        filter_by:
          `${SALES_FLOOR} && City:=\`${tsSafe(anchor.city)}\` && PropertySubType:=\`${tsSafe(anchor.subtype)}\`` +
          ` && ListPrice:>=${lo} && ListPrice:<=${hi}${bedsClause} && EntryTimestamp:>${sinceMs}`,
        sort_by: 'EntryTimestamp:desc',
        per_page: 7, // 6 shown + headroom for the anchor itself sneaking in
        include_fields:
          'id,UnparsedAddress,City,ListPrice,BedroomsAboveGrade,BedroomsTotal,BathroomsTotalInteger,ListOfficeName,EntryTimestamp',
      });
      const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
      const matches: SimilarMatch[] = (res.hits ?? [])
        .map((h) => h.document as Record<string, unknown>)
        .filter((d) => String(d.id ?? '') !== r.listing_key)
        .slice(0, 6)
        .map((d) => ({
          listing_key: String(d.id ?? ''),
          address: (d.UnparsedAddress as string) || 'New listing',
          city: (d.City as string) || null,
          price: num(d.ListPrice),
          // Render what the cards render: above-grade, total only as a fallback.
          beds: num(d.BedroomsAboveGrade) ?? num(d.BedroomsTotal),
          baths: num(d.BathroomsTotalInteger),
          brokerage: (d.ListOfficeName as string) || null,
        }));
      if (matches.length === 0) continue; // watermark stays open — late listings self-heal

      similarMatched += matches.length;
      const section: SimilarSection = {
        anchorAddress: r.address || 'a home you saved',
        anchorCity: r.city,
        matches,
      };
      similarByEmail.set(r.email, [...(similarByEmail.get(r.email) ?? []), section]);
      patchesByEmail.set(r.email, [
        ...(patchesByEmail.get(r.email) ?? []),
        { id: r.id, patch: { last_notified_at: runStartIso } },
      ]);
    } catch (e) {
      console.error('[alerts] similar match failed', r.id, e instanceof Error ? e.message : e);
    }
  }

  // Silent refreshes always apply.
  for (const p of silentPatches) await supabase.from('listing_alerts').update(p.patch).eq('id', p.id);

  // One digest per email; advance that email's baselines only after a successful send.
  let emailed = 0;
  let failed = 0;
  const allEmails = new Set([...changesByEmail.keys(), ...similarByEmail.keys()]);
  for (const email of allEmails) {
    // These addresses are typed by hand on a listing page, with no account behind them, so
    // this is where a reserved or malformed domain enters the list. Apply the baselines
    // anyway: without that this row re-attempts the same guaranteed bounce every night for
    // as long as the alert exists. See src/lib/email/deliverability.ts.
    if (undeliverableReason(email)) {
      for (const p of patchesByEmail.get(email) ?? []) await supabase.from('listing_alerts').update(p.patch).eq('id', p.id);
      continue;
    }
    const changes = changesByEmail.get(email) ?? [];
    const similar = similarByEmail.get(email) ?? [];
    const uUrl = unsubscribeUrl(email, SITE);
    const { subject, html, text } = renderListingAlertEmail({ changes, similar, unsubscribeUrl: uUrl });
    if (dryRun) {
      console.log(
        `[alerts][dry-run] listing-alert → ${email}: "${subject}" (${changes.length} change(s), ${similar.length} similar section(s))`
      );
      emailed++;
      continue;
    }
    const out = await pacer.send({
      kind: 'listing-alert',
      from: FROM,
      to: email,
      subject,
      html,
      text,
      headers: { 'List-Unsubscribe': `<${uUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    });
    if (out.status === 'sent') {
      emailed++;
      for (const p of patchesByEmail.get(email) ?? []) await supabase.from('listing_alerts').update(p.patch).eq('id', p.id);
      continue;
    }
    // Rejected. No baseline advance → retried tomorrow. A quota stop ends the phase so
    // the rest keep their watermarks rather than collecting identical errors.
    failed++;
    console.error(`[alerts] listing-alert NOT SENT to ${email}: ${out.error}`);
    if (out.status === 'quota') break;
  }

  console.log(
    `[alerts] listing_alerts: ${actionable.length} price/status + ${similarRows.length} similar active, ` +
      `${baselined} baselined, ${emailed} emailed, ${failed} NOT SENT, ${similarMatched} similar matches.`
  );
  return { processed: actionable.length + similarRows.length, baselined, emailed, failed, similarMatched };
}

interface AddressWatchRow {
  id: string;
  email: string;
  address_key: string;
  address: string;
  city: string | null;
  postal: string | null;
  last_listing_key: string | null;
  created_at: string;
}

/**
 * Address-watch phase — "Track this address" leads (address_watches, migration 077).
 * The confirmation email promised ONE thing: "We'll email you if this address hits the
 * market." Nightly: resolve each watched address against the ACTIVE index with the same
 * civic-number + postal/city matcher the relist scan uses, then let the pure classifier
 * (src/lib/alerts/addressWatch.ts) decide alert vs silent baseline. Baselines advance
 * only after a successful send; one email per lead per night. Skips cleanly pre-083
 * (missing last_listing_key column).
 */
export async function runAddressWatchPhase(
  ts: Client,
  supabase: ReturnType<typeof getServiceRoleClient>,
  pacer: SendPacer,
  opts: { dryRun?: boolean } = {}
): Promise<{ processed: number; baselined: number; emailed: number; failed: number }> {
  const dryRun = !!opts.dryRun;
  const runStartIso = new Date().toISOString();

  const rows: AddressWatchRow[] = [];
  const PAGE = 1000;
  let offset = 0;
  while (true) {
    const { data, error } = await supabase
      .from('address_watches')
      .select('id, email, address_key, address, city, postal, last_listing_key, created_at')
      .eq('status', 'active')
      .order('id')
      .range(offset, offset + PAGE - 1);
    if (error) {
      // Pre-077/083 deploys (missing table or baseline column) → skip the phase, never the run.
      console.warn(`[alerts] address_watches phase skipped: ${error.message}`);
      return { processed: 0, baselined: 0, emailed: 0, failed: 0 };
    }
    const chunk = (data ?? []) as AddressWatchRow[];
    rows.push(...chunk);
    if (chunk.length < PAGE) break;
    offset += PAGE;
  }
  if (rows.length === 0) return { processed: 0, baselined: 0, emailed: 0, failed: 0 };

  // One active-index lookup per distinct address_key: search by civic number + street,
  // keep hits that pass the deterministic address matcher, prefer postal-exact then newest.
  interface AddressHitDoc {
    id: string;
    UnparsedAddress?: string;
    PostalCode?: string;
    City?: string;
    ListPrice?: number;
    BedroomsTotal?: number;
    BathroomsTotalInteger?: number;
    ListOfficeName?: string;
    EntryTimestamp?: number;
    primaryImageUrl?: string;
  }
  const byAddressKey = new Map<string, AddressWatchRow[]>();
  for (const r of rows) {
    byAddressKey.set(r.address_key, [...(byAddressKey.get(r.address_key) ?? []), r]);
  }
  const bestByAddressKey = new Map<string, AddressHitDoc | null>();
  const distinct = [...byAddressKey.values()].map((group) => group[0]);
  for (let i = 0; i < distinct.length; i += LOOKUP_BATCH) {
    const batch = distinct.slice(i, i + LOOKUP_BATCH);
    const usable = batch
      .map((r) => {
        const parsed = parseAddress(r.address);
        if (!parsed.postal && r.postal) parsed.postal = r.postal.replace(/\s+/g, '').toUpperCase();
        if (!parsed.city && r.city) parsed.city = r.city.toLowerCase().trim();
        return { r, parsed };
      })
      .filter((c) => c.parsed.streetNumber);
    for (const row of batch) {
      // No parseable civic number → we can never match this address; treat as "no listing".
      if (!usable.some((u) => u.r.id === row.id)) bestByAddressKey.set(row.address_key, null);
    }
    if (!usable.length) continue;
    try {
      const searches = usable.map((c) => ({
        collection: 'properties',
        q: `${c.parsed.streetNumber} ${c.parsed.streetName}`.trim() || '*',
        query_by: 'UnparsedAddress',
        include_fields:
          'id,UnparsedAddress,PostalCode,City,ListPrice,BedroomsTotal,BathroomsTotalInteger,ListOfficeName,EntryTimestamp,primaryImageUrl',
        per_page: 25,
      }));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res: any = await ts.multiSearch.perform({ searches } as any);
      const results: Array<{ hits?: Array<{ document: AddressHitDoc }> }> = res?.results ?? [];
      usable.forEach((c, j) => {
        let best: { doc: AddressHitDoc; exact: boolean } | null = null;
        for (const h of results[j]?.hits ?? []) {
          const doc = h.document;
          if (!doc?.id) continue;
          const cand = parseAddress(doc.UnparsedAddress);
          if (!cand.postal && doc.PostalCode) cand.postal = String(doc.PostalCode).replace(/\s+/g, '').toUpperCase();
          if (!cand.city && doc.City) cand.city = String(doc.City).toLowerCase().trim();
          if (!addressesMatch(c.parsed, cand)) continue;
          const exact = !!c.parsed.postal && c.parsed.postal === cand.postal;
          if (
            !best ||
            (exact && !best.exact) ||
            (exact === best.exact && (doc.EntryTimestamp ?? 0) > (best.doc.EntryTimestamp ?? 0))
          ) {
            best = { doc, exact };
          }
        }
        bestByAddressKey.set(c.r.address_key, best?.doc ?? null);
      });
    } catch (e) {
      console.error('[alerts] address-watch lookup failed:', e instanceof Error ? e.message : e);
      for (const { r } of usable) bestByAddressKey.delete(r.address_key); // unknown ≠ "no listing"
    }
  }

  interface Pending { id: string; patch: Record<string, unknown>; }
  const hitsByEmail = new Map<string, AddressWatchHit[]>();
  const patchesByEmail = new Map<string, Pending[]>();
  const silentPatches: Pending[] = [];
  let baselined = 0;

  const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
  for (const r of rows) {
    if (!bestByAddressKey.has(r.address_key)) continue; // lookup failed — retry tomorrow
    const doc = bestByAddressKey.get(r.address_key) ?? null;
    const decision = classifyAddressWatch({
      lastListingKey: r.last_listing_key,
      createdAtMs: Date.parse(r.created_at),
      current: doc ? { listingKey: doc.id, entryMs: Number(doc.EntryTimestamp) || 0 } : null,
    });
    if (decision.baseline !== undefined && decision.silent) {
      if (r.last_listing_key === null) baselined++;
      if (!dryRun) silentPatches.push({ id: r.id, patch: { last_listing_key: decision.baseline } });
      continue;
    }
    if (!decision.alert || !doc) continue;

    hitsByEmail.set(r.email, [
      ...(hitsByEmail.get(r.email) ?? []),
      {
        address: r.address,
        city: r.city || doc.City || null,
        listing_key: doc.id,
        price: num(doc.ListPrice),
        beds: num(doc.BedroomsTotal),
        baths: num(doc.BathroomsTotalInteger),
        brokerage: doc.ListOfficeName || null,
        thumb: doc.primaryImageUrl || null,
      },
    ]);
    patchesByEmail.set(r.email, [
      ...(patchesByEmail.get(r.email) ?? []),
      { id: r.id, patch: { last_listing_key: decision.baseline, last_notified_at: runStartIso } },
    ]);
  }

  for (const p of silentPatches) await supabase.from('address_watches').update(p.patch).eq('id', p.id);

  let emailed = 0;
  let failed = 0;
  for (const [email, hits] of hitsByEmail) {
    // Same reasoning as the listing-alert loop above: an anonymous, hand-typed address, and
    // the baselines still apply so a dead row stops re-attempting a guaranteed bounce.
    if (undeliverableReason(email)) {
      for (const p of patchesByEmail.get(email) ?? []) await supabase.from('address_watches').update(p.patch).eq('id', p.id);
      continue;
    }
    const uUrl = unsubscribeUrl(email, SITE);
    const { subject, html, text } = renderAddressWatchEmail({ hits, unsubscribeUrl: uUrl });
    if (dryRun) {
      console.log(`[alerts][dry-run] address-watch → ${email}: "${subject}" (${hits.length} hit(s))`);
      emailed++;
      continue;
    }
    const out = await pacer.send({
      kind: 'address-watch',
      from: FROM,
      to: email,
      subject,
      html,
      text,
      headers: { 'List-Unsubscribe': `<${uUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    });
    if (out.status === 'sent') {
      emailed++;
      for (const p of patchesByEmail.get(email) ?? []) await supabase.from('address_watches').update(p.patch).eq('id', p.id);
      continue;
    }
    failed++;
    console.error(`[alerts] address-watch NOT SENT to ${email}: ${out.error}`);
    if (out.status === 'quota') break;
  }

  console.log(
    `[alerts] address_watches: ${rows.length} active, ${baselined} baselined, ${emailed} emailed, ${failed} NOT SENT.`
  );
  return { processed: rows.length, baselined, emailed, failed };
}

/**
 * When each of these addresses last received a digest.
 *
 * The weekly reader's clock. stampDigestSent already writes it every night under
 * DIGEST_MESSAGE_ID, so "once a week" needs no new timestamp column — only the preference
 * that says to read it.
 *
 * Best-effort: an unreadable table returns an empty map, which makes every weekly reader
 * due tonight. That errs towards sending, which is the right way to fail for an email the
 * reader asked for.
 */
async function readLastDigestAt(
  supabase: ReturnType<typeof getServiceRoleClient>,
  emails: Array<string | null>
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(emails.map((e) => (e ?? '').trim().toLowerCase()))].filter(Boolean);
  if (!unique.length) return out;
  const CHUNK = 400; // stays clear of PostgREST's 1000-row default cap
  for (let i = 0; i < unique.length; i += CHUNK) {
    try {
      const { data, error } = await supabase
        .from('user_email_lifecycle')
        .select('email, sent')
        .in('email', unique.slice(i, i + CHUNK));
      if (error) {
        console.warn(`[alerts] lifecycle read failed (${error.message}) — every weekly reader is due`);
        return out;
      }
      for (const row of (data ?? []) as Array<{ email: string; sent: Record<string, string> | null }>) {
        const at = row.sent?.[DIGEST_MESSAGE_ID];
        if (at) out.set(row.email, at);
      }
    } catch (e) {
      console.warn('[alerts] lifecycle read threw — every weekly reader is due:', e instanceof Error ? e.message : e);
      return out;
    }
  }
  return out;
}

/**
 * When each of these users last WROTE their workspace — the dormancy signal behind the
 * derived cadence (src/lib/email/digestCadence.ts).
 *
 * `dashboard_prefs.updated_at`, not `config.lastVisitAt`. Measured 2026-09-21, the two
 * separate very differently: by updated_at the opt-out rate runs 8.5% inside 7 days, 22.9%
 * at 7-30 days and 30.3% past 30, while "has a lastVisitAt stamp at all" barely separates
 * anything (18.9% against 16.7%). Recency predicts churn; having ever visited does not.
 *
 * RETURNS NULL WHEN THE TABLE CANNOT BE READ, and the caller then derives nothing tonight.
 * This is the one input where a missing value means "dormant", so an empty map on failure
 * would silently cap every single-unfiltered-area reader at once, on the strength of a
 * network blip. Null keeps the whole run on stored behaviour instead — the same fail-open
 * posture as canSendAlerts, and for the same reason: never let an unreadable table decide
 * that somebody hears from us less.
 *
 * A missing ROW inside a successful read is different, and genuinely does mean dormant:
 * every signup since PR #511 writes one at terms acceptance, so no row means an account
 * that predates it and has not been back since.
 */
/**
 * Each reader's persona for the angle picks (digestPersona): the dashboard's saved persona,
 * else their /apply objectives, else homebuyer. Two batched reads, never one per user.
 *
 * Also returns who HAS a dashboard row, because a persona link can only be honoured by
 * writing one (the brief route never creates it — see src/app/api/email/brief/route.ts).
 * Any read failure degrades to homebuyer, which is what the email showed before.
 */
async function readDigestPersonas(
  supabase: ReturnType<typeof getServiceRoleClient>,
  userIds: string[],
  emails: Map<string, string | null>
): Promise<{ byUser: Map<string, PersonaType>; hasDashboard: Set<string> }> {
  const configs = new Map<string, unknown>();
  const hasDashboard = new Set<string>();
  const CHUNK = 400;
  for (let i = 0; i < userIds.length; i += CHUNK) {
    try {
      const { data, error } = await supabase
        .from('dashboard_prefs')
        .select('user_id, config')
        .in('user_id', userIds.slice(i, i + CHUNK));
      if (error) {
        console.warn(`[alerts] dashboard_prefs persona read failed (${error.message}) — homebuyer order tonight`);
        break;
      }
      for (const row of (data ?? []) as Array<{ user_id: string; config: unknown }>) {
        configs.set(row.user_id, row.config);
        hasDashboard.add(row.user_id);
      }
    } catch (e) {
      console.warn('[alerts] dashboard_prefs persona read threw — homebuyer order tonight:', e instanceof Error ? e.message : e);
      break;
    }
  }

  // /apply objectives, keyed by lower-cased email. The latest application wins.
  const objectivesByEmail = new Map<string, string[]>();
  const wanted = userIds
    .map((u) => emails.get(u))
    .filter((e): e is string => !!e)
    .map((e) => e.toLowerCase());
  for (let i = 0; i < wanted.length; i += CHUNK) {
    try {
      const { data, error } = await supabase
        .from('terminal_applications')
        .select('email, objectives, created_at')
        .in('email', wanted.slice(i, i + CHUNK))
        .order('created_at', { ascending: true });
      if (error) break;
      for (const row of (data ?? []) as Array<{ email: string | null; objectives: string[] | null }>) {
        if (row.email && row.objectives?.length) objectivesByEmail.set(row.email.toLowerCase(), row.objectives);
      }
    } catch {
      break;
    }
  }

  const byUser = new Map<string, PersonaType>();
  for (const u of userIds) {
    const email = emails.get(u)?.toLowerCase();
    byUser.set(u, digestPersona(configs.get(u), email ? objectivesByEmail.get(email) : null));
  }
  return { byUser, hasDashboard };
}

/**
 * The signed brief links for one digest (briefAction.ts): filter chips for each unfiltered
 * area, and persona switches when the email carries angle picks.
 *
 * A map area (school, drawn, commute) gets chips too — the route writes a lens onto that
 * one area. Not when the area holds a map snapshot with real filters on an 'all' scope:
 * the tap would replace those filters with one (`chipAreas` leaves such an area out).
 */
function briefLinks(
  email: string,
  payload: DigestPayload,
  persona: PersonaType,
  hasDashboard: boolean,
  chipAreas: Set<string>
): { filterChips: Record<string, FilterChipLink[]>; persona: PersonaType; personaSwitch: PersonaSwitchLink[] } {
  const filterChips: Record<string, FilterChipLink[]> = {};
  for (const b of payload.bubbles) {
    if (b.filterLabel || !chipAreas.has(b.bubbleId)) continue;
    filterChips[b.bubbleId] = PERSONA_PRESETS[persona].map((id) => ({
      label: FILTER_PRESETS[id].label,
      url: briefActionUrl(email, `filter:${id}`, SITE, b.bubbleId),
    }));
  }
  const all: PersonaType[] = ['smart', 'cashflow', 'flippers', 'builders'];
  const personaSwitch = hasDashboard
    ? all.map((p) => ({ persona: p, url: briefActionUrl(email, `persona:${p}`, SITE) }))
    : [];
  return { filterChips, persona, personaSwitch };
}

async function readWorkspaceTouchedAt(
  supabase: ReturnType<typeof getServiceRoleClient>,
  userIds: string[]
): Promise<Map<string, number> | null> {
  const out = new Map<string, number>();
  if (!userIds.length) return out;
  const CHUNK = 400; // stays clear of PostgREST's 1000-row default cap
  for (let i = 0; i < userIds.length; i += CHUNK) {
    try {
      const { data, error } = await supabase
        .from('dashboard_prefs')
        .select('user_id, updated_at')
        .in('user_id', userIds.slice(i, i + CHUNK));
      if (error) {
        console.warn(`[alerts] dashboard_prefs read failed (${error.message}) — no cadence derived tonight`);
        return null;
      }
      for (const row of (data ?? []) as Array<{ user_id: string; updated_at: string | null }>) {
        const t = row.updated_at ? Date.parse(row.updated_at) : NaN;
        if (Number.isFinite(t)) out.set(row.user_id, t);
      }
    } catch (e) {
      // supabase-js REJECTS on a dropped fetch instead of returning { error }.
      console.warn('[alerts] dashboard_prefs read threw — no cadence derived tonight:', e instanceof Error ? e.message : e);
      return null;
    }
  }
  return out;
}

/**
 * Record that the nightly digest reached these addresses, so the weekly Data Drop can
 * stand down for anyone it already emailed today (sendPolicy.canSendDataDrop).
 *
 * READ-MERGE-WRITE, never a bare upsert of `sent`. That column is a map of message ids to
 * send times and it holds the ONBOARDING drip's idempotency keys; writing a fresh object
 * would delete them and re-send the whole drip to everyone with alerts.
 *
 * IT DOES NOT TOUCH `last_sent_at`. That column drives the onboarding drip's two-day gap.
 * Stamping it every night would silently end the drip for every user who has alerts on —
 * the exact class of quiet, months-later failure this codebase keeps producing.
 *
 * Best-effort throughout: the digest has already been delivered by the time this runs, so
 * a bookkeeping failure must never turn a successful send into a red job.
 */
async function stampDigestSent(
  supabase: ReturnType<typeof getServiceRoleClient>,
  emails: string[],
  nowIso: string
): Promise<void> {
  if (!emails.length) return;
  const unique = [...new Set(emails.map((e) => e.trim().toLowerCase()))].filter(Boolean);
  const CHUNK = 400; // stays clear of PostgREST's 1000-row default cap on the read

  for (let i = 0; i < unique.length; i += CHUNK) {
    const batch = unique.slice(i, i + CHUNK);
    try {
      const { data, error } = await supabase
        .from('user_email_lifecycle')
        .select('email, user_id, sent, first_seen_at')
        .in('email', batch);
      if (error) {
        console.error('[alerts] lifecycle read failed:', error.message);
        continue;
      }

      const existing = new Map(
        (data ?? []).map((r) => [
          (r as { email: string }).email,
          r as { email: string; user_id: string | null; sent: Record<string, string> | null; first_seen_at: string | null },
        ])
      );

      const rows = batch.map((email) => {
        const lc = existing.get(email);
        return {
          email,
          user_id: lc?.user_id ?? null,
          sent: { ...(lc?.sent ?? {}), [DIGEST_MESSAGE_ID]: nowIso },
          first_seen_at: lc?.first_seen_at ?? nowIso,
          updated_at: nowIso,
        };
      });

      const { error: upErr } = await supabase
        .from('user_email_lifecycle')
        .upsert(rows, { onConflict: 'email' });
      if (upErr) console.error('[alerts] lifecycle stamp failed:', upErr.message);
    } catch (e) {
      console.error('[alerts] lifecycle stamp threw:', e instanceof Error ? e.message : e);
    }
  }
}

/**
 * Score tonight's candidates so the six rows in an area section are the six best-priced
 * ones rather than the six newest.
 *
 * The estimate never leaves this function. property_estimates is built from closed sales,
 * so it is VOW-derived and follows the rule digest.ts already applies to sold prices:
 * order by it in the email, disclose it behind the session. What the reader sees is the
 * same address, price, beds and brokerage they see today, in a better order.
 *
 * One batched read per chunk against a primary-key column, and a chunk stays under
 * PostgREST's 1000-row ceiling so nothing truncates silently. A failure is not fatal:
 * ranking is an improvement on newest-first, not a precondition for sending, so a missing
 * table leaves every score null and buildBubbleSections falls back to newest-first.
 */
const PICK_KEY_CHUNK = 400;

async function attachPickScores(
  supabase: ReturnType<typeof getServiceRoleClient>,
  byUser: Map<string, BubbleMatches[]>
): Promise<void> {
  const listings = [...byUser.values()].flat().flatMap((m) => m.matches);
  const keys = [...new Set(listings.map((l) => l.listing_key).filter(Boolean))];
  if (keys.length === 0) return;

  const byKey = new Map<string, PickEstimate>();
  for (let i = 0; i < keys.length; i += PICK_KEY_CHUNK) {
    const { data, error } = await supabase
      .from('property_estimates')
      .select('listing_key, estimated_value, confidence')
      .in('listing_key', keys.slice(i, i + PICK_KEY_CHUNK));
    if (error) {
      console.warn(`[alerts] estimates unavailable (${error.message}) — picks stay newest-first`);
      return;
    }
    for (const row of (data ?? []) as Array<{ listing_key: string; estimated_value: number | null; confidence: string | null }>) {
      byKey.set(row.listing_key, { estimatedValue: row.estimated_value, confidence: row.confidence });
    }
  }

  let scored = 0;
  for (const l of listings) {
    l.score = pickScore(l.price, byKey.get(l.listing_key));
    if (l.score != null) scored += 1;
  }
  console.log(`[alerts] picks ranked: ${scored} of ${listings.length} candidates carry a usable estimate`);
}

async function main() {
  if (!process.env.RESEND_API_KEY) {
    console.warn('[alerts] RESEND_API_KEY not set — skipping alerts digest.');
    return;
  }

  const runStartIso = new Date().toISOString();
  const supabase = getServiceRoleClient();
  const ts = getTypesense();
  // Paced + error-checked. Resend accepted ~10 sends/second and rejected the rest of the
  // batch; the bare SDK call reported those rejections in `{ error }` rather than throwing,
  // so they were counted as delivered. See src/lib/alerts/sendPacer.ts.
  const pacer = createSendPacer();

  // ── Watchlist phase ────────────────────────────────────────────────────────
  // PostgREST caps a single select at 1,000 rows; page through all rows so
  // users past the first thousand are never silently skipped (audit LOW-25).
  const PAGE = 1000;
  const readWatchlist = async (withTerminalSince: boolean): Promise<WatchRow[] | null> => {
    const cols =
      'id, user_id, listing_key, address, city, thumb, list_price, last_known_status, last_alerted_price' +
      (withTerminalSince ? ', terminal_since' : '');
    const rows: WatchRow[] = [];
    let offset = 0;
    while (true) {
      const { data: page, error } = await supabase
        .from('watchlist')
        .select(cols)
        .order('id')
        .range(offset, offset + PAGE - 1);
      if (error) {
        if (withTerminalSince) return null; // pre-migration-083 → caller retries legacy columns
        throw new Error(`watchlist read failed: ${error.message}`);
      }
      const chunk = (page ?? []) as unknown as WatchRow[];
      rows.push(...chunk);
      if (chunk.length < PAGE) break;
      offset += PAGE;
    }
    return rows;
  };
  let hasTerminalSince = true;
  let watch = await readWatchlist(true);
  if (watch === null) {
    console.warn('[alerts] watchlist.terminal_since missing (pre-083) — relist window unbounded this run.');
    hasTerminalSince = false;
    watch = (await readWatchlist(false))!.map((w) => ({ ...w, terminal_since: null }));
  }

  // One active-index lookup per distinct listing.
  const currents = new Map<string, Current | null>();
  for (const key of new Set(watch.map((w) => w.listing_key))) {
    currents.set(key, await fetchCurrent(ts, key));
  }

  // Vanished docs get a sold_listings hit check + a vault status fallback —
  // one per distinct listing, and only where some watcher's baseline is not
  // already terminal (classifyStatusChange would return null anyway).
  const needsResolution = new Set<string>();
  for (const w of watch) {
    if (currents.get(w.listing_key) === null && !isTerminalStatus(w.last_known_status)) {
      needsResolution.add(w.listing_key);
    }
  }
  const soldHits = new Map<string, boolean>();
  const fallbackStatuses = new Map<string, string | null>();
  for (const key of needsResolution) {
    soldHits.set(key, await fetchSoldHit(ts, key));
    if (!soldHits.get(key)) {
      try {
        const { data } = await supabase
          .from('listings')
          .select('status:full_payload->>MlsStatus')
          .eq('listing_key', key)
          .maybeSingle();
        fallbackStatuses.set(key, (data as { status?: string } | null)?.status ?? null);
      } catch {
        fallbackStatuses.set(key, null);
      }
    }
  }

  const dropsByUser = new Map<string, DropAlert[]>();
  const statusByUser = new Map<string, StatusChangeAlert[]>();
  // Row patches keyed by watchlist row id; alert-bearing ones apply only after
  // that user's email actually went out.
  interface RowPatch {
    id: string;
    user_id: string;
    alerted: boolean;
    patch: Record<string, unknown>;
  }
  const rowPatches: RowPatch[] = [];

  // Events are held back until the relist scan below has run: a live relist at the same
  // address REPLACES tonight's off-market/gone alert (classifyDisposition parity — the
  // dashboard "Since your last visit" feed already prefers the relist).
  const pendingEvents: Array<{ w: WatchRow; event: NonNullable<ReturnType<typeof classifyStatusChange>>; cur: Current | null }> = [];

  for (const w of watch) {
    const cur = currents.get(w.listing_key) ?? null;

    // Status classification (handles both present and vanished docs).
    const event = classifyStatusChange({
      prev: w.last_known_status,
      current: cur?.status ?? null,
      soldHit: soldHits.get(w.listing_key) ?? false,
      fallbackStatus: fallbackStatuses.get(w.listing_key) ?? null,
    });
    if (event) pendingEvents.push({ w, event, cur });

    // Price drops — only for docs still present with a price. Policy (dropPolicy.ts):
    // sub-threshold cuts neither alert nor refresh the baseline, so the baseline is a
    // HIGH-WATER mark since the last alert and a slow bleed accumulates until it clears
    // the threshold. Rises refresh the baseline silently.
    if (cur && cur.price != null) {
      const baseline = w.list_price;
      const isNewDrop =
        baseline != null && qualifiesAsDrop(baseline, cur.price) && cur.price !== w.last_alerted_price;
      if (isNewDrop) {
        const list = dropsByUser.get(w.user_id) ?? [];
        list.push({
          listing_key: w.listing_key,
          address: w.address || cur.address || '',
          city: w.city || cur.city || null,
          oldPrice: baseline!,
          newPrice: cur.price,
          thumb: w.thumb || cur.thumb || null,
          brokerage: cur.brokerage ?? null,
          opinion: cur.isSale === true,
        });
        dropsByUser.set(w.user_id, list);
        rowPatches.push({
          id: w.id,
          user_id: w.user_id,
          alerted: true,
          patch: {
            list_price: cur.price,
            last_known_status: cur.status,
            last_alerted_price: cur.price,
            last_alerted_at: runStartIso,
          },
        });
      } else if (!event) {
        const patch: Record<string, unknown> = {};
        if (baseline == null || cur.price > baseline) patch.list_price = cur.price;
        if (cur.status !== w.last_known_status) patch.last_known_status = cur.status;
        if (Object.keys(patch).length) {
          // Silent baseline refresh — safe to apply regardless of email outcome.
          rowPatches.push({ id: w.id, user_id: w.user_id, alerted: false, patch });
        }
      }
    }
  }

  // ── Relist scan ────────────────────────────────────────────────────────────
  // A campaign that died WITHOUT a transaction (tonight's off-market/gone event, or a
  // baseline resolved on an earlier night within the 90-day window) is checked for the
  // same physical address being ACTIVE again under a new MLS# — the terminate-then-
  // relist the dashboard already detects; now email says the same thing.
  const runStartMs = Date.parse(runStartIso);
  const eventRowIds = new Set(pendingEvents.map((p) => p.w.id));
  const relistCandidateRows: WatchRow[] = [];
  for (const { w, event } of pendingEvents) {
    if (event.kind === 'off-market' || event.kind === 'gone') relistCandidateRows.push(w);
  }
  for (const w of watch) {
    if (eventRowIds.has(w.id)) continue;
    if (currents.get(w.listing_key) !== null) continue;
    if (!isRelistScanBaseline(w.last_known_status)) continue;
    const t = w.terminal_since ? Date.parse(w.terminal_since) : NaN;
    if (Number.isFinite(t) && runStartMs - t > RELIST_SCAN_WINDOW_MS) continue;
    relistCandidateRows.push(w); // terminal_since NULL → eligible; stamped below
  }

  const relistByKey = new Map<string, RelistTargetFull>();
  {
    const addrByKey = new Map<string, string | null>();
    for (const w of relistCandidateRows) {
      if (!addrByKey.has(w.listing_key)) addrByKey.set(w.listing_key, w.address);
    }
    const candidates = [...addrByKey].map(([key, address]) => ({ key, address }));
    for (let i = 0; i < candidates.length; i += LOOKUP_BATCH) {
      try {
        const part = await findRelists(ts, candidates.slice(i, i + LOOKUP_BATCH));
        for (const [k, v] of part) relistByKey.set(k, v);
      } catch (e) {
        console.error('[alerts] relist lookup failed:', e instanceof Error ? e.message : e);
        // Affected rows simply behave as "no relist found" tonight — retried tomorrow.
      }
    }
  }

  const watchedByUser = new Map<string, Set<string>>();
  for (const w of watch) {
    const set = watchedByUser.get(w.user_id) ?? new Set<string>();
    set.add(w.listing_key);
    watchedByUser.set(w.user_id, set);
  }

  /** Emit the relisted alert + baseline handling for one row. */
  const emitRelist = (w: WatchRow, target: RelistTargetFull) => {
    const list = statusByUser.get(w.user_id) ?? [];
    list.push({
      listing_key: target.newKey, // row links to the LIVE listing
      address: w.address || target.newAddress || '',
      city: w.city || null,
      kind: 'relisted',
      brokerage: target.brokerage ?? null,
      thumb: target.newThumb || w.thumb || null,
      newPrice: target.newPrice,
    });
    statusByUser.set(w.user_id, list);

    // Re-point the row to the new campaign so future drops/status track it — unless the
    // user ALSO saved the new key (unique user_id+listing_key), in which case the dead
    // row just resolves to 'Relisted' and never fires again.
    const userKeys = watchedByUser.get(w.user_id)!;
    const alreadyWatched = userKeys.has(target.newKey);
    if (!alreadyWatched) userKeys.add(target.newKey); // guard a second dead row re-pointing to the same key
    rowPatches.push({
      id: w.id,
      user_id: w.user_id,
      alerted: true,
      patch: alreadyWatched
        ? { last_known_status: 'Relisted', terminal_since: null }
        : {
            listing_key: target.newKey,
            address: target.newAddress ?? w.address,
            list_price: target.newPrice,
            last_known_status: target.newStatus ?? 'New',
            thumb: target.newThumb ?? w.thumb,
            last_alerted_price: null,
            terminal_since: null,
          },
    });
  };

  // Tonight's events: a live relist replaces off-market/gone; everything else emits as-is.
  for (const { w, event, cur } of pendingEvents) {
    const target =
      event.kind === 'off-market' || event.kind === 'gone' ? relistByKey.get(w.listing_key) : undefined;
    if (target) {
      emitRelist(w, target);
      continue;
    }
    const list = statusByUser.get(w.user_id) ?? [];
    list.push({
      listing_key: w.listing_key,
      address: w.address || cur?.address || '',
      city: w.city || cur?.city || null,
      kind: event.kind,
      detail: event.detail,
      brokerage: cur?.brokerage ?? null,
      // Saved-at thumbnail first (survives the listing leaving the active index once
      // sold/off-market), else the fresh active-index photo. Photo is public; the sold
      // price stays gated. Same precedence the drop rows use.
      thumb: w.thumb || cur?.thumb || null,
    });
    statusByUser.set(w.user_id, list);
    const patch: Record<string, unknown> = {
      last_known_status: resolvedBaseline(event) ?? cur?.status ?? null,
    };
    // Start the 90-day relist-scan window for campaigns that died without a transaction.
    if (event.kind === 'off-market' || event.kind === 'gone') patch.terminal_since = runStartIso;
    rowPatches.push({ id: w.id, user_id: w.user_id, alerted: true, patch });
  }

  // Previously-resolved rows: relist found → alert; none → stamp the scan window once.
  for (const w of relistCandidateRows) {
    if (eventRowIds.has(w.id)) continue; // handled above
    const target = relistByKey.get(w.listing_key);
    if (target) emitRelist(w, target);
    else if (!w.terminal_since) {
      rowPatches.push({ id: w.id, user_id: w.user_id, alerted: false, patch: { terminal_since: runStartIso } });
    }
  }

  // Phones hear about saved homes in the morning, not now (scripts/worker/pushSend.ts).
  await enqueuePushes(supabase, dropsByUser, statusByUser);

  // ── Bubbles phase (new-listing alerts) ─────────────────────────────────────
  const bubbleMatchesByUser = new Map<string, BubbleMatches[]>();
  const bubbleAdvances: Array<{ id: string; user_id: string; alerted: boolean; patch: Record<string, unknown> }> = [];

  let hasNotifiedKeys = true;
  let bubbleData: BubbleRow[] | null = null;
  let bubbleErrMsg: string | null = null;
  {
    const first = await supabase
      .from('market_bubbles')
      .select('id, user_id, name, area_type, polygon, source, notify_since, notified_keys, alert_scope, filters, created_at')
      .eq('alerts_enabled', true);
    if (!first.error) {
      bubbleData = (first.data ?? []) as unknown as BubbleRow[];
    } else {
      // Pre-095 (no alert_scope) or pre-083 (no notified_keys): degrade in order.
      const pre095 = await supabase
        .from('market_bubbles')
        .select('id, user_id, name, area_type, polygon, source, notify_since, notified_keys, created_at')
        .eq('alerts_enabled', true);
      if (!pre095.error) {
        bubbleData = (pre095.data ?? []) as unknown as BubbleRow[]; // alert_scope undefined → 'all'
      } else {
        hasNotifiedKeys = false;
        const legacy = await supabase
          .from('market_bubbles')
          .select('id, user_id, name, area_type, polygon, source, notify_since, created_at')
          .eq('alerts_enabled', true);
        if (legacy.error) bubbleErrMsg = legacy.error.message;
        else bubbleData = (legacy.data ?? []).map((r) => ({ ...r, notified_keys: [] })) as unknown as BubbleRow[];
      }
    }
    if (bubbleData) bubbleData = [...bubbleData].sort(compareBubbleSpecificity);
  }

  /** The school id a bubble scopes to, or '' for every other area type. */
  const schoolKeyOf = (source: unknown): string => {
    const s = source as { kind?: string; schoolKey?: string } | null;
    return s?.kind === 'school' && typeof s.schoolKey === 'string' ? s.schoolKey : '';
  };

  // Which of tonight's school bubbles have a published attendance boundary — ONE lookup for
  // the whole run rather than one per bubble. School bubbles are 6 of 427 rows in
  // production, so this is usually a no-op; a failed lookup returns an empty map and every
  // school bubble keeps the 2.5 km radius it has always used.
  const schoolCatchmentPrograms = await fetchCatchmentPrograms(
    supabase,
    (bubbleData ?? []).map((b) => schoolKeyOf(b.source)).filter(Boolean)
  );

  if (bubbleErrMsg !== null) {
    // Pre-migration-034 deploys land here (unknown column) — skip the phase, never the run.
    console.warn(`[alerts] bubbles phase skipped: ${bubbleErrMsg}`);
  } else {
    for (const b of bubbleData ?? []) {
      try {
        if (!b.notify_since) {
          // First sight: baseline silently (no backlog dumps). Nothing was
          // emailed, so the watermark advances unconditionally.
          await supabase.from('market_bubbles').update({ notify_since: runStartIso }).eq('id', b.id);
          continue;
        }
        const areaClause = buildAreaClause(
          {
            area_type: b.area_type,
            polygon: b.polygon,
            source: b.source as Parameters<typeof buildAreaClause>[0]['source'],
          },
          // A school bubble scopes to the ATTENDANCE BOUNDARY where the board publishes one,
          // and to the old 2.5 km radius where it does not. Resolved once for the whole run
          // (below the bubble load); an absent entry keeps the radius.
          { catchmentPrograms: schoolCatchmentPrograms.get(schoolKeyOf(b.source)) }
        );
        if (!areaClause) continue;

        // 72h lookback past the watermark: EntryTimestamp is the MLS entry time, and a
        // listing can reach OUR index a day or two later (late publication, sync backlog).
        // The strict watermark silently dropped those; notified_keys dedupes the overlap.
        // …but never past `created_at`. The first run after a silent baseline finds an EMPTY
        // notified_keys, so without that floor the first digest a new area ever sends quotes
        // a three-day backlog — 358 listings in Toronto on 2026-09-21, and both readers who
        // received it unsubscribed inside the hour. See bubbleSearchSinceMs.
        const notified: NotifiedKey[] = hasNotifiedKeys ? parseNotifiedKeys(b.notified_keys) : [];
        const watermarkMs = new Date(b.notify_since).getTime();
        const sinceMs = bubbleSearchSinceMs({
          watermarkMs,
          createdAt: b.created_at,
          hasNotifiedKeys,
        });

        // The pool has to cover whatever window the watermark actually spans. It is one
        // night for a daily reader and up to a week for a weekly one (migration 144 holds
        // the watermark on a skipped night), and Toronto's 268 a night becomes ~1,900 over
        // a week. A fixed 500 there would rank the newest two days and call it the week —
        // the same newest-slice bias the pool was widened to remove.
        const windowDays = Math.max(1, Math.round((runStartMs - sinceMs) / 86_400_000));
        const poolCap = Math.min(MAX_BUBBLE_POOL, MAX_BUBBLE_FETCH * windowDays);

        // alert_scope 'filtered': swap the bare price floor for the bubble's saved
        // filter snapshot, translated by the SAME builder the terminal search uses
        // (bubbleAlertFilter). Pre-095 snapshots translate to null → 'all' behaviour.
        const scoped: { clause: string | null; label: string | null; textQuery?: string | null } =
          b.alert_scope === 'filtered' ? bubbleAlertFilter(b.filters) : { clause: null, label: null };
        const baseClauses = scoped.clause ?? SALES_FLOOR;

        // Paged because per_page tops out at BUBBLE_PAGE_SIZE and the pool has to hold a
        // whole busy night. The payload stays small — eleven scalar fields, no RawImages
        // (see the terminal's own lesson about that field's size).
        const filterBy = `${baseClauses} && ${areaClause} && EntryTimestamp:>${sinceMs}`;
        const docs: Array<Record<string, unknown>> = [];
        for (let page = 1; docs.length < poolCap; page += 1) {
          const res = await ts.collections('properties').documents().search({
            q: '*',
            query_by: 'City',
            // Description words (bubbleAlertFilter.textQuery): the same exact-word rules
            // the terminal uses, minus highlighting the email never shows.
            ...(scoped.textQuery ? { ...DESCRIPTION_ALERT_PARAMS, q: scoped.textQuery } : {}),
            filter_by: filterBy,
            sort_by: 'EntryTimestamp:desc',
            per_page: BUBBLE_PAGE_SIZE,
            page,
            include_fields:
              'id,UnparsedAddress,City,ListPrice,BedroomsAboveGrade,BedroomsTotal,BathroomsTotalInteger,ListOfficeName,EntryTimestamp,primaryImageUrl,TotalPriceDrop,' +
              // Angle signals (pickAngles). Scalars plus one short string array — still no
              // RawImages. lot_width_ft / lot_depth_ft / severance_candidate are stored on
              // the document but not declared in the schema: returned, never filterable.
              'SuiteStatus,SuiteScore,BasementType,CapitalBurnRateMonthly,TrueDom,cap_rate_est,LotWidth,LotDepth,lot_width_ft,lot_depth_ft,severance_candidate',
          });
          const hits = res.hits ?? [];
          for (const h of hits) docs.push(h.document as Record<string, unknown>);
          if (hits.length < BUBBLE_PAGE_SIZE) break;
        }

        const fetched: NewListingAlert[] = docs.map((d) => {
          const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
          const row: NewListingAlert = {
            listing_key: String(d.id ?? ''),
            address: (d.UnparsedAddress as string) || 'New listing',
            city: (d.City as string) || null,
            price: num(d.ListPrice),
            // The area query filters on ABOVE-grade beds (aboveGradeBedsClause), so a
            // row rendering the total contradicted the filter it was selected by.
            beds: num(d.BedroomsAboveGrade) ?? num(d.BedroomsTotal),
            baths: num(d.BathroomsTotalInteger),
            brokerage: (d.ListOfficeName as string) || null,
            // Same precedence the app cards use (thumbnailUrl || primaryImageUrl); only
            // primaryImageUrl is in the properties schema, so thumbnailUrl is just a guard.
            thumb: (d.thumbnailUrl as string) || (d.primaryImageUrl as string) || null,
            entryMs: Number(d.EntryTimestamp) || 0,
            // The one per-row line the email may print: a cut's magnitude and direction
            // are IDX, unlike the estimate that orders these rows. Bounded because
            // TotalPriceDrop carries relist artifacts — see sanePriceCut.
            priceCut: sanePriceCut(num(d.TotalPriceDrop), num(d.ListPrice)),
            // Every signal falls back to null (CLAUDE.md §6): a missing field disqualifies
            // the listing from that one angle and from nothing else.
            signals: {
              suiteStatus: typeof d.SuiteStatus === 'string' ? d.SuiteStatus : null,
              suiteScore: num(d.SuiteScore),
              basement: Array.isArray(d.BasementType) ? (d.BasementType as unknown[]).map(String) : null,
              burnMonthly: num(d.CapitalBurnRateMonthly),
              trueDom: num(d.TrueDom),
              capRate: num(d.cap_rate_est),
              lotWidthFt: num(d.LotWidth) ?? num(d.lot_width_ft),
              lotDepthFt: num(d.LotDepth) ?? num(d.lot_depth_ft),
              severance: d.severance_candidate === true,
            },
          };
          // A yes/no off the VOW True DOM — never the figure. See isBackOnMarket.
          return { ...row, relisted: isBackOnMarket(row, runStartMs) };
        });
        const matches = filterFreshMatches(fetched, notified);

        const advancePatch: Record<string, unknown> = { notify_since: runStartIso };
        if (hasNotifiedKeys) {
          advancePatch.notified_keys = advanceNotifiedKeys(
            notified,
            matches.map((m) => m.listing_key),
            runStartMs
          );
        }

        if (matches.length === 0) {
          bubbleAdvances.push({ id: b.id, user_id: b.user_id, alerted: false, patch: advancePatch });
          continue;
        }
        // What the email calls "new" is the DEDUPED set, and nothing else.
        //
        // `res.found` counts the entire 72h-lookback re-scan window, and almost all of
        // that was emailed on previous nights: a whole city returns ~1,000 documents
        // against a dozen genuinely new ones. The old line did subtract the dedup hits,
        // but the fetch stops at MAX_BUBBLE_FETCH, so it could only ever subtract 100 of
        // ~1,000. That put the re-scan window in the subject line — readers got
        // "1,541 new listings" on an email carrying six homes, and the number climbed
        // every night as the window filled (measured 2026-09-12: 58 of 153 digests
        // claimed four figures, median 165).
        //
        // `matches.length` is exact. The search sorts EntryTimestamp:desc, so the fetch
        // holds the NEWEST MAX_BUBBLE_FETCH and everything older is already notified. The
        // one thing the cap hides is an area that produced more than 100 tonight, and
        // `capped` says so instead of guessing at a number.
        const total = matches.length;
        const capped = total === poolCap;
        const list = bubbleMatchesByUser.get(b.user_id) ?? [];
        list.push({ bubbleId: b.id, bubbleName: b.name, total, capped, matches, filterLabel: scoped.label });
        bubbleMatchesByUser.set(b.user_id, list);
        bubbleAdvances.push({ id: b.id, user_id: b.user_id, alerted: true, patch: advancePatch });
      } catch (e) {
        console.error('[alerts] bubble failed', b.id, e instanceof Error ? e.message : e);
        // No watermark advance — retried tomorrow.
      }
    }
  }

  // Order the picks before the sections are cut to six rows. One batched read for the
  // whole run, not one per area, and never per listing.
  await attachPickScores(supabase, bubbleMatchesByUser);

  // ── Compose + send one digest per affected user ────────────────────────────
  const userIds = new Set<string>([
    ...dropsByUser.keys(),
    ...statusByUser.keys(),
    ...bubbleMatchesByUser.keys(),
  ]);

  // One profile lookup per user, reused for sending and baseline gating.
  const emails = new Map<string, string | null>();
  const optedOut = new Map<string, boolean>();
  for (const userId of userIds) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('email, marketing_opt_out')
      .eq('id', userId)
      .single();
    emails.set(userId, (profile?.email as string | undefined) ?? null);
    optedOut.set(userId, (profile as { marketing_opt_out?: boolean } | null)?.marketing_opt_out === true);
  }

  // Per-stream preferences (migration 106). ONE batched read for tonight's affected users —
  // the table is small and only these users can receive anything.
  //
  // Until this existed the digest honoured only marketing_opt_out, so switching off
  // "Saved home & area alerts" or pressing "Pause all emails for 30 days" on
  // /account/emails changed nothing. Absence of a row means all streams on, so an
  // unreadable table degrades to today's behaviour rather than muting everyone.
  const prefsByUser = new Map<string, EmailPrefsRow>();
  if (userIds.size) {
    try {
      const { data, error } = await supabase
        .from('email_prefs')
        // SELECT * on purpose. Naming the columns means a column this build expects but
        // the database has not got yet fails the WHOLE read — and the failure path here
        // treats every stream as on, so one unapplied migration would quietly email the
        // people who pressed "pause" and the people who switched the digest off. A star
        // cannot do that: a column that is missing is simply absent from the row, and
        // alertsFrequency() reads an absent value as 'daily', which is the behaviour
        // before 144. The table is one narrow row per user, and only tonight's users.
        .select('*')
        .in('user_id', [...userIds]);
      if (error) {
        console.warn(`[alerts] email_prefs unavailable (${error.message}) — treating every stream as on`);
      } else {
        for (const row of data ?? []) {
          const r = row as { user_id: string } & EmailPrefsRow;
          prefsByUser.set(r.user_id, r);
        }
      }
    } catch (e) {
      // supabase-js REJECTS on a dropped fetch instead of returning { error } — a network
      // blip here must not mute the whole night.
      console.warn('[alerts] email_prefs read threw — treating every stream as on:', e instanceof Error ? e.message : e);
    }
  }

  // When each address last received a digest — the clock a weekly reader runs on. Already
  // written by stampDigestSent every night, so weekly needs no new state and no migration
  // beyond the preference itself.
  const lastDigestAt = await readLastDigestAt(supabase, [...emails.values()]);

  // ── Inputs for the derived cadence (src/lib/email/digestCadence.ts) ────────
  // Counted over EVERY alert-enabled area the reader owns, not the ones that matched
  // tonight: "how many areas did this person save" is the engagement signal, and a quiet
  // night must not make a two-area reader look like a one-area reader.
  //
  // `anyFiltered` is read from the same builder that produces the digest's filterLabel,
  // never from `alert_scope`. 196 of 397 enabled rows carry scope 'filtered' over a DEFAULT
  // lens, which runs the identical query to 'all' — the column cannot answer this.
  const areaStats = new Map<string, { count: number; anyFiltered: boolean }>();
  for (const b of bubbleData ?? []) {
    const s = areaStats.get(b.user_id) ?? { count: 0, anyFiltered: false };
    s.count++;
    if (b.alert_scope === 'filtered' && bubbleAlertFilter(b.filters).label) s.anyFiltered = true;
    areaStats.set(b.user_id, s);
  }
  const workspaceTouchedAt = await readWorkspaceTouchedAt(supabase, [...userIds]);
  // Only readers with an area section tonight need a persona — it orders angle picks.
  const personas = await readDigestPersonas(supabase, [...bubbleMatchesByUser.keys()], emails);
  const chipAreas = new Set<string>(
    (bubbleData ?? [])
      .filter((b) => b.area_type === 'city' || !bubbleAlertFilter(b.filters).label)
      .map((b) => b.id)
  );

  // ── The narrow ask (src/lib/areas/narrowAsk.ts) ────────────────────────────
  // Readers who follow ALL of Toronto or Ottawa are asked, at most three times, to pick a
  // part. It rides on this digest (no extra send). `narrowAsks === null` means the table is
  // not there yet (migration 154) — the feature is simply off and nothing else changes.
  const wholeCityBubble = new Map<string, { id: string; city: string }>();
  for (const b of bubbleData ?? []) {
    if (b.area_type !== 'city') continue;
    const city = wholeCityToNarrow(b.source?.city ?? b.name);
    if (city && !wholeCityBubble.has(b.user_id)) wholeCityBubble.set(b.user_id, { id: b.id, city });
  }
  const narrowAsks = await loadAsks(supabase, [...wholeCityBubble.keys()]);
  let narrowAsked = 0;
  const narrowAskFor = async (
    userId: string,
    email: string,
    frequency: string
  ): Promise<{ ask: NarrowAreaAsk; previous: number; suggested: string | null } | null> => {
    const wc = wholeCityBubble.get(userId);
    if (!wc || !narrowAsks) return null;
    const state = narrowAsks.get(userId)?.get(wc.city) ?? null;
    if (!shouldAsk(state)) return null;
    // Suggest once and keep it: the same part across the three asks reads as one question.
    const part = state?.suggested_part
      ? partNamed(state.suggested_part)
      : suggestPart(wc.city, await loadOpensByFeedCity(supabase, userId));
    const match = (bubbleMatchesByUser.get(userId) ?? []).find((m) => m.bubbleId === wc.id);
    return {
      ask: {
        city: wc.city,
        newCount: match?.total ?? 0,
        period: frequency === 'weekly' ? 'week' : 'night',
        suggested: part
          ? { name: part.name, hint: part.hint, url: narrowPageUrl(email, wc.city, SITE, part.name) }
          : null,
        pickUrl: narrowPageUrl(email, wc.city, SITE),
        firstAsk: (state?.shown_count ?? 0) === 0,
      },
      previous: state?.shown_count ?? 0,
      suggested: part?.name ?? null,
    };
  };

  const sentUsers = new Set<string>();
  let emailed = 0;
  let failed = 0;
  let suppressed = 0;
  // Addresses that can never receive mail. Counted apart from `suppressed` because the two
  // have different owners: a suppression is the reader's decision and needs nothing done,
  // while this one means a bad row reached a recipient list and someone should look.
  let undeliverableSkipped = 0;
  // Weekly readers whose week is not up. Counted apart from `suppressed` because the two
  // mean opposite things about a watermark — see the gate below.
  let deferred = 0;
  // Readers the cadence rule moved to weekly tonight. Printed so the operator can watch the
  // size of that population rather than discover it months later.
  let derivedWeekly = 0;
  // Users who actually had a renderable digest tonight. Counted HERE, not as userIds.size,
  // so the canary's invariant (sent + suppressed + fell-through = due) is exact: a user who
  // reaches the map but renders to nothing was never owed an email.
  let due = 0;
  // Addresses that actually received a digest tonight. Recorded after the loop so the
  // weekly Data Drop can stand down for them — see stampDigestSent.
  const digested: string[] = [];
  for (const userId of userIds) {
    const payload: DigestPayload = {
      drops: dropsByUser.get(userId) ?? [],
      statusChanges: statusByUser.get(userId) ?? [],
      bubbles: buildBubbleSections(bubbleMatchesByUser.get(userId) ?? [], {
        persona: personas.byUser.get(userId) ?? 'smart',
        nowMs: runStartMs,
      }),
    };
    if (!payload.drops.length && !payload.statusChanges.length && !payload.bubbles.length) continue;
    due++;

    const email = emails.get(userId);
    if (!email) continue;
    // Deliverability, ahead of consent. An address that can never receive mail is handled
    // exactly like a suppression — skip the send, and STILL advance baselines by adding to
    // sentUsers. Leaving it out would hold this user's watermark and notified_keys for the
    // life of the account and re-attempt the same guaranteed bounce every night, which is a
    // slow bleed charged to the domain that also carries sign-in codes.
    // See src/lib/email/deliverability.ts.
    if (undeliverableReason(email)) {
      sentUsers.add(userId);
      undeliverableSkipped++;
      continue;
    }
    // Consent gate: one-click unsubscribe (marketing_opt_out), the per-stream "Saved home
    // & area alerts" toggle, or an active "Pause all emails for 30 days". Skip the send but
    // STILL advance baselines (add to sentUsers) so a resubscribe or the end of a pause
    // never dumps a backlog of every change they missed.
    if (!canSendAlerts({ now: runStartMs, marketingOptOut: optedOut.get(userId), prefs: prefsByUser.get(userId) })) {
      sentUsers.add(userId);
      suppressed++;
      continue;
    }

    // Frequency (migration 144). NOT a consent gate: a weekly reader wants this email,
    // only not tonight. So unlike a suppression we deliberately leave them OUT of
    // sentUsers — shouldApply() reads that set, so their watermark and notified_keys are
    // HELD and the week accumulates, instead of the weekly email carrying whatever
    // happened to land on day seven.
    //
    // The cadence is the reader's if they set one, and otherwise DERIVED: one saved area,
    // never narrowed, workspace untouched for a week is the cell that produces 45% of all
    // unsubscribes (27.8% of 97 users). See src/lib/email/digestCadence.ts for the numbers.
    // `workspaceTouchedAt === null` means the table could not be read, so nothing is
    // derived tonight and everyone keeps their stored cadence.
    const stats = areaStats.get(userId) ?? { count: 0, anyFiltered: false };
    const touchedAt = workspaceTouchedAt?.get(userId) ?? null;
    const cadence = workspaceTouchedAt
      ? digestCadence({
          areaCount: stats.count,
          anyFilteredArea: stats.anyFiltered,
          workspaceAgeMs: touchedAt === null ? null : runStartMs - touchedAt,
          chosen: chosenAlertsFrequency(prefsByUser.get(userId)),
        })
      : { frequency: alertsFrequency(prefsByUser.get(userId)), reason: 'chosen' as const, derived: false };
    const frequency = cadence.frequency;
    if (cadence.derived) derivedWeekly++;
    if (
      !digestDueToday({
        frequency,
        lastSentIso: lastDigestAt.get(email.trim().toLowerCase()) ?? null,
        now: runStartMs,
      })
    ) {
      deferred++;
      continue;
    }

    const uUrl = marketingUnsubscribeUrl(email, SITE);
    const narrow = await narrowAskFor(userId, email, frequency);
    const { subject, html, text } = renderAlertsDigest(payload, uUrl, {
      narrowArea: narrow?.ask,
      // Offer the switch they have NOT taken. A weekly reader gets the way back instead —
      // /account/emails has no control for this, so the email is the only place it exists.
      weeklyUrl: frequency === 'weekly' ? undefined : emailActionUrl(email, 'weekly', SITE),
      dailyUrl: frequency === 'weekly' ? emailActionUrl(email, 'daily', SITE) : undefined,
      pauseUrl: emailActionUrl(email, 'pause30', SITE),
      // Migration 144 refused to flip anyone server-side because "a change the user did not
      // ask for and cannot see reads as broken delivery, not as courtesy". This flag is how
      // that constraint is met: a derived weekly SAYS so, in the email, above the footer,
      // next to the one click that undoes it.
      cadenceIsDerived: cadence.derived,
      ...briefLinks(email, payload, personas.byUser.get(userId) ?? 'smart', personas.hasDashboard.has(userId), chipAreas),
    });
    const out = await pacer.send({
      kind: 'watchlist-digest',
      from: FROM,
      to: email,
      subject,
      html,
      text,
      headers: { 'List-Unsubscribe': `<${uUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    });
    if (out.status === 'sent') {
      sentUsers.add(userId);
      digested.push(email);
      emailed++;
      // Counted only once the provider accepted it: a rejected send did not ask anyone.
      if (narrow) {
        await markShown(supabase, userId, narrow.ask.city, narrow.previous, narrow.suggested);
        narrowAsked++;
      }
      continue;
    }
    // NOT sent. Deliberately do NOT add to sentUsers: shouldApply() reads that set, so
    // leaving the user out is what holds their watermark and re-alerts them tomorrow.
    // The old code counted a rejected send as delivered and advanced the baseline, which
    // destroyed the alert rather than delaying it.
    failed++;
    console.error(`[alerts] digest NOT SENT to user ${userId}: ${out.error}`);
    if (out.status === 'quota') {
      console.error('[alerts] stopping the digest loop — the remaining users retry tomorrow.');
      break;
    }
  }

  await stampDigestSent(supabase, digested, new Date().toISOString());

  // ── Persist baselines ──────────────────────────────────────────────────────
  // Silent refreshes always apply. Alert-bearing patches apply when the user's
  // email went out — or when they have no email on file (sending can never
  // succeed, so advancing prevents an infinite re-alert loop).
  const shouldApply = (userId: string, alerted: boolean) =>
    !alerted || sentUsers.has(userId) || !emails.get(userId);

  for (const u of rowPatches) {
    if (!shouldApply(u.user_id, u.alerted)) continue;
    const patch = { ...u.patch };
    // Pre-083 the column doesn't exist; sending it would fail the WHOLE update and
    // freeze the row's baseline (repeat alerts) — strip it instead.
    if (!hasTerminalSince) delete patch.terminal_since;
    if (!Object.keys(patch).length) continue;
    const { error } = await supabase.from('watchlist').update(patch).eq('id', u.id);
    if (error) console.error('[alerts] watchlist patch failed', u.id, error.message);
  }
  for (const b of bubbleAdvances) {
    if (!shouldApply(b.user_id, b.alerted)) continue;
    const { error } = await supabase.from('market_bubbles').update(b.patch).eq('id', b.id);
    if (error) console.error('[alerts] bubble advance failed', b.id, error.message);
  }

  // ── Listing-alerts phase (anonymous email-capture leads) ───────────────────
  // Independent audience/template with its own idempotent baselines; runs in the same
  // nightly invocation so no extra workflow step is needed.
  const la = await runListingAlertsPhase(ts, supabase, pacer, {});

  // ── Address-watch phase ("Track this address" leads) ───────────────────────
  const aw = await runAddressWatchPhase(ts, supabase, pacer, {});

  // ── Price-alert phase ("new homes under $X in {city}", migration 179) ──────
  const pa = await runPriceAlertsPhase(ts, supabase, pacer, {});

  // ── Open house phase ("{city} open houses every Thursday", migration 180) ──
  const oh = await runOpenHouseAlertsPhase(ts, supabase, pacer, {});

  // Durable counters so "did the digest actually go out?" is a query, not a log grep.
  await recordEmailSendMetrics(supabase, {
    [EMAIL_METRICS.digestDue]: due,
    [EMAIL_METRICS.digestSent]: emailed,
    [EMAIL_METRICS.digestSuppressed]: suppressed,
    [EMAIL_METRICS.digestDeferred]: deferred,
    [EMAIL_METRICS.digestFailed]: failed + la.failed + aw.failed + pa.failed + oh.failed,
  });

  const p = pacer.stats();
  const notSent = failed + la.failed + aw.failed + pa.failed + oh.failed;
  console.log(
    `[alerts] Done. ${watch.length} watched, ${userIds.size} users with events, ${due} owed a digest, ` +
      `${emailed} emails sent, ${notSent} NOT SENT, ${suppressed} suppressed on consent, ` +
      `${undeliverableSkipped} undeliverable, ${deferred} held for a weekly send ` +
      `(${derivedWeekly} on a derived cadence). ` +
      `Narrow ask: ${narrowAsks === null ? 'off (no table)' : `${narrowAsked} asked of ${wholeCityBubble.size} whole-city readers`}. ` +
      `Listing-alerts: ${la.emailed} emailed, ${la.failed} not sent, ${la.baselined} baselined, ${la.similarMatched} similar matches. ` +
      `Address-watches: ${aw.emailed} emailed, ${aw.failed} not sent, ${aw.baselined} baselined. ` +
      `Price-alerts: ${pa.emailed} emailed, ${pa.failed} not sent, ${pa.matched} new homes matched. ` +
      `Open-house alerts: ${oh.skipped ? 'not Thursday' : `${oh.emailed} emailed, ${oh.failed} not sent`}.`
  );
  console.log(
    `[alerts] pacer: ${p.sent} accepted, ${p.failed} rejected, ${p.retries} retried, ` +
      `${p.skippedAfterQuota} skipped after quota, quotaHit=${p.quotaHit}.`
  );
  // The line an operator greps for. Before this fix the run printed only the claimed count
  // and the receipt said "ran OK" while a third of subscribers got nothing.
  if (notSent > 0) {
    console.error(
      `[alerts] WARNING: ${notSent} email(s) were REJECTED by the provider and not delivered. ` +
        `Their watermarks were left unadvanced, so they retry on the next run.`
    );
  }
}

// Only run the CLI when executed directly (matches sync.ts / transformer.ts).
// Importing this module (e.g. from tests) must not fire main() — that would
// call Supabase + Resend at import time and crash any consumer.
const isMainModule =
  typeof process !== 'undefined' && process.argv[1]?.includes('alerts.ts');
if (isMainModule) {
  main().catch((e) => {
    console.error('[alerts] Fatal:', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
