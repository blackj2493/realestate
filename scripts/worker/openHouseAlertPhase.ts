/**
 * Open house phase of the nightly alerts worker (scripts/worker/alerts.ts): "{city} open houses
 * every Thursday" for the email-only `open_house_alerts` rows (migration 180).
 *
 * Runs only when the Toronto date is a Thursday; any other night it returns at once. Reads the
 * public open houses from Thursday to Sunday (public.open_houses, synced every 6 hours), keeps
 * the homes still for sale in the live index, and sends one email per alert. A city with no open
 * house gets no email. last_sent_on = today is written only after the provider accepts the send,
 * so a second run that night skips the sent ones and retries the rejected ones.
 */
import type { Client } from 'typesense';
import type { getServiceRoleClient } from '@/lib/supabase/client';
import type { SendPacer } from '@/lib/alerts/sendPacer';
import {
  openHouseDays,
  rowsBySlug,
  soonestKeys,
  thursdayWindow,
  type OpenHouseHome,
  type OpenHouseRow,
} from '@/lib/alerts/openHouseAlert';
import { renderOpenHouseAlertEmail } from '@/lib/alerts/openHouseAlertEmail';
import { unsubscribeUrl } from '@/lib/alerts/unsubscribe';
import { undeliverableReason } from '@/lib/email/deliverability';
import { SENDERS } from '@/lib/alerts/senders';

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.pureproperty.ca').replace(/\/$/, '');
const PAGE = 1000;

interface AlertRow {
  id: number;
  email: string;
  city_slug: string;
  city: string;
  last_sent_on: string | null;
}

export interface OpenHousePhaseResult {
  processed: number;
  emailed: number;
  failed: number;
  skipped: 'not-thursday' | null;
}

const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

export async function runOpenHouseAlertsPhase(
  ts: Client,
  supabase: ReturnType<typeof getServiceRoleClient>,
  pacer: SendPacer,
  opts: { dryRun?: boolean; now?: Date } = {},
): Promise<OpenHousePhaseResult> {
  const win = thursdayWindow(opts.now);
  if (!win) return { processed: 0, emailed: 0, failed: 0, skipped: 'not-thursday' };
  const dryRun = !!opts.dryRun;

  const alerts: AlertRow[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase
      .from('open_house_alerts')
      .select('id, email, city_slug, city, last_sent_on')
      .eq('status', 'active')
      .order('id')
      .range(offset, offset + PAGE - 1);
    if (error) {
      // Before migration 180 the table is missing: skip the phase, never the run.
      console.warn(`[alerts] open_house_alerts phase skipped: ${error.message}`);
      return { processed: 0, emailed: 0, failed: 0, skipped: null };
    }
    alerts.push(...((data ?? []) as AlertRow[]));
    if (!data || data.length < PAGE) break;
  }
  const due = alerts.filter((a) => a.last_sent_on !== win.today);
  if (due.length === 0) return { processed: alerts.length, emailed: 0, failed: 0, skipped: null };

  // The window's public open houses, the same rows the city pages read.
  const rows: OpenHouseRow[] = [];
  for (let start = 0; start < 20 * PAGE; start += PAGE) {
    const { data, error } = await supabase
      .from('open_houses')
      .select('listing_key, city, open_date, start_at, end_at, open_format, url')
      .gte('open_date', win.from)
      .lte('open_date', win.to)
      .eq('open_type', 'Public')
      .eq('transaction_type', 'For Sale')
      .or('status.is.null,status.not.ilike.cancel*')
      .order('open_house_key', { ascending: true })
      .range(start, start + PAGE - 1);
    if (error) {
      console.error(`[alerts] open_houses read failed: ${error.message}`);
      return { processed: alerts.length, emailed: 0, failed: 0, skipped: null };
    }
    rows.push(...((data ?? []) as OpenHouseRow[]));
    if (!data || data.length < PAGE) break;
  }
  const bySlug = rowsBySlug(rows);

  // One lookup per city with subscribers: the soonest homes, still for sale in the live index.
  const homesBySlug = new Map<string, Map<string, OpenHouseHome>>();
  for (const slug of new Set(due.map((a) => a.city_slug))) {
    const keys = soonestKeys(bySlug.get(slug) ?? []);
    const homes = new Map<string, OpenHouseHome>();
    if (keys.length) {
      try {
        const res = await ts.collections('properties').documents().search({
          q: '*',
          query_by: 'City',
          filter_by: `id:[${keys.join(',')}] && TransactionType:=\`For Sale\` && PropertyType:!=Commercial`,
          per_page: keys.length,
          include_fields: 'id,UnparsedAddress,ListPrice,BedroomsAboveGrade,BedroomsTotal,BathroomsTotalInteger,ListOfficeName,primaryImageUrl',
        });
        for (const h of res.hits ?? []) {
          const d = h.document as Record<string, unknown>;
          homes.set(String(d.id), {
            listing_key: String(d.id),
            address: (d.UnparsedAddress as string) || 'Home for sale',
            price: num(d.ListPrice),
            beds: num(d.BedroomsAboveGrade) ?? num(d.BedroomsTotal),
            baths: num(d.BathroomsTotalInteger),
            brokerage: (d.ListOfficeName as string) || null,
            thumb: (d.primaryImageUrl as string) || null,
          });
        }
      } catch (e) {
        console.error('[alerts] open house lookup failed', slug, e instanceof Error ? e.message : e);
        continue;
      }
    }
    homesBySlug.set(slug, homes);
  }

  let emailed = 0;
  let failed = 0;
  const markSent = (id: number) => supabase.from('open_house_alerts').update({ last_sent_on: win.today }).eq('id', id);
  for (const a of due) {
    const homes = homesBySlug.get(a.city_slug);
    if (!homes) continue; // the lookup failed: try again on the next run tonight
    const { days, total, shown } = openHouseDays(bySlug.get(a.city_slug) ?? [], homes);
    if (shown === 0) continue; // no open house this week: no email
    if (undeliverableReason(a.email)) {
      if (!dryRun) await markSent(a.id);
      continue;
    }
    const uUrl = unsubscribeUrl(a.email, SITE);
    const { subject, html, text } = renderOpenHouseAlertEmail({ city: a.city, slug: a.city_slug, days, total, shown, unsubscribeUrl: uUrl });
    if (dryRun) {
      console.log(`[alerts][dry-run] open-house-alert → ${a.email}: "${subject}"`);
      emailed++;
      continue;
    }
    const out = await pacer.send({
      kind: 'open-house-alert',
      from: SENDERS.alerts.from,
      to: a.email,
      subject,
      html,
      text,
      headers: { 'List-Unsubscribe': `<${uUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    });
    if (out.status === 'sent') {
      emailed++;
      await markSent(a.id);
      continue;
    }
    failed++;
    console.error(`[alerts] open-house-alert NOT SENT to ${a.email}: ${out.error}`);
    if (out.status === 'quota') break;
  }

  console.log(`[alerts] open_house_alerts: ${alerts.length} active, ${due.length} due, ${emailed} emailed, ${failed} NOT SENT.`);
  return { processed: alerts.length, emailed, failed, skipped: null };
}
