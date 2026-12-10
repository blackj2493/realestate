import { describe, it, expect } from 'vitest';
import { DEFAULT_OPTIONS, deadlineAfter, parseRefreshArgs, wasRefreshed } from './campaignRefreshPlan';

describe('parseRefreshArgs', () => {
  it('defaults to a dry run with the nightly settings', () => {
    expect(parseRefreshArgs([])).toEqual(DEFAULT_OPTIONS);
  });

  it('reads every flag', () => {
    expect(
      parseRefreshArgs([
        '--apply', '--stale-hours=12', '--limit=500', '--concurrency=2',
        '--delay-ms=250', '--deadline-utc=09:30', '--max-misses=10',
      ])
    ).toEqual({
      apply: true, staleHours: 12, limit: 500, concurrency: 2,
      delayMs: 250, deadlineUtc: '09:30', maxConsecutiveMisses: 10,
    });
  });

  it('rejects a bad deadline and a zero concurrency', () => {
    expect(() => parseRefreshArgs(['--deadline-utc=25:00'])).toThrow();
    expect(() => parseRefreshArgs(['--concurrency=0'])).toThrow();
  });
});

describe('deadlineAfter', () => {
  it('stops the same day when started before the deadline', () => {
    const start = Date.parse('2026-12-10T05:10:00Z');
    expect(new Date(deadlineAfter(start, '11:00')).toISOString()).toBe('2026-12-10T11:00:00.000Z');
  });

  it('rolls to the next day when started after the deadline', () => {
    const start = Date.parse('2026-12-10T14:00:00Z');
    expect(new Date(deadlineAfter(start, '11:00')).toISOString()).toBe('2026-12-11T11:00:00.000Z');
  });
});

describe('wasRefreshed', () => {
  const runStart = Date.parse('2026-12-10T05:10:00Z');

  it('is true for a fetch made during this run', () => {
    expect(wasRefreshed('2026-12-10T05:11:02Z', runStart)).toBe(true);
  });

  it('is false when the prior row came back (feed failed)', () => {
    expect(wasRefreshed('2026-12-08T13:00:00Z', runStart)).toBe(false);
    expect(wasRefreshed(null, runStart)).toBe(false);
  });
});
