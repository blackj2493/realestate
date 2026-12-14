-- 186: Sold-market facts per peer group of homes, for the public /address pages
-- (/address/{prov}/{city}/{slug}).
--
-- WHY. Google indexes ~13% of the address sitemap (~70,000 URLs): it reads the anonymous
-- render (address, neighbourhood, redacted teaser) as thin. This precomputes, once a night,
-- what homes like each one sold for, so the page reads a handful of rows from one small
-- table and runs no aggregate over raw_vow_sold at request time.
--
-- GROUPS (one GROUPING SETS pass; the page falls back down this list when a group is thin):
--   scope 'community': city + city_region + property_sub_type + bedrooms above grade (5 = 5+)
--   scope 'community': city + city_region + property_sub_type        (beds = -1: all beds)
--   scope 'fsa'      : postal FSA + property_sub_type                (city = '', beds = -1)
--
-- DEFINITIONS (mirror the public /data builders):
--   sales           — raw_vow_sold, transaction_type 'For Sale', close $150K–$8M
--                     (scripts/data/buildSoldPrices.ts), by purchase_contract_date, over the
--                     12 FULL months before window_end (the 1st of the current month) and
--                     the 12 months before those (prev_*). Seller opt-outs excluded.
--   median_price    — rounded to the nearest $1,000, as /data/sold-prices publishes it.
--   median_ratio    — close / original_list_price, band 0.7–1.5; over_ask_share is the
--                     share of that sample above 1.
--   median_dom      — board DaysOnMarket, else the contract-date span, band 0–730
--                     (migration 163).
--   median_tax      — tax_annual_amount, $300–$100,000 and 0.1%–3% of the sale price
--                     (scripts/data/buildPropertyTax.ts), nearest $10.
--   median_fee      — association_fee (monthly), $50–$5,000 (buildCondoPrices.ts).
--
-- Aggregates only (counts, shares, medians); no listing key, address or single sale is
-- stored. A group with fewer than 5 sales in the last 12 months gets NO row: 5 is the
-- public-safety floor for a published aggregate (MIN_SAMPLE_N in snapshotPublicData.ts,
-- dataDrop/payload.ts, streetRecap/payload.ts). The page applies stricter floors on top
-- for what an anonymous visitor sees (src/lib/address/peerFacts.ts).
--
-- Who reads and writes it: service role only (the nightly refresh + the address page).
-- Refresh: scripts/admin/refresh-address-peer-facts.ts, a step in daily-sync.yml. NO pg_cron.
--
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS public.address_peer_facts (
  scope              text     NOT NULL CHECK (scope IN ('community', 'fsa')),
  city               text     NOT NULL DEFAULT '',
  area               text     NOT NULL,
  sub_type           text     NOT NULL,
  beds               smallint NOT NULL DEFAULT -1,
  window_end         date     NOT NULL,
  sales              integer  NOT NULL,
  median_price       integer,
  prev_sales         integer  NOT NULL DEFAULT 0,
  prev_median_price  integer,
  ratio_n            integer  NOT NULL DEFAULT 0,
  median_ratio       numeric(6, 4),
  over_ask_share     numeric(5, 3),
  dom_n              integer  NOT NULL DEFAULT 0,
  median_dom         integer,
  tax_n              integer  NOT NULL DEFAULT 0,
  median_tax         integer,
  prev_tax_n         integer  NOT NULL DEFAULT 0,
  prev_median_tax    integer,
  fee_n              integer  NOT NULL DEFAULT 0,
  median_fee         integer,
  prev_fee_n         integer  NOT NULL DEFAULT 0,
  prev_median_fee    integer,
  computed_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, city, area, sub_type, beds)
);

ALTER TABLE public.address_peer_facts ENABLE ROW LEVEL SECURITY;

