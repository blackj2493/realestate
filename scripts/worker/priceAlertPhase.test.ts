import { describe, expect, it, vi } from 'vitest';
import { runPriceAlertsPhase } from './priceAlertPhase';

process.env.ALERTS_UNSUBSCRIBE_SECRET ||= 'test-secret';

type Row = { id: number; email: string; city: string; max_price: number; last_notified_at: string | null; updated_at: string };

function fakes(rows: Row[], found: number, sendStatus: 'sent' | 'failed' | 'quota' = 'sent') {
  const updates: { id: number; patch: Record<string, unknown> }[] = [];
  const supabase = {
    from: () => ({
      select: () => ({ eq: () => ({ order: () => ({ range: async () => ({ data: rows, error: null }) }) }) }),
      update: (patch: Record<string, unknown>) => ({
        eq: async (_c: string, id: number) => {
          updates.push({ id, patch });
          return { error: null };
        },
      }),
    }),
  };
  const searches: string[] = [];
  const ts = {
    collections: () => ({
      documents: () => ({
        search: async (p: { filter_by: string }) => {
          searches.push(p.filter_by);
          const hits = Array.from({ length: Math.min(found, 6) }, (_, i) => ({
            document: { id: `W${1000000 + i}`, UnparsedAddress: `${i} Main St`, City: 'Ajax', ListPrice: 600000, ListOfficeName: 'Acme' },
          }));
          return { found, hits };
        },
      }),
    }),
  };
  const send = vi.fn<(input: Record<string, unknown>) => Promise<{ status: string; error?: string }>>(async () =>
    sendStatus === 'sent' ? { status: 'sent' } : { status: sendStatus, error: 'no' },
  );
  const pacer = { send, stats: () => ({}) };
  return { supabase, ts, pacer, updates, searches, send };
}

const run = (f: ReturnType<typeof fakes>) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  runPriceAlertsPhase(f.ts as any, f.supabase as any, f.pacer as any);

const row = (over: Partial<Row> = {}): Row => ({
  id: 1,
  email: 'ana.test@gmail.com',
  city: 'Ajax',
  max_price: 700000,
  last_notified_at: null,
  updated_at: '2026-11-29T12:00:00.000Z',
  ...over,
});

describe('runPriceAlertsPhase', () => {
  it('a new alert looks back to its sign-up, not further', async () => {
    const f = fakes([row()], 2);
    await run(f);
    expect(f.searches[0]).toContain(`EntryTimestamp:>${Date.parse('2026-11-29T12:00:00.000Z')}`);
    expect(f.searches[0]).toContain('ListPrice:<=700000');
  });

  it('sends once and moves the watermark only after the send is accepted', async () => {
    const f = fakes([row({ last_notified_at: '2026-11-28T07:00:00.000Z' })], 9);
    const r = await run(f);
    expect(r).toMatchObject({ emailed: 1, failed: 0, matched: 9 });
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0][0]).toMatchObject({ kind: 'price-alert', to: 'ana.test@gmail.com', subject: '9 new homes under $700,000 · Ajax' });
    expect(f.updates).toHaveLength(1);
  });

  it('a rejected send keeps the watermark, so it retries tomorrow', async () => {
    const f = fakes([row()], 3, 'failed');
    const r = await run(f);
    expect(r.failed).toBe(1);
    expect(f.updates).toHaveLength(0);
  });

  it('no new homes: no email and the window stays open', async () => {
    const f = fakes([row()], 0);
    const r = await run(f);
    expect(r.emailed).toBe(0);
    expect(f.send).not.toHaveBeenCalled();
    expect(f.updates).toHaveLength(0);
  });

  it('a quota stop ends the phase', async () => {
    const f = fakes([row({ id: 1 }), row({ id: 2, email: 'b.test@gmail.com' })], 3, 'quota');
    await run(f);
    expect(f.send).toHaveBeenCalledTimes(1);
  });
});

describe('runPriceAlertsPhase, undeliverable address', () => {
  it('never sends to a reserved domain, and moves its watermark so it is not retried nightly', async () => {
    const f = fakes([row({ email: 'ana@example.com' })], 3);
    await run(f);
    expect(f.send).not.toHaveBeenCalled();
    expect(f.updates).toHaveLength(1);
  });
});
