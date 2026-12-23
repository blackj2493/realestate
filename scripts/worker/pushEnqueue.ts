/**
 * Queue tonight's saved-home events for the morning push (migration 188). Called by the digest run
 * (alerts.ts), which has already worked out what changed. The unique (user_id, event_key) drops
 * an event that an earlier night queued.
 *
 * Push has its own on/off switch per device, so the email settings do not gate it. NEVER throws:
 * a push problem must not cost anybody their email.
 */
import type { getServiceRoleClient } from '@/lib/supabase/client';
import type { DropAlert, StatusChangeAlert } from '@/lib/alerts/digest';
import { pushEvents } from '@/lib/push/model';

const BATCH = 200;

export async function enqueuePushes(
  supabase: ReturnType<typeof getServiceRoleClient>,
  dropsByUser: Map<string, DropAlert[]>,
  statusByUser: Map<string, StatusChangeAlert[]>
): Promise<number> {
  try {
    const users = [...new Set([...dropsByUser.keys(), ...statusByUser.keys()])];
    const subscribed = new Set<string>();
    for (let i = 0; i < users.length; i += BATCH) {
      const { data, error } = await supabase
        .from('push_subscriptions')
        .select('user_id')
        .in('user_id', users.slice(i, i + BATCH));
      if (error) throw new Error(error.message);
      for (const r of data ?? []) subscribed.add(r.user_id as string);
    }
    const rows = [...subscribed].flatMap((user_id) => {
      const byKey = new Map(
        pushEvents(dropsByUser.get(user_id) ?? [], statusByUser.get(user_id) ?? []).map((e) => [e.key, e])
      );
      return [...byKey.values()].map((event) => ({ user_id, event_key: event.key, event }));
    });
    for (let i = 0; i < rows.length; i += BATCH) {
      const { error } = await supabase
        .from('push_outbox')
        .upsert(rows.slice(i, i + BATCH), { onConflict: 'user_id,event_key', ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    }
    console.log(`[push] queued up to ${rows.length} events for ${subscribed.size} people with alerts on.`);
    return rows.length;
  } catch (e) {
    console.warn('[push] queue skipped:', e instanceof Error ? e.message : e);
    return 0;
  }
}