-- Rebuilds the whole table in one transaction (DELETE + INSERT): a reader sees the old
-- night or the new night, never half. ~2s read-only on 2026-12-14 (~11k rows kept).
-- statement_timeout lives IN the definition (the service role's 8s default is too close).
CREATE OR REPLACE FUNCTION public.refresh_address_peer_facts()
RETURNS integer
LANGUAGE plpgsql
SET statement_timeout TO '180s'
AS $function$
DECLARE
  n integer;
BEGIN
  -- WHERE true: PostgREST runs pg_safeupdate, which rejects a bare DELETE from an RPC.
  DELETE FROM public.address_peer_facts WHERE true;

  WITH b AS (SELECT date_trunc('month', current_date)::date AS win_end),
  base AS (
    SELECT btrim(r.city) AS city,
           btrim(r.city_region) AS city_region,
           upper(left(btrim(r.postal_code), 3)) AS fsa,
           btrim(r.property_sub_type) AS sub_type,
           LEAST(r.bedrooms_above_grade::int, 5) AS beds,
           (r.purchase_contract_date >= b.win_end - interval '12 months') AS cur,
           r.close_price::numeric AS price,
           CASE WHEN r.original_list_price > 0
                 AND r.close_price / r.original_list_price BETWEEN 0.7 AND 1.5
                THEN r.close_price / r.original_list_price END AS ratio,
           CASE WHEN COALESCE(r.days_on_market, r.purchase_contract_date - r.listing_contract_date) BETWEEN 0 AND 730
                THEN COALESCE(r.days_on_market, r.purchase_contract_date - r.listing_contract_date) END AS dom,
           CASE WHEN r.tax_annual_amount BETWEEN 300 AND 100000
                 AND r.tax_annual_amount BETWEEN r.close_price * 0.001 AND r.close_price * 0.03
                THEN r.tax_annual_amount END AS tax,
           CASE WHEN r.association_fee BETWEEN 50 AND 5000 THEN r.association_fee END AS fee,
           b.win_end
    FROM raw_vow_sold r CROSS JOIN b
    WHERE r.transaction_type = 'For Sale'
      AND r.close_price BETWEEN 150000 AND 8000000
      AND r.purchase_contract_date >= b.win_end - interval '24 months'
      AND r.purchase_contract_date < b.win_end
      -- Seller opt-out: stricter than the /data builders, which do not filter it.
      AND r.internet_display_optout IS NOT TRUE
      AND r.internet_address_optout IS NOT TRUE
      AND COALESCE(btrim(r.property_sub_type), '') NOT IN
          ('', 'Vacant Land', 'Vacant Land Condo', 'Parking Space', 'Locker', 'Timeshare',
           'Commercial Retail', 'Sale Of Business', 'Store W Apt/Office', 'Other')
  ),
  g AS (
    SELECT
      CASE WHEN GROUPING(fsa) = 0 THEN 'fsa' ELSE 'community' END AS scope,
      city, city_region, fsa, sub_type, beds, GROUPING(beds) AS all_beds,
      max(win_end) AS win_end,
      count(*) FILTER (WHERE cur) AS sales,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY price) FILTER (WHERE cur) AS median_price,
      count(*) FILTER (WHERE NOT cur) AS prev_sales,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY price) FILTER (WHERE NOT cur) AS prev_median_price,
      count(ratio) FILTER (WHERE cur) AS ratio_n,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY ratio) FILTER (WHERE cur) AS median_ratio,
      avg(CASE WHEN ratio > 1.0001 THEN 1 ELSE 0 END) FILTER (WHERE cur AND ratio IS NOT NULL) AS over_ask_share,
      count(dom) FILTER (WHERE cur) AS dom_n,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY dom) FILTER (WHERE cur) AS median_dom,
      count(tax) FILTER (WHERE cur) AS tax_n,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY tax) FILTER (WHERE cur) AS median_tax,
      count(tax) FILTER (WHERE NOT cur) AS prev_tax_n,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY tax) FILTER (WHERE NOT cur) AS prev_median_tax,
      count(fee) FILTER (WHERE cur) AS fee_n,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY fee) FILTER (WHERE cur) AS median_fee,
      count(fee) FILTER (WHERE NOT cur) AS prev_fee_n,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY fee) FILTER (WHERE NOT cur) AS prev_median_fee
    FROM base
    GROUP BY GROUPING SETS ((city, city_region, sub_type, beds), (city, city_region, sub_type), (fsa, sub_type))
  )
  INSERT INTO public.address_peer_facts
    (scope, city, area, sub_type, beds, window_end, sales, median_price, prev_sales, prev_median_price,
     ratio_n, median_ratio, over_ask_share, dom_n, median_dom, tax_n, median_tax, prev_tax_n, prev_median_tax,
     fee_n, median_fee, prev_fee_n, prev_median_fee, computed_at)
  SELECT
    scope,
    CASE WHEN scope = 'fsa' THEN '' ELSE city END,
    CASE WHEN scope = 'fsa' THEN fsa ELSE city_region END,
    sub_type,
    CASE WHEN scope = 'fsa' OR all_beds = 1 THEN -1 ELSE beds END,
    win_end,
    sales,
    round(median_price / 1000) * 1000,
    prev_sales,
    round(prev_median_price / 1000) * 1000,
    ratio_n, round(median_ratio::numeric, 4), round(over_ask_share::numeric, 3),
    dom_n, round(median_dom)::int,
    tax_n, round(median_tax / 10) * 10, prev_tax_n, round(prev_median_tax / 10) * 10,
    fee_n, round(median_fee)::int, prev_fee_n, round(prev_median_fee)::int,
    now()
  FROM g
  WHERE sales >= 5
    AND (scope = 'fsa' OR (COALESCE(city, '') <> '' AND COALESCE(city_region, '') <> ''))
    AND (scope = 'community' OR COALESCE(fsa, '') ~ '^[A-Z][0-9][A-Z]$')
    AND (all_beds = 1 OR beds IS NOT NULL);

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;

-- ── Data API grants (REQUIRED since 2026-10-30) ─────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON public.address_peer_facts TO service_role;
REVOKE ALL ON FUNCTION public.refresh_address_peer_facts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_address_peer_facts() TO service_role;

COMMENT ON TABLE public.address_peer_facts IS
  'Sold-market facts per peer group (community + type + beds, community + type, FSA + type) for the /address pages: last 12 full months and the 12 before. Aggregates only; groups under 5 sales have no row. Rebuilt nightly by refresh_address_peer_facts() from daily-sync.yml.';

INSERT INTO schema_migrations (filename, applied_via)
VALUES ('186_address_peer_facts.sql', 'sql-editor')
ON CONFLICT (filename) DO NOTHING;
