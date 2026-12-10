-- 182 — sold_price_range: the price band similar homes sold in, as aggregates only.
--
-- Feeds the "Sold nearby" bar on dashboard home cards (lib/dashboard/cardFacts.ts). The
-- card shows the asking price as a dot on the 10th–90th percentile of comparable sales, so
-- a buyer can see whether the ask sits inside what the market has paid — without trusting
-- our estimate (median error ~11.5%, worse above $1.5M; see the 2026-12-03 backtest).
--
-- Comparable = same property sub-type spellings, For Sale, contract within the window,
-- total bedrooms (above + below grade) inside [p_beds_min, p_beds_max] when given, close
-- price >= p_price_floor. Two geographies in ONE call, finest first, so the caller picks
-- the first rung with enough sales:
--   community — raw_vow_sold.city_region matches any of p_city_regions (the AVM's candidate
--               spellings, normalizeType.cityRegionLookupCandidates), served by
--               idx_raw_vow_sold_anchor_contract;
--   fsa       — postal FSA alone, served by idx_vow_sold_fsa_pcd. No city predicate: an FSA is
--               unique in Canada, and raw_vow_sold.city holds area names in some boards
--               (Ottawa rows say e.g. "Overbrook"), so `city = 'Ottawa'` matched nothing.
-- A rung with no key (NULL / empty) returns n = 0. City-wide is deliberately not a rung:
-- a city band is too wide to say anything about one home.
--
-- Returns counts and percentiles only — no row, address or price of any single sale leaves
-- the database (TRREB VOW: sold data shown as aggregates). SECURITY INVOKER, service_role
-- only, like sold_fsa_comps (migration 134). Reversible: DROP FUNCTION.

CREATE OR REPLACE FUNCTION public.sold_price_range(
  p_city_regions text[],
  p_fsa          text,
  p_sub_types    text[],
  p_beds_min     integer,
  p_beds_max     integer,
  p_price_floor  numeric,
  p_cutoff       date
)
RETURNS TABLE (
  rung text,
  n    integer,
  p10  numeric,
  p25  numeric,
  p50  numeric,
  p75  numeric,
  p90  numeric
)
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = public, pg_temp
SET statement_timeout TO '10s'
AS $$
  WITH community AS (
    SELECT s.close_price
    FROM public.raw_vow_sold s
    WHERE coalesce(array_length(p_city_regions, 1), 0) > 0
      AND s.city_region = ANY(p_city_regions)
      AND s.property_sub_type = ANY(p_sub_types)
      AND s.transaction_type = 'For Sale'
      AND s.purchase_contract_date >= p_cutoff
      AND s.close_price >= p_price_floor
      AND (p_beds_min IS NULL
           OR (coalesce(s.bedrooms_above_grade, 0) + coalesce(s.bedrooms_below_grade, 0))
              BETWEEN p_beds_min AND p_beds_max)
  ),
  fsa AS (
    SELECT s.close_price
    FROM public.raw_vow_sold s
    WHERE coalesce(btrim(p_fsa), '') <> ''
      AND upper(left(btrim(s.postal_code), 3)) = upper(btrim(p_fsa))
      AND s.property_sub_type = ANY(p_sub_types)
      AND s.transaction_type = 'For Sale'
      AND s.purchase_contract_date >= p_cutoff
      AND s.close_price >= p_price_floor
      AND (p_beds_min IS NULL
           OR (coalesce(s.bedrooms_above_grade, 0) + coalesce(s.bedrooms_below_grade, 0))
              BETWEEN p_beds_min AND p_beds_max)
  )
  SELECT 'community'::text, count(*)::int,
         percentile_cont(0.10) WITHIN GROUP (ORDER BY close_price)::numeric,
         percentile_cont(0.25) WITHIN GROUP (ORDER BY close_price)::numeric,
         percentile_cont(0.50) WITHIN GROUP (ORDER BY close_price)::numeric,
         percentile_cont(0.75) WITHIN GROUP (ORDER BY close_price)::numeric,
         percentile_cont(0.90) WITHIN GROUP (ORDER BY close_price)::numeric
  FROM community
  UNION ALL
  SELECT 'fsa'::text, count(*)::int,
         percentile_cont(0.10) WITHIN GROUP (ORDER BY close_price)::numeric,
         percentile_cont(0.25) WITHIN GROUP (ORDER BY close_price)::numeric,
         percentile_cont(0.50) WITHIN GROUP (ORDER BY close_price)::numeric,
         percentile_cont(0.75) WITHIN GROUP (ORDER BY close_price)::numeric,
         percentile_cont(0.90) WITHIN GROUP (ORDER BY close_price)::numeric
  FROM fsa
$$;

COMMENT ON FUNCTION public.sold_price_range(text[], text, text[], integer, integer, numeric, date) IS
  'Aggregate sold-price band (n, p10..p90) for homes like a subject, community and FSA rungs. '
  'Aggregates only (VOW). Called by lib/dashboard/cardFactsServer.ts. SECURITY INVOKER — service_role only.';

REVOKE ALL ON FUNCTION public.sold_price_range(text[], text, text[], integer, integer, numeric, date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sold_price_range(text[], text, text[], integer, integer, numeric, date)
  TO service_role;
