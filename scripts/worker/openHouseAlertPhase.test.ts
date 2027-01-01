import { describe, expect, it, vi } from 'vitest';
import { runOpenHouseAlertsPhase } from './openHouseAlertPhase';

process.env.ALERTS_UNSUBSCRIBE_SECRET ||= 'test-secret';

type Alert = { id: number; email: string; city_slug: string; city: string; last_sent_on: string | null };
const THURSDAY = new Date('2026-12-03T08:00:00Z'); // 03:00 Thursday in Toronto

function fakes(alerts: Alert[], openHouses: Record<string, unknown>[], live: string[], sendStatus: 'sent' | 'failed' = 'sent') {
  const updates: { id: number; patch: Record<string, unknown> }[] = [];
  const chain = (rows: unknown[]) => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'gte', 'lte', 'or', 'order']) q[m] = () => q;
    q.range = async () => ({ data: rows, error: null });
    return q;
  };
  const supabase = {
    from: (t: string) => ({
      ...(chain(t === 'open_house_alerts' ? alerts : openHouses) as object),
      update: (patch: Record<string, unknown>) => ({
        eq: async (_c: string, id: number) => {
          updates.push({ id, patch });
          return { error: null };
        },
      }),
    }),
  };
  const search = vi.fn<(q: Record<string, unknown>) => Promise<unknown>>(async () => ({
    hits: live.map((id) => ({ document: { id, UnparsedAddress: `${id} Main St`, ListPrice: 700000, ListOfficeName: 'Acme', primaryImageUrl: `https://cdn/${id}.jpg` } })),
  }));
  const ts = {
    collections: () => ({
      documents: () => ({
        search,
      }),
    }),
  };
  const send = vi.fn<(input: Record<string, unknown>) => Promise<{ status: string; error?: string }>>(async () =>
    sendStatus === 'sent' ? { status: 'sent' } : { status: sendStatus, error: 'no' },
  );
  return { supabase, ts, pacer: { send, stats: () => ({}) }, updates, send, search };
}

const run = (f: ReturnType<typeof fakes>, now = THURSDAY) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  runOpenHouseAlertsPhase(f.ts as any, f.supabase as any, f.pacer as any, { now });

const alert = (over: Partial<Alert> = {}): Alert => ({ id: 1, email: 'ana.test@gmail.com', city_slug: 'mississauga', city: 'Mississauga', last_sent_on: null, ...over });
const oh = (key: string, city = 'Mississauga') => ({ listing_key: key, city, open_date: '2026-12-05', start_at: '2026-12-05T19:00:00Z', end_at: null, open_format: 'In Person', url: null });

describe('runOpenHouseAlertsPhase', () => {
  it('does nothing on a day other than Thursday', async () => {
    const f = fakes([alert()], [oh('W1')], ['W1']);
    const r = await run(f, new Date('2026-12-05T15:00:00Z'));
    expect(r.skipped).toBe('not-thursday');
    expect(f.send).not.toHaveBeenCalled();
  });

  it('on Thursday sends the city list and marks it sent', async () => {
    const f = fakes([alert()], [oh('W1'), oh('W2'), oh('X9', 'Brampton')], ['W1', 'W2']);
    const r = await run(f);
    expect(r.emailed).toBe(1);
    expect(f.send.mock.calls[0][0]).toMatchObject({ kind: 'open-house-alert', subject: '2 open houses · Mississauga · Thu to Sun' });
    expect(f.updates).toEqual([{ id: 1, patch: { last_sent_on: '2026-12-03' } }]);
  });

  it('asks for homes only, not commercial units, and puts the photo in the email', async () => {
    const f = fakes([alert()], [oh('W1')], ['W1']);
    await run(f);
    expect(f.search.mock.calls[0][0].filter_by).toContain('PropertyType:!=Commercial');
    expect(f.send.mock.calls[0][0].html).toContain('src="https://cdn/W1.jpg"');
  });

  it('a second run that night does not send again', async () => {
    const f = fakes([alert({ last_sent_on: '2026-12-03' })], [oh('W1')], ['W1']);
    const r = await run(f);
    expect(r.emailed).toBe(0);
    expect(f.send).not.toHaveBeenCalled();
  });

  it('no open house for sale this week: no email', async () => {
    const f = fakes([alert()], [oh('W1')], []);
    await run(f);
    expect(f.send).not.toHaveBeenCalled();
    expect(f.updates).toHaveLength(0);
  });

  it('a rejected send is not marked, so the next run retries', async () => {
    const f = fakes([alert()], [oh('W1')], ['W1'], 'failed');
    const r = await run(f);
    expect(r.failed).toBe(1);
    expect(f.updates).toHaveLength(0);
  });
});
