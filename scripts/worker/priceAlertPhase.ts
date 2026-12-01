/**
 * Price-alert phase of the nightly alerts worker (scripts/worker/alerts.ts): "new homes under
 * $X in {city}" for the email-only `price_alerts` rows (migration 179).
 *
 * New = entered the index after the row's watermark. A new or renewed alert has no watermark
 * yet, so its window starts at the sign-up (updated_at): the first email has the homes listed
 * since the reader asked, never a backlog. One email per alert, and none on a night with no
 * new home. The watermark moves only after the provider accepts the send, so a rejection
 * retries tomorrow (same rule as the other phases; see sendPacer.ts).
 */
import type { Client } from 'typesense';
import type { getServiceRoleClient } from '@/lib/supabase/client';
import type { SendPacer } from '@/lib/alerts/sendPacer';
import type { SimilarMatch } from '@/lib/alerts/listingAlertEmail';
import { PRICE_ALERT_ROWS, priceAlertFilter } from '@/lib/alerts/priceAlert';
import { renderPriceAlertEmail } from '@/lib/alerts/priceAlertEmail';
import { unsubscribeUrl } from '@/lib/alerts/unsubscribe';
import { undeliverableReason } from '@/lib/email/deliverability';
import { SENDERS } from '@/lib/alerts/senders';

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.pureproperty.ca').replace(/\/$/, '');

interface PriceAlertRow {
  id: number;
  email: string;
  city: string;
  max_price: number;
  last_notified_at: string | null;
  updated_at: string;
}

export interface PriceAlertPhaseResult {
  processed: number;
  emailed: number;
  failed: number;
  matched: number;
}

const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

export async function runPriceAlertsPhase(
  ts: Client,
  supabase: ReturnType<typeof getServiceRoleClient>,
  pacer: SendPacer,
  opts: { dryRun?: boolean } = {},
): Promise<PriceAlertPhaseResult> {
  const dryRun = !!opts.dryRun;
  const runStartIso = new Date().toISOString();

  // Page through the active alerts (PostgREST caps a select at 1,000 rows).
  const rows: PriceAlertRow[] = [];
  const PAGE = 1000;
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase
      .from('price_alerts')
      .select('id, email, city, max_price, last_notified_at, updated_at')
      .eq('status', 'active')
      .order('id')
      .range(offset, offset + PAGE - 1);
    if (error) {
      // Before migration 179 the table is missing: skip the phase, never the run.
      console.warn(`[alerts] price_alerts phase skipped: ${error.message}`);
      return { processed: 0, emailed: 0, failed: 0, matched: 0 };
    }
    const chunk = (data ?? []) as PriceAlertRow[];
    rows.push(...chunk);
    if (chunk.length < PAGE) break;
  }

  let emailed = 0;
  let failed = 0;
  let matched = 0;
  const advance = (id: number) => supabase.from('price_alerts').update({ last_notified_at: runStartIso }).eq('id', id);

  for (const r of rows) {
    const sinceMs = new Date(r.last_notified_at ?? r.updated_at).getTime();
    let total = 0;
    let matches: SimilarMatch[] = [];
    try {
      const res = await ts.collections('properties').documents().search({
        q: '*',
        query_by: 'City',
        filter_by: priceAlertFilter(r.city, r.max_price, sinceMs),
        sort_by: 'EntryTimestamp:desc',
        per_page: PRICE_ALERT_ROWS,
        include_fields:
          'id,UnparsedAddress,City,ListPrice,BedroomsAboveGrade,BedroomsTotal,BathroomsTotalInteger,ListOfficeName,primaryImageUrl',
      });
      total = res.found ?? 0;
      matches = (res.hits ?? []).map((h) => {
        const d = h.document as Record<string, unknown>;
        return {
          listing_key: String(d.id ?? ''),
          address: (d.UnparsedAddress as string) || 'New listing',
          city: (d.City as string) || null,
          price: num(d.ListPrice),
          beds: num(d.BedroomsAboveGrade) ?? num(d.BedroomsTotal),
          baths: num(d.BathroomsTotalInteger),
          brokerage: (d.ListOfficeName as string) || null,
          thumb: (d.primaryImageUrl as string) || null,
        };
      });
    } catch (e) {
      console.error('[alerts] price alert search failed', r.id, e instanceof Error ? e.message : e);
      continue;
    }
    if (matches.length === 0) continue; // nothing new: the window stays open
    matched += total;

    // Typed by hand with no account behind it: move the watermark anyway, or the same
    // guaranteed bounce is attempted every night (src/lib/email/deliverability.ts).
    if (undeliverableReason(r.email)) {
      if (!dryRun) await advance(r.id);
      continue;
    }
    const uUrl = unsubscribeUrl(r.email, SITE);
    const { subject, html, text } = renderPriceAlertEmail({
      city: r.city,
      maxPrice: r.max_price,
      matches,
      total,
      unsubscribeUrl: uUrl,
    });
    if (dryRun) {
      console.log(`[alerts][dry-run] price-alert → ${r.email}: "${subject}"`);
      emailed++;
      continue;
    }
    const out = await pacer.send({
      kind: 'price-alert',
      from: SENDERS.alerts.from,
      to: r.email,
      subject,
      html,
      text,
      headers: { 'List-Unsubscribe': `<${uUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    });
    if (out.status === 'sent') {
      emailed++;
      await advance(r.id);
      continue;
    }
    failed++;
    console.error(`[alerts] price-alert NOT SENT to ${r.email}: ${out.error}`);
    if (out.status === 'quota') break;
  }

  console.log(`[alerts] price_alerts: ${rows.length} active, ${emailed} emailed, ${failed} NOT SENT, ${matched} new homes matched.`);
  return { processed: rows.length, emailed, failed, matched };
}
