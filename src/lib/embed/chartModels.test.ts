import { describe, it, expect } from 'vitest';
import { bestMonthModel, daysToSellModel, medianPriceModel, rankWindow } from './chartModels';
import type { MarketOutlook } from '@/lib/data/marketOutlook';
import type { SellingTime } from '@/lib/data/sellingTime';

const series = (n: number) =>
  Array.from({ length: n }, (_, i) => {
    const m = String((i % 12) + 1).padStart(2, '0');
    const y = 2025 + Math.floor(i / 12);
    return { month: `${y}-${m}`, label: `x`, medianPrice: 800_000 + i * 1000, sales: 100, soldToList: 99 };
  });

const outlook = (n: number) => ({ series: series(n), updatedLabel: 'December 14, 2026' }) as unknown as MarketOutlook;

const selling = (over: Partial<SellingTime> = {}) =>
  ({
    updatedIso: '2026-12-14T08:00:00.000Z',
    updatedLabel: 'December 14, 2026',
    months: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, label: `m${i + 1}`, sales: 100 + i })),
    stats: { rank: { position: 2, of: 3, cities: [{ city: 'A', days: 10 }, { city: 'Toronto', days: 20 }, { city: 'C', days: 30 }] }, sold: null },
    ...over,
  }) as unknown as SellingTime;

describe('chart models follow the city pages', () => {
  it('median-price needs 6+ months, like MonthlyMarketCharts', () => {
    expect(medianPriceModel('Toronto', 'toronto', null)).toBeNull();
    expect(medianPriceModel('Toronto', 'toronto', outlook(5))).toBeNull();
    const m = medianPriceModel('Toronto', 'toronto', outlook(24))!;
    expect(m.points).toHaveLength(24);
    expect(m.period).toBe('January 2025 to December 2026');
  });

  it('days-to-sell needs the page rank, and marks the city', () => {
    expect(daysToSellModel('Toronto', 'toronto', selling({ stats: { rank: null } as unknown as SellingTime['stats'] }))).toBeNull();
    const m = daysToSellModel('Toronto', 'toronto', selling())!;
    expect(m.rows.map((r) => r.me)).toEqual([false, true, false]);
    expect(m.period).toBe('12 months to December 14, 2026');
  });

  it('best-month needs all 12 months, over the 24 full months before the data month', () => {
    expect(bestMonthModel('Toronto', 'toronto', selling({ months: null }))).toBeNull();
    const m = bestMonthModel('Toronto', 'toronto', selling())!;
    expect(m.bars).toHaveLength(12);
    expect(m.bars.filter((b) => b.strong).map((b) => b.label)).toEqual(['Oct', 'Nov', 'Dec']);
    expect(m.period).toBe('December 2024 to November 2026');
  });
});

describe('rankWindow', () => {
  it('keeps every row when they fit', () => {
    expect(rankWindow(5, 2)).toEqual([0, 1, 2, 3, 4]);
  });
  it('keeps the fastest, the slowest and the neighbours of the city', () => {
    for (const me of [0, 1, 10, 17, 32, 33]) {
      const w = rankWindow(34, me);
      expect(w).toHaveLength(9);
      expect(w[0]).toBe(0);
      expect(w[w.length - 1]).toBe(33);
      expect(w).toContain(me);
      expect(new Set(w).size).toBe(9);
    }
  });
});
