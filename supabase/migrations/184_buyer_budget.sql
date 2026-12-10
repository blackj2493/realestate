-- 184 — buyer_budget: the dashboard's optional budget profile (savings, income, debts).
--
-- What it powers: "You can likely buy up to $X" on the dashboard, and "Fits your budget" /
-- "Over your budget" on every saved-home card (lib/dashboard/budget.ts, which runs the
-- same maths as /data/how-much-house-can-i-afford: maxPrice.ts).
--
-- WHY ITS OWN TABLE, NOT dashboard_prefs.config. Household income is the most private thing
-- the product holds. The dashboard config is mirrored to localStorage (it outlives sign-out
-- on a shared browser), is read by the email brief and the area-alert reconcile, and is
-- written whole by every lens tweak. None of that should ever carry an income figure. Here it
-- is one owner-only row, read and written only through /api/dashboard/budget, and gone with
-- the account (ON DELETE CASCADE).
--
-- Bounds are enforced here as well as in cleanBudget (budget.ts), so a bad client can never
-- store a figure the maths would mis-handle.
--
-- Run: npx tsx scripts/admin/applyMigrationFiles.ts 184_buyer_budget.sql
-- Reversible: DROP TABLE public.buyer_budget.

CREATE TABLE IF NOT EXISTS public.buyer_budget (
  user_id        uuid        PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  savings        integer     NOT NULL CHECK (savings BETWEEN 0 AND 50000000),
  income         integer              CHECK (income BETWEEN 1 AND 50000000),
  monthly_debts  integer     NOT NULL DEFAULT 0 CHECK (monthly_debts BETWEEN 0 AND 1000000),
  first_time     boolean     NOT NULL DEFAULT false,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.buyer_budget ENABLE ROW LEVEL SECURITY;

CREATE POLICY "buyer_budget_select_own" ON public.buyer_budget
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "buyer_budget_insert_own" ON public.buyer_budget
  FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "buyer_budget_update_own" ON public.buyer_budget
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "buyer_budget_delete_own" ON public.buyer_budget
  FOR DELETE USING (auth.uid() = user_id);

REVOKE ALL ON public.buyer_budget FROM anon;
-- Since 2026-10-30 new public tables get no API-role grants by default. The dashboard
-- reads and writes with the user session (authenticated, RLS-scoped); service_role is for
-- admin scripts and account deletion.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.buyer_budget TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.buyer_budget TO service_role;

COMMENT ON TABLE public.buyer_budget IS
  'Optional dashboard budget profile (migration 184): savings, household income (nullable), monthly debts, first-time buyer. Owner-only RLS; never copied into dashboard_prefs or localStorage.';
