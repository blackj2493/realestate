-- 185 — owner_home: the one home a dashboard user says they own ("My home").
--
-- What it powers: the dashboard's My home section (lib/dashboard/myHome.ts). What homes like
-- theirs sold for nearby (sold_price_range, migration 182), the latest nearby sales, homes for
-- sale around them, and their market's temperature (migration 183).
--
-- WHY NOT address_watches (077). A watch is any home someone wants an email about, keyed on an
-- email address and written by anonymous visitors. "This is MY home" is a different claim, made
-- by an account, and it needs what a watch does not carry: the home type and bedrooms that pick
-- the comparable sales. One row per account (v1: one home).
--
-- The address is stored as resolved by the server (geocoder + nearby sold communities), never
-- as typed: the client cannot plant coordinates or a community. Owner-only RLS; gone with the
-- account (ON DELETE CASCADE).
--
-- Run: npx tsx scripts/admin/applyMigrationFiles.ts 185_owner_home.sql
-- Reversible: DROP TABLE public.owner_home.

CREATE TABLE IF NOT EXISTS public.owner_home (
  user_id      uuid             PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  address      text             NOT NULL CHECK (length(address) BETWEEN 3 AND 200),
  unit         text                      CHECK (unit IS NULL OR length(unit) <= 20),
  city         text             NOT NULL CHECK (length(city) BETWEEN 1 AND 100),
  city_region  text                      CHECK (city_region IS NULL OR length(city_region) <= 100),
  postal       text                      CHECK (postal IS NULL OR postal ~ '^[A-Z][0-9][A-Z][0-9][A-Z][0-9]$'),
  lat          double precision NOT NULL CHECK (lat BETWEEN 41 AND 57),
  lng          double precision NOT NULL CHECK (lng BETWEEN -96 AND -74),
  sub_type     text             NOT NULL CHECK (sub_type IN ('Detached', 'Semi-Detached', 'Townhouse', 'Condo Apartment')),
  beds         smallint                  CHECK (beds IS NULL OR beds BETWEEN 0 AND 12),
  created_at   timestamptz      NOT NULL DEFAULT now(),
  updated_at   timestamptz      NOT NULL DEFAULT now()
);

ALTER TABLE public.owner_home ENABLE ROW LEVEL SECURITY;

CREATE POLICY "owner_home_select_own" ON public.owner_home
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "owner_home_insert_own" ON public.owner_home
  FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "owner_home_update_own" ON public.owner_home
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "owner_home_delete_own" ON public.owner_home
  FOR DELETE USING (auth.uid() = user_id);

REVOKE ALL ON public.owner_home FROM anon;
-- Since 2026-10-30 new public tables get no API-role grants by default. The dashboard reads
-- and writes with the user session (authenticated, RLS-scoped); service_role is for admin
-- scripts.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.owner_home TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.owner_home TO service_role;

COMMENT ON TABLE public.owner_home IS
  'The home a dashboard user owns (migration 185): server-resolved address, community, postal, point, type and beds. One row per account. Owner-only RLS.';
