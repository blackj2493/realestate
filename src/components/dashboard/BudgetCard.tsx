"use client";

/**
 * BudgetCard — "what can I afford?", once, then a one-line answer on every visit.
 *
 * Signup already asks the goal, the area and the home type (AcceptTermsForm). Budget is the
 * one question it leaves out on purpose (a fourth required field costs accounts), so it is
 * asked here instead, optionally:
 *
 *   first visit, no budget   the form, open (the design's "3 · Your budget" step)
 *   later visit, no budget   one line: "See what you can afford" · Set budget · ×
 *   budget saved             the answer: "Up to $897K", monthly cost, what sets the limit · Edit
 *
 * Never shown signed out, to a seller or a renter (signup goal), when the API is unavailable,
 * or once the prompt is dismissed (until they open it from Edit again, which needs a budget).
 * The answer updates live as they type, so the form is its own explanation.
 *
 * Maths: lib/dashboard/budget.ts (maxPrice.ts, the public calculator). Every figure is an
 * estimate; the card says so and names the stress-test rate a lender would use.
 */

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Wallet, X } from "lucide-react";
import { ModuleHead } from "@/components/daylight/primitives";
import { track } from "@/lib/analytics/posthog";
import { qualifyingRatePct } from "@/lib/finance/affordability";
import { formatRegionLabel } from "@/lib/regions/formatRegionLabel";
import {
  budgetMoney,
  budgetSummary,
  cleanBudget,
  isTorontoArea,
  parseMoney,
  type Budget,
  type BudgetSummary,
} from "@/lib/dashboard/budget";
import { clearBudget, saveBudget, useBudget } from "@/lib/dashboard/useBudget";

const money = (n: number) => `$${Math.round(n).toLocaleString("en-CA")}`;

type Fields = { savings: string; income: string; debts: string; firstTime: boolean };

const fieldsOf = (b: Budget | null): Fields => ({
  savings: b ? b.savings.toLocaleString("en-CA") : "",
  income: b?.income ? b.income.toLocaleString("en-CA") : "",
  debts: b?.monthlyDebts ? b.monthlyDebts.toLocaleString("en-CA") : "",
  firstTime: b?.firstTime ?? false,
});

function resultOf(s: BudgetSummary): "income" | "cash" | "savings_only" | "ceiling" | "no_cash" | "no_income" {
  if (s.kind !== "price") return s.kind;
  if (s.atCeiling) return "ceiling";
  if (!s.incomeChecked) return "savings_only";
  return s.limit;
}

