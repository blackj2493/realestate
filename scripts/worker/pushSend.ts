/**
 * The morning push: one notification per person for the saved-home events waiting in push_outbox
 * (migration 188). Run by .github/workflows/morning-push.yml.
 *
 *   npx tsx scripts/worker/pushSend.ts [--dry-run]
 *
 * Exits 0 and does nothing without VAPID_PRIVATE_KEY, or outside 08:00-21:00 Toronto. Events older
 * than 36 hours are not sent: the price may have moved, and the email has already told the story.
 */
import 'dotenv/config';
import webpush from 'web-push';
import { getServiceRoleClient } from '@/lib/supabase/client';
import { inSendHours, pushMessage, type PushEvent } from '@/lib/push/model';
import { PUSH_PUBLIC_KEY } from '@/lib/push/publicKey';

const DRY = process.argv.includes('--dry-run');
const MAX_AGE_MS = 36 * 60 * 60 * 1000;
/** Kept this long so the unique key still blocks a repeat, then deleted. */
const KEEP_MS = 60 * 24 * 60 * 60 * 1000;
const PAGE = 1000;

interface OutboxRow {
  id: number;
  user_id: string;
  event: PushEvent;
}

async function main() {
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!PUSH_PUBLIC_KEY || !privateKey) {
    console.log('[push] No key pair yet. Nothing sent.');
    return;
  }
  const now = new Date();
  if (!DRY && !inSendHours(now)) {
    console.log('[push] Outside 08:00-21:00 Toronto. Nothing sent; the next run picks it up.');
    return;
  }
  webpush.setVapidDetails('https://www.pureproperty.ca', PUSH_PUBLIC_KEY, privateKey);
  const sb = getServiceRoleClient();

  const waiting: OutboxRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .from('push_outbox')
      .select('id, user_id, event')
      .is('sent_at', null)
      .gte('created_at', new Date(now.getTime() - MAX_AGE_MS).toISOString())
      .order('id')
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`outbox read failed: ${error.message}`);
    waiting.push(...((data ?? []) as OutboxRow[]));
    if ((data ?? []).length < PAGE) break;
  }
  const byUser = new Map<string, OutboxRow[]>();
  for (const r of waiting) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r]);

  let people = 0;
  let sent = 0;
  let gone = 0;
  let failed = 0;
  for (const [userId, rows] of byUser) {
    const message = pushMessage(rows.map((r) => r.event));
    if (!message) continue;
    const { data: devices, error } = await sb
      .from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', userId);
    if (error) {
      failed++;
      console.error('[push] device read failed:', error.message);
      continue;
    }
    if (DRY) {
      console.log(`[push] would send to ${devices?.length ?? 0} device(s): ${message.title}`);
      continue;
    }
    let reached = 0;
    for (const d of devices ?? []) {
      try {
        await webpush.sendNotification(
          { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
          JSON.stringify(message),
          { TTL: 12 * 60 * 60, timeout: 10_000 }
        );
        reached++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          // The browser dropped the subscription (site data cleared, app removed).
          await sb.from('push_subscriptions').delete().eq('id', d.id);
          gone++;
        } else {
          failed++;
          console.error(`[push] send failed (${status ?? 'network'}):`, e instanceof Error ? e.message : e);
        }
      }
    }
    sent += reached;
    if (reached > 0) {
      people++;
      const { error: markError } = await sb
        .from('push_outbox').update({ sent_at: new Date().toISOString() }).in('id', rows.map((r) => r.id));
      if (markError) console.error('[push] could not mark as sent:', markError.message);
    }
  }
  if (!DRY) await sb.from('push_outbox').delete().lt('created_at', new Date(now.getTime() - KEEP_MS).toISOString());

  console.log(`[push] Done. ${waiting.length} events, ${people} people, ${sent} devices reached, ${gone} expired devices removed, ${failed} failed.`);
  // Every send refused = a wrong key or a broken service, not one bad phone. Turn the run red.
  if (failed > 0 && sent === 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error('[push] Fatal:', e instanceof Error ? e.message : e);
  process.exit(1);
});
