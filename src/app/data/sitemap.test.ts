import { describe, it, expect } from 'vitest';

import { LIVE_TRACKERS } from '@/lib/data/trackers';
import { LIVE_FINDINGS } from '@/lib/data/findings';
import { OUTLOOK_CITIES } from '@/lib/data/outlookCities';
import { getCityMarkets } from '@/lib/data/cityMarkets';
import sitemap from './sitemap';
import { basementValuePath, getBasementData } from '@/lib/data/basementValue';
import { getPriceChangeData, priceChangePath } from '@/lib/data/priceChange';
import { CHILD_CARE_PATH } from '@/lib/childcare/paths';
import { condoPricesPath, getCondoData } from '@/lib/data/condoPrices';
import { landTransferTaxPath, lttCities } from '@/lib/data/landTransferTaxPages';
import { getTaxData, propertyTaxPath } from '@/lib/data/propertyTax';
import { affordabilityPath, getAffordData } from '@/lib/data/affordability';
import { getSchoolData } from '@/lib/data/schoolPrices';
import { getSoldData } from '@/lib/data/soldPrices';
import { getBestTimeData } from '@/lib/data/bestTimeToSell';
import { reportPath } from '@/lib/data/reportPaths';
import { EDITIONS } from '@/lib/data/reportEditions';

const SITE = 'https://www.pureproperty.ca';

describe('/data/sitemap.xml', () => {
  it('declares the hub, the press desk, the findings index, and every live page', () => {
    const urls = sitemap().map((e) => e.url);

    expect(urls).toContain(`${SITE}/data`);
    expect(urls).toContain(`${SITE}/data/for-journalists`);
    expect(urls).toContain(`${SITE}/data/methodology`);
    // The embeddable-charts landing page: the URL partner outreach emails link to.
    expect(urls).toContain(`${SITE}/data/embed`);
    expect(urls).toContain(`${SITE}/data/findings`);
    for (const t of LIVE_TRACKERS) expect(urls).toContain(`${SITE}/data/${t.slug}`);
    for (const f of LIVE_FINDINGS) expect(urls).toContain(`${SITE}/data/findings/${f.slug}`);
    // Basement value: the hub plus each city the data file publishes (no DB, a static file).
    const basementCities = getBasementData().cities.filter((c) => c.modelA);
    expect(urls).toContain(`${SITE}${basementValuePath()}`);
    for (const c of basementCities) expect(urls).toContain(`${SITE}${basementValuePath(c.slug)}`);
    const priceCities = getPriceChangeData().cities.filter((c) => c.all);
    for (const c of getCondoData().cities) expect(urls).toContain(`${SITE}${condoPricesPath(c.slug)}`);
    for (const c of lttCities()) expect(urls).toContain(`${SITE}${landTransferTaxPath(c.slug)}`);
    for (const c of getTaxData().cities) expect(urls).toContain(`${SITE}${propertyTaxPath(c.slug)}`);
    for (const c of getAffordData().cities) expect(urls).toContain(`${SITE}${affordabilityPath(c.slug)}`);
    expect(urls).toContain(`${SITE}${priceChangePath()}`);
    for (const c of priceCities) expect(urls).toContain(`${SITE}${priceChangePath(c.slug)}`);
    expect(urls).toContain(`${SITE}${CHILD_CARE_PATH}`);
    expect(urls).toContain(`${SITE}${reportPath()}`);
    for (const e of EDITIONS) expect(urls).toContain(`${SITE}${reportPath(e.edition)}`);
    expect(urls).toHaveLength(1 /* child care, Toronto */ + 1 /* methodology */ + 1 /* embed landing */ + 3 + LIVE_TRACKERS.length + LIVE_FINDINGS.length + 2 + OUTLOOK_CITIES.length * 2 + getCityMarkets().cities.length * 3 + OUTLOOK_CITIES.length + getCityMarkets().cities.length + 1 + basementCities.length + 1 + priceCities.length + 1 + getCondoData().cities.length + 1 + OUTLOOK_CITIES.length + 1 + getSchoolData().cities.length + 1 + getSoldData().cities.length + 1 + getBestTimeData().cities.length + 1 + lttCities().length + 1 + getTaxData().cities.length + 1 + getAffordData().cities.length + 1 + EDITIONS.length);
  });

  it('declares only /data URLs, so its coverage number means one thing', () => {
    // The entire point of the split is a Search Console row that reports on the data desk
    // and nothing else. One stray listing URL in here makes that number unreadable.
    for (const e of sitemap()) {
      expect(new URL(e.url).pathname.startsWith('/data')).toBe(true);
    }
  });

  it('needs no database, so it cannot fail the way the root sitemap can', () => {
    // No mocks are registered in this file. If this ever starts needing a Supabase stub,
    // the data desk's sitemap has grown a dependency that can empty it during an incident.
    expect(() => sitemap()).not.toThrow();
    expect(sitemap().length).toBeGreaterThan(0);
  });

  it('stamps each finding with its own date, never "now"', () => {
    // A finding is a snapshot. Claiming daily freshness on static analysis is what gets a
    // sitemap discounted wholesale.
    for (const f of LIVE_FINDINGS) {
      const entry = sitemap().find((e) => e.url === `${SITE}/data/findings/${f.slug}`);
      expect(entry?.lastModified).toEqual(new Date(`${f.updated ?? f.published}T12:00:00Z`));
    }
  });
});