export default function BudgetCard({
  regions,
  firstVisit,
  dismissed,
  onDismiss,
}: {
  regions: string[];
  firstVisit: boolean;
  dismissed: boolean;
  onDismiss: () => void;
}) {
  const { status, budget, goal, ratePct } = useBudget();
  const [editing, setEditing] = useState(false);
  // "Not now" on the first-visit form folds it to the one-line prompt for this visit. Only
  // the prompt's × hides it for good.
  const [collapsed, setCollapsed] = useState(false);
  const promptTracked = useRef(false);

  const area = regions[0] ?? null;
  const toronto = isTorontoArea(area);
  const askable = goal !== "selling" && goal !== "renting";
  const showPrompt = status === "ready" && !budget && askable && !dismissed;

  useEffect(() => {
    if (showPrompt && !promptTracked.current) {
      promptTracked.current = true;
      track("dashboard_budget_prompt_viewed", { firstVisit });
    }
  }, [showPrompt, firstVisit]);

  if (status !== "ready" || ratePct == null) return null;
  // A saved budget always shows, whatever the goal: they asked for it.
  if (!budget && !showPrompt && !editing) return null;

  const open = editing || (!budget && firstVisit && !collapsed);

  return (
    <section className="space-y-3" aria-label="Your budget">
      <ModuleHead title="Your budget" icon={<Wallet className="h-4 w-4" />} />
      {open ? (
        <BudgetForm
          initial={budget}
          ratePct={ratePct}
          toronto={toronto}
          area={area}
          onDone={() => {
            setEditing(false);
            setCollapsed(true);
          }}
        />
      ) : budget ? (
        <BudgetAnswer
          budget={budget}
          ratePct={ratePct}
          toronto={toronto}
          area={area}
          onEdit={() => {
            track("dashboard_budget_opened", { from: "edit" });
            setEditing(true);
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border border-border bg-card p-3">
          <p className="min-w-0 flex-1 text-sm text-foreground">
            See the price you can likely afford, and which saved homes fit it.
          </p>
          <button
            type="button"
            onClick={() => {
              track("dashboard_budget_opened", { from: "prompt" });
              setEditing(true);
            }}
            className="min-h-[36px] bg-cyan-700 px-3 text-xs font-bold uppercase tracking-wider text-white hover:bg-cyan-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
          >
            Set budget
          </button>
          <button
            type="button"
            aria-label="Hide the budget prompt"
            onClick={() => {
              track("dashboard_budget_dismissed", {});
              onDismiss();
            }}
            className="flex h-9 w-9 items-center justify-center text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </section>
  );
}

/** The headline and its two supporting lines, for a saved budget or a live preview. */
function Answer({ s, ratePct, area, toronto }: { s: BudgetSummary; ratePct: number; area: string | null; toronto: boolean }) {
  const stress = qualifyingRatePct(ratePct);
  const where = area ? ` in ${formatRegionLabel(area)}` : "";
  if (s.kind === "no_cash") {
    return (
      <p className="text-sm text-foreground">
        Your savings do not yet cover the minimum down payment and closing costs on a home{where}.
      </p>
    );
  }
  if (s.kind === "no_income") {
    return (
      <p className="text-sm text-foreground">
        With these monthly debts, a lender would likely not approve a mortgage at today&apos;s {stress.toFixed(2)}% stress-test rate.
      </p>
    );
  }
  const figure = s.atCeiling ? `over ${budgetMoney(s.maxPrice)}` : budgetMoney(s.maxPrice);
  return (
    <div>
      <p className="text-xs text-muted-foreground">
        {s.incomeChecked ? `You can likely buy${where} up to` : `Your savings cover a home${where} up to`}
      </p>
      <p className="terminal-font text-3xl font-bold tabular-nums text-foreground">{figure}</p>
      {!s.atCeiling && (
        <p className="mt-1 text-xs text-muted-foreground">
          About {money(s.monthly)}/month with {s.downPct}% down at today&apos;s 5-year rate of {ratePct.toFixed(2)}%
          {s.insured ? ", mortgage insurance included" : ""}.{" "}
          {s.incomeChecked
            ? s.limit === "income"
              ? "Your income sets the limit."
              : "Your savings set the limit."
            : "Add your income to check what a lender would approve."}
        </p>
      )}
      <p className="mt-1 text-[11px] text-muted-foreground">
        An estimate, not a mortgage approval. Lenders test at {stress.toFixed(2)}%.
        {toronto ? " Includes Toronto's land transfer tax." : ""}
      </p>
    </div>
  );
}

function BudgetAnswer({
  budget,
  ratePct,
  toronto,
  area,
  onEdit,
}: {
  budget: Budget;
  ratePct: number;
  toronto: boolean;
  area: string | null;
  onEdit: () => void;
}) {
  const s = useMemo(() => budgetSummary(budget, { ratePct, toronto }), [budget, ratePct, toronto]);
  return (
    <div className="flex items-start gap-3 border border-border bg-card p-3">
      <div className="min-w-0 flex-1">
        <Answer s={s} ratePct={ratePct} area={area} toronto={toronto} />
      </div>
      <button
        type="button"
        onClick={onEdit}
        className="min-h-[36px] shrink-0 border border-border px-3 text-xs font-bold uppercase tracking-wider text-foreground hover:border-cyan-600"
      >
        Edit
      </button>
    </div>
  );
}

function MoneyInput({
  label,
  hint,
  value,
  onChange,
  invalid,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
  invalid: boolean;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex flex-col gap-1 text-xs font-medium text-foreground">
      <span>
        {label}
        {hint && <span className="font-normal text-muted-foreground"> {hint}</span>}
      </span>
      <span
        className={`flex min-h-[44px] items-center border bg-background px-3 focus-within:ring-2 focus-within:ring-cyan-600/40 ${
          invalid ? "border-rose-500" : "border-border"
        }`}
      >
        <span className="text-muted-foreground">$</span>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          aria-invalid={invalid}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => {
            const n = parseMoney(value);
            if (n != null) onChange(n.toLocaleString("en-CA"));
          }}
          className="terminal-font w-full bg-transparent px-2 text-[15px] tabular-nums text-foreground outline-none"
        />
      </span>
    </label>
  );
}

function BudgetForm({
  initial,
  ratePct,
  toronto,
  area,
  onDone,
}: {
  initial: Budget | null;
  ratePct: number;
  toronto: boolean;
  area: string | null;
  onDone: () => void;
}) {
  const [f, setF] = useState<Fields>(() => fieldsOf(initial));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // A field is invalid only when it has text that is not money; blank is fine (savings is
  // checked on save). The preview runs on whatever is valid right now.
  const bad = (v: string) => v.trim() !== "" && parseMoney(v) == null;
  const draft = cleanBudget({ savings: f.savings, income: f.income, monthlyDebts: f.debts, firstTime: f.firstTime });
  const preview = useMemo(
    () => (draft ? budgetSummary(draft, { ratePct, toronto }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft?.savings, draft?.income, draft?.monthlyDebts, draft?.firstTime, ratePct, toronto]
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) {
      setError(
        f.savings.trim() === ""
          ? "Enter your savings for the down payment and closing costs."
          : "Check the amounts. Use numbers like 120,000 or 120k."
      );
      return;
    }
    setError("");
    setSaving(true);
    const err = await saveBudget(draft);
    setSaving(false);
    if (err) return setError(err);
    track("dashboard_budget_saved", {
      hasIncome: draft.income != null,
      hasDebts: draft.monthlyDebts > 0,
      firstTime: draft.firstTime,
      result: preview ? resultOf(preview) : "no_cash",
    });
    onDone();
  };

  const clear = async () => {
    setSaving(true);
    const err = await clearBudget();
    setSaving(false);
    if (err) return setError(err);
    track("dashboard_budget_cleared", {});
    onDone();
  };

  return (
    <form onSubmit={submit} className="border border-border bg-card p-3" noValidate>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MoneyInput
          label="Savings"
          hint="for the down payment and closing"
          value={f.savings}
          onChange={(savings) => setF((p) => ({ ...p, savings }))}
          invalid={bad(f.savings)}
        />
        <MoneyInput
          label="Household income"
          hint="before tax, optional"
          value={f.income}
          onChange={(income) => setF((p) => ({ ...p, income }))}
          invalid={bad(f.income)}
        />
        <MoneyInput
          label="Monthly debt payments"
          hint="optional"
          value={f.debts}
          onChange={(debts) => setF((p) => ({ ...p, debts }))}
          invalid={bad(f.debts)}
        />
      </div>

      <label className="mt-3 flex min-h-[36px] items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          checked={f.firstTime}
          onChange={(e) => setF((p) => ({ ...p, firstTime: e.target.checked }))}
          className="h-4 w-4 accent-cyan-700"
        />
        First-time buyer
      </label>

      <p className="mt-1 text-[11px] text-muted-foreground">
        Income is optional and private to your account. We use it only for these figures.
      </p>

      <div className="mt-3 border-t border-border pt-3" aria-live="polite">
        {preview ? (
          <Answer s={preview} ratePct={ratePct} area={area} toronto={toronto} />
        ) : (
          <p className="text-xs text-muted-foreground">Enter your savings to see your price.</p>
        )}
      </div>

      {error && <p className="mt-2 text-xs text-rose-700 dark:text-rose-400">{error}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={saving}
          className="min-h-[40px] bg-cyan-700 px-4 text-xs font-bold uppercase tracking-wider text-white hover:bg-cyan-800 disabled:opacity-50 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
        >
          {saving ? "Saving" : "Save budget"}
        </button>
        {initial ? (
          <>
            <button
              type="button"
              onClick={onDone}
              disabled={saving}
              className="min-h-[40px] px-3 text-xs font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={clear}
              disabled={saving}
              className="ml-auto min-h-[40px] px-3 text-xs text-rose-700 hover:underline dark:text-rose-400"
            >
              Clear budget
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onDone}
            disabled={saving}
            className="min-h-[40px] px-3 text-xs font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground"
          >
            Not now
          </button>
        )}
      </div>
    </form>
  );
}
