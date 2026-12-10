-- 183 — market temperature: sales ÷ new listings (SNLR) by month, for the dashboard chart.
--
-- CREA's rule of thumb: under 40% is a buyer's market, 40–60% balanced, over 60% a seller's
-- market. The dashboard plots it per tracked market (lib/dashboard/marketTemperature.ts),
-- corrected for the VOW sales undercount there, not here: this file returns raw counts.
--
-- Two halves:
--   sales        — raw_vow_sold, For Sale, by purchase_contract_date month. Fast (~0.3s for
--                  Toronto) on the existing region indexes.
--   new listings — `listings` by original_entry_timestamp month. The region predicate is an
--                  OR over city / city_region / region_aliases, which no index can serve, so
--                  a live count seq-scans ~460k rows (~12s for Toronto). It is therefore rolled
--                  up nightly into listing_new_monthly (one row per city × community × month,
--                  a few thousand rows) by refresh_listing_new_monthly(), and the RPC reads the
--                  rollup with the same predicate.
--
-- A home relisted twice in one month counts once that month (distinct property_hash, else
-- listing_key). Both halves drop the same non-residential sub-types, because raw_vow_sold is
-- residential only and a commercial listing has no sale to be matched against.
--
-- DATA FLOOR. `listings` only holds homes listed since the feed began plus the ones that were
-- still active then, so months before 2026-04 under-count new listings by 10–100× (Toronto
-- 2025-10: 65 rows). The caller passes p_from no earlier than that floor (marketTemperature.ts
-- LISTINGS_COMPLETE_FROM); the refresh default matches it.
--
-- The CountyOrParish arm of the other region RPCs is left out: it detoasts raw_payload for
-- every row the other arms miss, which is what makes them slow. Counties are not dashboard
-- markets.
--
-- Run: npx tsx scripts/admin/applyMigrationFiles.ts 183_market_temperature.sql
-- Then: npx tsx scripts/admin/refresh-listing-new-monthly.ts --apply  (nightly in daily-sync)
-- Reversible: DROP FUNCTION x2, DROP TABLE.

CREATE TABLE IF NOT EXISTS public.listing_new_monthly (
  city_lower        text        NOT NULL,
  city_region_lower text        NOT NULL DEFAULT '',
  month             date        NOT NULL,
  homes             integer     NOT NULL,
  computed_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (city_lower, city_region_lower, month)
);

CREATE INDEX IF NOT EXISTS idx_listing_new_monthly_region
  ON public.listing_new_monthly (city_region_lower, month);

COMMENT ON TABLE public.listing_new_monthly IS
  'New residential sale listings per city x community x month (distinct homes), for region_market_temperature (migration 183). Rebuilt nightly by refresh_listing_new_monthly().';

ALTER TABLE public.listing_new_monthly ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.refresh_listing_new_monthly(p_from date DEFAULT '2026-04-01')
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
SET statement_timeout TO '300s'
AS $$
DECLARE
  n integer;
BEGIN
  -- Full rebuild in one transaction: readers see the old rows until it commits.
  DELETE FROM public.listing_new_monthly;
  INSERT INTO public.listing_new_monthly (city_lower, city_region_lower, month, homes)
  SELECT lower(l.city),
         coalesce(lower(l.city_region), ''),
         date_trunc('month', l.original_entry_timestamp)::date,
         count(DISTINCT coalesce(nullif(l.property_hash, ''), l.listing_key))::int
  FROM public.listings l
  WHERE l.city IS NOT NULL
    AND l.list_price >= 50000
    AND l.original_entry_timestamp >= p_from
    AND coalesce(l.property_sub_type, '') !~* 'office|retail|industrial|commercial|investment|business|land|farm|parking|locker'
  GROUP BY 1, 2, 3;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

CREATE OR REPLACE FUNCTION public.region_market_temperature(p_region text, p_from date)
RETURNS TABLE (month date, sales integer, new_listings integer)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
SET statement_timeout TO '20s'
AS $$
  WITH months AS (
    -- Complete months only: a half-month has half the sales AND half the listings, but the
    -- two halves fill at different speeds (sales are reported days after the firm date).
    SELECT generate_series(
             date_trunc('month', p_from)::date,
             (date_trunc('month', current_date) - interval '1 month')::date,
             interval '1 month'
           )::date AS month
  ),
  aliases AS (
    SELECT member_city FROM region_aliases WHERE region = lower(p_region)
  ),
  sold AS (
    SELECT date_trunc('month', s.purchase_contract_date)::date AS month, count(*)::int AS n
    FROM raw_vow_sold s
    WHERE (
        lower(s.city) = lower(p_region)
        OR lower(s.city_region) = lower(p_region)
        OR lower(s.city) = ANY (ARRAY(SELECT member_city FROM aliases))
        OR (
          lower(s.city) >= lower(p_region) || ' '
          AND lower(s.city) <  lower(p_region) || chr(33)
          AND lower(s.city) ~ ('^' || lower(p_region) || ' [cwe][0-9][0-9]$')
        )
      )
      AND s.transaction_type = 'For Sale'
      AND s.close_price >= 50000
      AND coalesce(s.property_sub_type, '') !~* 'office|retail|industrial|commercial|investment|business|land|farm|parking|locker'
      AND s.purchase_contract_date >= date_trunc('month', p_from)
      AND s.purchase_contract_date <  date_trunc('month', current_date)
    GROUP BY 1
  ),
  listed AS (
    SELECT r.month, sum(r.homes)::int AS n
    FROM listing_new_monthly r
    WHERE (
        r.city_lower = lower(p_region)
        OR r.city_region_lower = lower(p_region)
        OR r.city_lower = ANY (ARRAY(SELECT member_city FROM aliases))
        OR (
          r.city_lower >= lower(p_region) || ' '
          AND r.city_lower <  lower(p_region) || chr(33)
          AND r.city_lower ~ ('^' || lower(p_region) || ' [cwe][0-9][0-9]$')
        )
      )
      AND r.month >= date_trunc('month', p_from)
    GROUP BY 1
  )
  SELECT m.month, coalesce(s.n, 0), coalesce(l.n, 0)
  FROM months m
  LEFT JOIN sold s ON s.month = m.month
  LEFT JOIN listed l ON l.month = m.month
  ORDER BY m.month
$$;

COMMENT ON FUNCTION public.region_market_temperature(text, date) IS
  'Monthly sales and new listings for one dashboard market, complete months from p_from (migration 183). Raw counts; the VOW undercount correction lives in lib/dashboard/marketTemperature.ts. SECURITY INVOKER — service_role only.';

REVOKE ALL ON public.listing_new_monthly FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.listing_new_monthly TO service_role;
REVOKE ALL ON FUNCTION public.refresh_listing_new_monthly(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_listing_new_monthly(date) TO service_role;
REVOKE ALL ON FUNCTION public.region_market_temperature(text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.region_market_temperature(text, date) TO service_role;
