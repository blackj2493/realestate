/**
 * Pure evaluation logic for the data-health canary (scripts/worker/dataHealthCheck.ts).
 *
 * Separated from the script so the rules can be unit-tested by REPLAYING each historical
 * silent failure. A monitor nobody has watched fail is not evidence of anything — the tests
 * in healthChecks.test.ts feed the exact shapes the July 2026 bugs produced and assert each
 * one is caught.
 *
 * No IO here: the script fetches, this decides.
 */
import type { MarketRow } from "@/lib/data/marketBoard";
import type { CondoAreaRow } from "@/lib/data/condoFeeBoard";
import { TREND_MAX_ANNUAL_PCT } from "@/lib/condo/feeStability";

export type Severity = "error" | "warn" | "info";

export interface Problem {
  severity: Severity;
  check: string;
  detail: string;
}

/**
 * Cells that are legitimately unavailable, keyed `Market:metric`, with WHY.
 *
 * Everything here is a structural feed limitation, not a bug — but each is a real gap a
 * reader sees as "—", so it stays visible and reviewed rather than forgotten. Remove an
 * entry the moment its cause is fixed; resolved gaps are reported so this list can't rot.
 */
export const KNOWN_GAPS: Record<string, string> = {
  // Empty by design. Both original entries (Ottawa sell-through and Ottawa rental yield)
  // were closed by the region_aliases mapping in migration 088 — the canary reported them
  // as "gap-resolved", which is exactly the signal this list exists to produce.
  //
  // Add an entry here ONLY for a gap that is a genuine structural feed limitation, always
  // with the reason and the fix, e.g.:
  //   'Region:metric': 'why the feed cannot supply this, and what would fix it',
};

/** Plausible bounds for each headline metric. Outside ⇒ something is structurally wrong. */
export const RANGES: Record<string, { min: number; max: number; label: string }> = {
  medianPrice: { min: 200_000, max: 5_000_000, label: "median sold price" },
  avgPrice: { min: 200_000, max: 8_000_000, label: "average sold price" },
  activeCount: { min: 20, max: 100_000, label: "active listings" },
  monthsOfSupply: { min: 0.3, max: 30, label: "months of supply" },
  soldToListPct: { min: 80, max: 130, label: "sold-to-list %" },
  trueDom: { min: 1, max: 400, label: "true days on market" },
  soldMedianDom: { min: 1, max: 200, label: "median days to sell" },
  cutSharePct: { min: 0, max: 70, label: "% cutting price" },
  // Upper bound is deliberately < 100: an exact 100% sell-through is the signature of the
  // Ottawa "0 failed listings" bug, not a real market.
  sellThroughPct: { min: 5, max: 99.5, label: "sell-through %" },
};

/** Metrics every market must have. Null here without a KNOWN_GAPS entry is an error. */
export const REQUIRED: (keyof MarketRow)[] = [
  "medianPrice",
  "avgPrice",
  "activeCount",
  "monthsOfSupply",
  "soldToListPct",
  "trueDom",
  "soldMedianDom",
  "cutShare",
  "temperature",
  "sellThroughPct",
];

export interface MarketCheckInput {
  rows: MarketRow[];
  expectedMarkets: string[];
  dataAsOf: string | null;
  staleHours: number;
  /** Injectable for deterministic tests. */
  now?: number;
  knownGaps?: Record<string, string>;
}

const hoursSince = (iso: string | null, now: number): number | null => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : (now - t) / 3_600_000;
};

/** Coverage, freshness, completeness (vs KNOWN_GAPS) and plausibility of market metrics. */
export function checkMarketRows(input: MarketCheckInput): Problem[] {
  const { rows, expectedMarkets, dataAsOf, staleHours } = input;
  const now = input.now ?? Date.now();
  const gaps = input.knownGaps ?? KNOWN_GAPS;
  const out: Problem[] = [];
  const add = (severity: Severity, check: string, detail: string) =>
    out.push({ severity, check, detail });

  const byRegion = new Map(rows.map((r) => [r.region, r]));

  // Coverage — a market vanishing entirely is the loudest possible signal.
  const missing = expectedMarkets.filter((m) => !byRegion.has(m));
  if (missing.length) {
    add("error", "coverage", `region_metrics is missing ${missing.length} market(s): ${missing.join(", ")}`);
  }

  // Freshness — a frozen precompute serves plausible-but-stale numbers indefinitely.
  const age = hoursSince(dataAsOf, now);
  if (age == null) {
    add("error", "freshness", "region_metrics has no computed_at timestamp");
  } else if (age > staleHours) {
    add(
      "error",
      "freshness",
      `region_metrics is ${age.toFixed(1)}h old (limit ${staleHours}h) — the nightly refresh is not landing`
    );
  }

  const seenGaps = new Set<string>();
  for (const region of expectedMarkets) {
    const row = byRegion.get(region);
    if (!row) continue;

    for (const metric of REQUIRED) {
      const key = `${region}:${metric}`;
      if (row[metric] == null) {
        if (gaps[key]) seenGaps.add(key);
        else add("error", "completeness", `${region}: ${String(metric)} is null (not a known gap)`);
      } else if (gaps[key]) {
        seenGaps.add(key);
        add("info", "gap-resolved", `${region}: ${String(metric)} now has data — remove it from KNOWN_GAPS`);
      }
    }

    // rentalRows is an array, so it needs its own emptiness test.
    const rentalKey = `${region}:rentalRows`;
    if (row.rentalRows.length === 0) {
      if (gaps[rentalKey]) seenGaps.add(rentalKey);
      else add("error", "completeness", `${region}: no rental yield rows (not a known gap)`);
    } else if (gaps[rentalKey]) {
      seenGaps.add(rentalKey);
      add("info", "gap-resolved", `${region}: rental yield now has data — remove it from KNOWN_GAPS`);
    }

    const values: Record<string, number | null> = {
      medianPrice: row.medianPrice,
      avgPrice: row.avgPrice,
      activeCount: row.activeCount,
      monthsOfSupply: row.monthsOfSupply,
      soldToListPct: row.soldToListPct,
      trueDom: row.trueDom,
      soldMedianDom: row.soldMedianDom,
      cutSharePct: row.cutShare == null ? null : row.cutShare * 100,
      sellThroughPct: row.sellThroughPct,
    };
    for (const [metric, v] of Object.entries(values)) {
      const r = RANGES[metric];
      if (!r || v == null) continue;
      if (v < r.min || v > r.max) {
        add("error", "range", `${region}: ${r.label} = ${v} is outside the plausible range ${r.min}–${r.max}`);
      }
    }

    if (row.medianPrice != null && row.avgPrice != null && row.medianPrice > row.avgPrice * 1.2) {
      add("warn", "sanity", `${region}: median (${row.medianPrice}) far exceeds average (${row.avgPrice})`);
    }
  }

  // A gap whose market disappeared would otherwise hide here forever.
  for (const key of Object.keys(gaps)) {
    if (!seenGaps.has(key)) {
      add(
        "warn",
        "stale-allowlist",
        `KNOWN_GAPS entry "${key}" was never evaluated — the market or metric may have been renamed`
      );
    }
  }
  return out;
}

export interface CondoCheckInput {
  rows: CondoAreaRow[];
  dataAsOf: string | null;
  staleDays: number;
  /** Cohorts found beyond the estimator clamp (stale-row signature). */
  clampViolations: { cohort_type: string; cohort_key: string; pct: number }[];
  now?: number;
}

/** Condo cohort coverage, freshness and clamp violations. */
export function checkCondoRows(input: CondoCheckInput): Problem[] {
  const { rows, dataAsOf, staleDays, clampViolations } = input;
  const now = input.now ?? Date.now();
  const out: Problem[] = [];
  const add = (severity: Severity, check: string, detail: string) =>
    out.push({ severity, check, detail });

  if (rows.length === 0) {
    add("error", "condo-coverage", "no area_trend cohorts — the condo-fee tracker renders empty");
    return out;
  }
  const age = hoursSince(dataAsOf, now);
  if (age != null && age > staleDays * 24) {
    add("error", "condo-freshness", `condo_fee_stats is ${(age / 24).toFixed(1)}d old (limit ${staleDays}d)`);
  }
  if (clampViolations.length) {
    const sample = clampViolations
      .slice(0, 5)
      .map((v) => `${v.cohort_type}/${v.cohort_key}=${v.pct}%`)
      .join(", ");
    add(
      "error",
      "condo-clamp",
      `${clampViolations.length}+ condo cohort(s) exceed ±${TREND_MAX_ANNUAL_PCT}%/yr (stale rows are accumulating): ${sample}`
    );
  }
  return out;
}

/* ── Drift detection ─────────────────────────────────────────────────────────────────
   The checks above catch metrics that go null, stale, out-of-range or unapplied. They
   cannot catch the remaining class: WRONG BUT PLAUSIBLE — a subtly bad formula, a join
   that silently widens, a filter that stops filtering. Those sit inside every range and
   look normal in isolation.

   What exposes them is MOVEMENT. region_metrics is recomputed nightly from trailing
   windows, so a healthy market barely moves overnight; a large single-night jump is a
   code/data event, not a market event. */

export interface SnapshotEntry {
  region: string;
  metric: string;
  value: number | null;
}

/** Pseudo-metric recording which month the price figures describe (YYYYMM as a number). */
export const LATEST_MONTH_KEY = "latestMonthKey";

interface DriftRule {
  metric: string;
  label: string;
  /** Compare absolute difference instead of % change (for metrics that live near 100). */
  absolute?: boolean;
  warn: number;
  error: number;
  /**
   * Metric describes the LATEST month, which is legitimately volatile in its first days
   * (few sales). Compared only when the month has not rolled over.
   */
  monthSensitive?: boolean;
}

/**
 * Thresholds are deliberately generous: this is a tripwire for structural breakage, not a
 * market-movement alert. Anything firing here should be investigated as a bug first.
 */
export const DRIFT_RULES: DriftRule[] = [
  { metric: "medianPrice", label: "median sold price", warn: 10, error: 25, monthSensitive: true },
  { metric: "avgPrice", label: "average sold price", warn: 12, error: 30, monthSensitive: true },
  { metric: "activeCount", label: "active listings", warn: 12, error: 30 },
  { metric: "monthsOfSupply", label: "months of supply", warn: 25, error: 50 },
  { metric: "soldToListPct", label: "sold-to-list %", absolute: true, warn: 2, error: 5 },
  { metric: "trueDom", label: "true days on market", warn: 20, error: 45 },
  { metric: "soldMedianDom", label: "median days to sell", warn: 25, error: 50 },
  { metric: "cutSharePct", label: "% cutting price", absolute: true, warn: 6, error: 15 },
  { metric: "sellThroughPct", label: "sell-through %", absolute: true, warn: 8, error: 20 },
];

/** Flatten board rows into snapshot entries (including the month key). */
export function snapshotFromRows(rows: MarketRow[]): SnapshotEntry[] {
  const out: SnapshotEntry[] = [];
  for (const r of rows) {
    const push = (metric: string, value: number | null) => out.push({ region: r.region, metric, value });
    push("medianPrice", r.medianPrice);
    push("avgPrice", r.avgPrice);
    push("activeCount", r.activeCount);
    push("monthsOfSupply", r.monthsOfSupply);
    push("soldToListPct", r.soldToListPct);
    push("trueDom", r.trueDom);
    push("soldMedianDom", r.soldMedianDom);
    push("cutSharePct", r.cutShare == null ? null : Math.round(r.cutShare * 1000) / 10);
    push("sellThroughPct", r.sellThroughPct);
    // "2026-06" → 202606, so a month rollover is detectable without a text column.
    const last = r.priceSeries.length ? r.priceSeries[r.priceSeries.length - 1].month : null;
    push(LATEST_MONTH_KEY, last ? Number(last.replace("-", "")) : null);
  }
  return out;
}

const keyOf = (e: { region: string; metric: string }) => `${e.region}:${e.metric}`;

/**
 * Share of a rule's per-region threshold at which a move COUNTS TOWARDS a cohort.
 *
 * Deliberately below the per-region bar. One market moving 12% is noise; twelve markets
 * moving 12% the same way on the same night is not, and agreement is itself the evidence.
 */
const COHORT_SENSITIVITY = 0.6;

/** Share of reporting regions that must agree before a move is called systemic. */
const COHORT_SHARE = 0.6;

/** Fewest regions that can form a cohort — below this "most of them" means nothing. */
const COHORT_MIN_REGIONS = 4;

/** Median of a non-empty numeric array. */
function medianOf(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Compare last night's snapshot with tonight's. Returns one problem per metric that moved
 * more than its threshold. A metric that appears or disappears is already covered by the
 * completeness check, so it is skipped here rather than double-reported.
 */
export function checkDrift(prev: SnapshotEntry[], curr: SnapshotEntry[]): Problem[] {
  const out: Problem[] = [];
  if (prev.length === 0) return out; // first run — nothing to compare against

  const pv = new Map(prev.map((e) => [keyOf(e), e.value]));
  const cv = new Map(curr.map((e) => [keyOf(e), e.value]));
  const regions = Array.from(new Set(curr.map((e) => e.region)));

  // Metrics whose move tonight is SYSTEMIC — reported once, below, instead of once per
  // region. Collected before the per-region loop so that loop can skip them.
  const systemic = new Set<string>();

  // ── Systemic arm: did the whole board move together? ──────────────────────
  //
  // The per-region thresholds cannot see this, and on 2026-09-18 that produced exactly the
  // wrong alert. Every one of 15 markets' true days on market FELL, by 14.4% on average —
  // but the rule warns at 20%, so only the single largest mover (Ajax, 20.8%) crossed it.
  // The email named one city. The event was the entire board, which is a different
  // diagnosis with a different cause: a board-wide move is the pipeline or the input
  // population, not one region's data.
  //
  // Same shape as the proxy-threshold trap this codebase has hit before — a number
  // standing in for a question nobody asked. "Is this region anomalous?" and "did
  // everything move at once?" are separate questions, so they get separate arms.
  for (const rule of DRIFT_RULES) {
    const moves: number[] = [];
    let up = 0;
    let down = 0;
    let reporting = 0;

    for (const region of regions) {
      if (
        rule.monthSensitive &&
        pv.get(`${region}:${LATEST_MONTH_KEY}`) !== cv.get(`${region}:${LATEST_MONTH_KEY}`)
      ) {
        continue;
      }
      const before = pv.get(`${region}:${rule.metric}`);
      const after = cv.get(`${region}:${rule.metric}`);
      if (before == null || after == null || before === 0) continue;
      reporting++;

      const signed = rule.absolute ? after - before : ((after - before) / before) * 100;
      if (Math.abs(signed) < rule.warn * COHORT_SENSITIVITY) continue;
      // Direction matters: noise scatters, a real systemic shift agrees.
      if (signed > 0) up++;
      else down++;
      moves.push(Math.abs(signed));
    }

    if (reporting < COHORT_MIN_REGIONS) continue;
    const agreeing = Math.max(up, down);
    if (agreeing < Math.ceil(reporting * COHORT_SHARE)) continue;

    systemic.add(rule.metric);
    const median = medianOf(moves);
    const unit = rule.absolute ? "pts" : "%";
    const direction = up >= down ? "rose" : "fell";
    out.push({
      // One region drifting is a warning. The whole board moving together is a stronger
      // claim about the pipeline, so it escalates on the rule's own error threshold.
      severity: median >= rule.error ? "error" : "warn",
      check: "drift-cohort",
      detail:
        `${agreeing} of ${reporting} markets: ${rule.label} ${direction} together overnight ` +
        `(median ${median.toFixed(1)}${unit}) — a board-wide move is the pipeline or the input ` +
        `population, not one region; check the recompute and the sold cohort before the market`,
    });
  }

  for (const region of regions) {
    const monthChanged =
      pv.get(`${region}:${LATEST_MONTH_KEY}`) !== cv.get(`${region}:${LATEST_MONTH_KEY}`);

    for (const rule of DRIFT_RULES) {
      if (rule.monthSensitive && monthChanged) continue; // legitimately volatile — see DRIFT_RULES
      // Already reported once, for the whole board. Naming the loudest region again would
      // split one event across two alerts and point the reader at the wrong scope.
      if (systemic.has(rule.metric)) continue;
      const before = pv.get(`${region}:${rule.metric}`);
      const after = cv.get(`${region}:${rule.metric}`);
      if (before == null || after == null) continue; // null transitions → completeness check
      if (before === 0) continue; // no meaningful relative change from zero

      const delta = rule.absolute
        ? Math.abs(after - before)
        : Math.abs((after - before) / before) * 100;
      if (delta < rule.warn) continue;

      const unit = rule.absolute ? "pts" : "%";
      const detail =
        `${region}: ${rule.label} moved ${delta.toFixed(1)}${unit} overnight ` +
        `(${before} → ${after}) — nightly recomputes should barely move; investigate as a bug first`;
      out.push({ severity: delta >= rule.error ? "error" : "warn", check: "drift", detail });
    }
  }
  return out;
}

/**
 * The price-events capture going dark — the "zero rows EVER" failure mode (2026-07-22):
 * the nightly capture step existed only in the abandoned Railway orchestrator, so
 * price_events sat empty for a week with nothing watching. price_events itself only grows
 * when a price actually changes, so the liveness signal is listing_price_state: the capture
 * job seeds/updates state rows every run (~5.5k listings/day churn guarantees movement),
 * making its newest updated_at a reliable heartbeat for the whole pipeline.
 */
export function checkPriceLedger(input: {
  /** max(listing_price_state.updated_at), or null when the table is empty. */
  stateNewest: string | null;
  staleHours: number;
  now?: number;
}): Problem[] {
  const now = input.now ?? Date.now();
  if (!input.stateNewest) {
    return [
      {
        severity: "error",
        check: "price-ledger",
        detail:
          "listing_price_state is empty — capture-price-events has never run (price_events is not accruing)",
      },
    ];
  }
  const age = hoursSince(input.stateNewest, now);
  if (age == null) {
    return [
      { severity: "error", check: "price-ledger", detail: "listing_price_state.updated_at is unreadable" },
    ];
  }
  if (age > input.staleHours) {
    return [
      {
        severity: "error",
        check: "price-ledger",
        detail: `listing_price_state is ${age.toFixed(1)}h old (limit ${input.staleHours}h) — the nightly price-events capture is not landing`,
      },
    ];
  }
  return [];
}

/**
 * The PureProperty Estimate (property_estimates) silently drifting stale against a moving list
 * price. The AVM deliberately does NOT use list price as a feature, so a price change should
 * not move the stored estimate — but the surfaces that read this precompute (Compare, the
 * Command-Center "Estimated Sale Price" batch) render it AGAINST the current list price, so a
 * stale row shows a wrong gap once the doc/Typesense side carries the new price. The refresh
 * that keeps it current is `continue-on-error` with a 30-min timeout (daily-sync.yml) and the
 * table has no is_stale/model_version/price-snapshot column, so both failure modes below are
 * otherwise invisible — this was previously the one precompute the canary did not watch.
 *
 *  1. HEARTBEAT — the nightly delta re-estimates every re-synced listing (~5.5k/day churn), so
 *     max(computed_at) must advance nightly. A stale newest timestamp ⇒ the refresh stopped
 *     landing entirely (the whole step timed out or was dropped).
 *
 *  2. BACKLOG — the nastier partial case: the step bumps a few rows then times out, so the
 *     heartbeat still looks fresh while thousands keep a days-old estimate. Every active row is
 *     re-based by the twice-weekly full recompute (≤ ~4-day cycle), so ANY active estimate older
 *     than `staleMaxHours` (set above that cycle) has definitively missed both the recompute and
 *     any interim re-estimate — a growing count of them is a chronic/partial under-run.
 */
export function checkEstimateFreshness(input: {
  /** max(property_estimates.computed_at), or null when the table is empty. */
  estimateNewest: string | null;
  /** Active estimate rows whose computed_at is older than `staleMaxHours`. */
  staleCount: number;
  /** Total active estimate rows (for the share in the message). */
  totalCount: number;
  /** Heartbeat: max(computed_at) must advance within this window (nightly delta). */
  staleHours: number;
  /** A row older than this is stale — set ABOVE the twice-weekly full-recompute cycle. */
  staleMaxHours: number;
  /** Tolerate this many straggling stale rows before erroring (a few always straddle a run). */
  staleTolerance: number;
  now?: number;
}): Problem[] {
  const now = input.now ?? Date.now();

  if (!input.estimateNewest) {
    return [
      {
        severity: "error",
        check: "estimate-freshness",
        detail:
          "property_estimates is empty — refresh-property-estimates has never run (Compare & the Command-Center batch have no estimate to show)",
      },
    ];
  }

  const out: Problem[] = [];

  const age = hoursSince(input.estimateNewest, now);
  if (age == null) {
    out.push({ severity: "error", check: "estimate-freshness", detail: "property_estimates.computed_at is unreadable" });
    return out;
  }
  if (age > input.staleHours) {
    out.push({
      severity: "error",
      check: "estimate-freshness",
      detail: `property_estimates is ${age.toFixed(1)}h old (limit ${input.staleHours}h) — the nightly estimate refresh is not landing`,
    });
  }

  if (input.staleCount > input.staleTolerance) {
    const pct = input.totalCount > 0 ? ((input.staleCount / input.totalCount) * 100).toFixed(1) : "?";
    out.push({
      severity: "error",
      check: "estimate-staleness",
      detail:
        `${input.staleCount} of ${input.totalCount} active estimates (${pct}%) are older than ${input.staleMaxHours}h ` +
        `(tolerance ${input.staleTolerance}) — the estimate refresh/recompute is under-running, so those listings show a stale ` +
        `"Estimated Sale Price" on Compare & the Command-Center batch even after a price change`,
    });
  }

  return out;
}

/**
 * Transactional email failures (email_send_failures, migration 098). Exists because the
 * welcome email silently failed for weeks when Vercel's Resend key was wrong — recording a
 * row per miss and alerting here (from GitHub Actions, a channel that works even when the
 * Vercel Resend credential is dead) is what turns that silence into a same-day signal.
 *
 * A `missing_key` is the loudest tell — the web runtime has no key at all.
 *
 * Rows for our own test accounts are ignored: `.test` cannot receive mail, so sendEmail.ts
 * blocks and records every one, and an end-to-end test run on 2026-12-23 raised this alarm
 * with a healthy key. Only that exact domain is exempt; any other undeliverable address
 * still means a recipient query needs fixing.
 */
const QA_EMAIL_DOMAIN = "pureproperty-qa.test";

export function checkEmailFailures(
  recorded: { kind: string; reason: string; recipientDomain?: string | null }[]
): Problem[] {
  const failures = recorded.filter((f) => f.recipientDomain?.toLowerCase() !== QA_EMAIL_DOMAIN);
  if (failures.length === 0) return [];
  const byKind = new Map<string, number>();
  let missingKey = 0;
  for (const f of failures) {
    if (f.reason === "missing_key") missingKey++;
    byKind.set(f.kind, (byKind.get(f.kind) ?? 0) + 1);
  }
  const breakdown = [...byKind.entries()].map(([k, n]) => `${k}×${n}`).join(", ");
  const detail =
    `${failures.length} transactional email send(s) failed recently (${breakdown})` +
    (missingKey > 0
      ? ` — ${missingKey} were 'missing_key' (RESEND_API_KEY absent from the web runtime — check Vercel env + redeploy)`
      : " — check the Resend key value/status");
  return [{ severity: "error", check: "email-delivery", detail }];
}

/**
 * The nightly email run going quiet — the other half of the email failure surface.
 *
 * checkEmailFailures above catches a send that FAILED. It cannot catch a send that was
 * never attempted, and that is the more common shape: a selector stops matching, a consent
 * gate is drawn too wide, or the workflow simply does not run. The workers print their
 * counts and notifyRun.ts quotes them into the operator email, but nothing asserts on them,
 * so a silently-zero night reads exactly like a quiet one.
 *
 * The trap is the one checkMediaReconcile documents: "0 sent" is AMBIGUOUS. It is the
 * correct answer on a night when no watched listing moved, and the signature of total
 * failure on a night when many did. So neither number decides alone — the rule joins them,
 * using the counters the senders now record in metric_snapshots under the `_ops` region:
 *
 *   no counter within staleDays            → warn: the run itself may have stopped
 *   due > 0, nothing sent/suppressed/deferred → error: every send threw, or the loop never ran
 *   failed > 0                              → warn: the provider REJECTED that many
 *   accounted < due                         → warn: genuinely unaccounted for
 *
 * `due > 0, sent = 0, suppressed = due` is explicitly HEALTHY — everyone with news had
 * asked not to hear it. That is the consent gate working, not an outage.
 *
 * ALL FIVE COUNTERS, OR THE ARITHMETIC LIES. alerts.ts has always recorded five outcomes;
 * this check accepted three and treated `due − sent − suppressed` as loss. When weekly
 * cadence shipped (migration 144) `deferred` went from 0 to ~89 a night, and the canary
 * reported 89 users "fell through (no profile email on file, or Resend threw)" three
 * nights running while the true gap was zero — those readers were holding tonight's news
 * for their weekly send, exactly as designed. A canary that cries wolf nightly is one
 * nobody reads, which is how the real failure gets missed.
 *
 * `failed` is the counter that actually matters, and it now gets its own line rather than
 * being buried in a residual: Resend returns API errors in the response instead of
 * throwing, so a rejected send looks like a delivered one unless something counts it.
 */
export function checkEmailSendVolume(input: {
  /**
   * `_ops` counters for the most recent day that has any, or null when none exist yet.
   * `deferred` and `failed` are optional so a snapshot row written before those metrics
   * existed still reads as zero rather than as a gap.
   */
  latest: {
    day: string;
    due: number;
    sent: number;
    suppressed: number;
    deferred?: number;
    failed?: number;
  } | null;
  /** Days without a counter before the run is presumed stalled. */
  staleDays: number;
  now?: number;
}): Problem[] {
  const now = input.now ?? Date.now();

  if (!input.latest) {
    return [
      {
        severity: "warn",
        check: "email-volume",
        detail:
          "no nightly email counters recorded yet — expected after the next Nightly Emails run; " +
          "if it persists, that workflow is not reaching its senders",
      },
    ];
  }

  const { day, due, sent, suppressed } = input.latest;
  const deferred = input.latest.deferred ?? 0;
  const failed = input.latest.failed ?? 0;
  const ageDays = Math.floor((now - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  if (Number.isFinite(ageDays) && ageDays > input.staleDays) {
    // A stalled run makes the counts below meaningless, so report only this.
    return [
      {
        severity: "warn",
        check: "email-volume",
        detail:
          `the nightly email run has recorded nothing since ${day} (${ageDays}d ago) — ` +
          "check the Nightly Emails workflow; GitHub defers schedules under load and can drop one",
      },
    ];
  }

  if (due > 0 && sent === 0 && suppressed === 0 && deferred === 0) {
    return [
      {
        severity: "error",
        check: "email-volume",
        detail:
          `${day}: ${due} user(s) had digest-worthy changes and NONE were emailed, suppressed or deferred — ` +
          "every send failed, or the send loop never reached them",
      },
    ];
  }

  const out: Problem[] = [];

  // A provider rejection is its own signal and never a residual. Resend answers with an
  // API error rather than throwing, so without this counter a rejected send is
  // indistinguishable from a delivered one.
  if (failed > 0) {
    out.push({
      severity: "warn",
      check: "email-volume",
      detail:
        `${day}: the provider REJECTED ${failed} of ${sent + failed} attempted send(s) — ` +
        "rate limit, quota or a validation error; those users got nothing",
    });
  }

  // Everyone with news must land in exactly one bucket. Only what lands in none is loss.
  const accounted = sent + suppressed + deferred + failed;
  if (due > 0 && accounted < due) {
    out.push({
      severity: "warn",
      check: "email-volume",
      detail:
        `${day}: ${due} user(s) had changes — ${sent} emailed, ${suppressed} suppressed, ` +
        `${deferred} deferred to a weekly send, ${failed} rejected — ` +
        `${due - accounted} unaccounted for (no profile email on file, or the loop never reached them)`,
    });
  }

  return out;
}

/** Repo migration files not recorded as applied — the migration-082 failure mode. */
export function checkMigrationLedger(files: string[], applied: string[]): Problem[] {
  const out: Problem[] = [];
  if (applied.length === 0) {
    return [
      {
        severity: "warn",
        check: "migrations",
        detail: "schema_migrations is empty — run `npx tsx scripts/admin/applyMigrationFiles.ts --baseline` once",
      },
    ];
  }
  const set = new Set(applied);
  const unapplied = files.filter((f) => !set.has(f));
  if (unapplied.length) {
    out.push({
      severity: "error",
      check: "migrations",
      detail: `${unapplied.length} migration file(s) are not recorded as applied: ${unapplied.join(", ")}`,
    });
  }
  return out;
}

/**
 * The media-reconciliation sweep silently doing nothing — the failure this check exists for.
 *
 * From at least 2026-06-30 to 2026-08-03, reconcileMissingMedia recovered ZERO listings every
 * night while the sync run stayed green. Its page query timed out (a planner mis-estimate sent
 * it to a 42.7 s seq scan against an 8 s statement_timeout — see migration 108), the sweep
 * caught the error exactly as designed, logged a non-fatal warning, and reported success.
 * 10,751 active listings sat with a blank gallery and nothing surfaced it.
 *
 * The trap is that "scanned 0" is AMBIGUOUS: it is the correct, healthy answer when there is
 * no work to do, and the signature of total failure when there is. So the rule is a JOIN of
 * two facts the sweep alone cannot see — its own outcome, and whether work was outstanding:
 *
 *   status='failed'                        → error, unconditionally (the sweep knows it broke)
 *   emptyMedia > tolerance AND scanned = 0 → error (work was waiting and nothing was looked at)
 *   sweep row missing / stale              → warn  (the job stopped running at all)
 *
 * Deliberately NOT alerting on "emptyMedia is large" by itself: a legitimate bulk insert
 * (backfill-missing-actives.ts adds ~10k photo-less rows in one run) makes that number spike
 * for perfectly healthy reasons. What must never happen is the number being large while the
 * sweep reports having looked at nothing.
 */
export function checkMediaReconcile(input: {
  emptyMedia: number;
  sweeps: { id: string; scanned: number | null; status: string | null; updatedAt: string | null }[];
  nowMs: number;
  /** Empty-media rows tolerated before "scanned 0" is treated as a failure. */
  tolerance?: number;
  /** Hours before a sweep row is considered stale (default 36 — one missed night is fine). */
  staleHours?: number;
}): Problem[] {
  const out: Problem[] = [];
  const tolerance = input.tolerance ?? 100;
  const staleHours = input.staleHours ?? 36;

  if (input.sweeps.length === 0) {
    return [
      {
        severity: "warn",
        check: "media-reconcile",
        detail:
          "no media-reconcile sweep rows in sync_state — the nightly sweep has never recorded an outcome " +
          "(is migration 107 applied, and has daily-sync run since?)",
      },
    ];
  }

  const totalScanned = input.sweeps.reduce((n, s) => n + (s.scanned ?? 0), 0);

  for (const s of input.sweeps) {
    if (s.status === "failed") {
      out.push({
        severity: "error",
        check: "media-reconcile",
        detail:
          `media sweep '${s.id}' recorded status=failed (scanned ${s.scanned ?? 0}) — its page query is erroring. ` +
          "Check the plan first: idx_listings_empty_media (migration 108) must still match the .or() filter in sweepMissingMedia.",
      });
    }
    const ageH = s.updatedAt ? (input.nowMs - new Date(s.updatedAt).getTime()) / 3_600_000 : null;
    if (ageH === null || ageH > staleHours) {
      out.push({
        severity: "warn",
        check: "media-reconcile",
        detail:
          `media sweep '${s.id}' last recorded an outcome ` +
          (ageH === null ? "never" : `${ageH.toFixed(0)}h ago`) +
          ` (>${staleHours}h) — the nightly reconcile step may have stopped running`,
      });
    }
  }

  if (input.emptyMedia > tolerance && totalScanned === 0) {
    out.push({
      severity: "error",
      check: "media-reconcile",
      detail:
        `${input.emptyMedia} active listings have no photos but the media sweeps scanned 0 rows — ` +
        "the reconcile is not doing any work. This is the 2026-06/07 silent-timeout signature (migration 108).",
    });
  }

  return out;
}

/** Minimum live active inventory the onboarding example region must resolve to. Woodbridge
 *  sits at ~266; 25 clears normal fluctuation but catches a break to ~0 (a CityRegion rename
 *  that silences the COMMUNITY_ALIASES expansion), which would ship a 0/0 intro email. */
export const ONBOARDING_EXAMPLE_MIN_ACTIVE = 25;

/**
 * The onboarding email's example dashboard (2B) is built from a HARDCODED region name
 * (EXAMPLE_REGION = "Woodbridge"). "Woodbridge" is not a raw TRREB facet value — it resolves
 * only through the COMMUNITY_ALIASES expansion (→ East + West Woodbridge). If TRREB ever
 * renames those CityRegions, the alias silently yields 0 and the intro email shows "0 new /
 * 0 for sale" (the exact bug this replays). The email itself falls back to a whole city so a
 * user never sees the 0 — which is precisely why this WARN exists: without it the primary
 * example could rot to the fallback unnoticed. Warn, not error: the fallback protects the
 * user, so this is "fix the alias soon", not "page now".
 */
export function checkOnboardingExample(input: {
  region: string;
  activeCount: number | null;
  minActive?: number;
}): Problem[] {
  const min = input.minActive ?? ONBOARDING_EXAMPLE_MIN_ACTIVE;
  if (input.activeCount == null || input.activeCount < min) {
    return [
      {
        severity: "warn",
        check: "onboarding-example",
        detail:
          `onboarding example region "${input.region}" resolves to ` +
          `${input.activeCount ?? "null"} active listings (< ${min}) — the CityRegion alias ` +
          "(COMMUNITY_ALIASES in area.ts) may have drifted from TRREB's facet values. The email " +
          "falls back to a whole city so users don't see a 0, but fix the alias.",
      },
    ];
  }
  return [];
}

/**
 * Stale-unpriceable invariant: an ACTIVE listing of a type the AVM refuses to price
 * (isUnpriceableType — Vacant Land, Farm, commercial-class, …) must NEVER carry
 * estimated_value > 0 in property_estimates.
 *
 * Replays the 2026-08-12 finding: refresh-property-estimates.ts skipped listings whose
 * recompute produced nothing (no estimate AND no GLA), preserving whatever the table
 * already held — 1,346 land/commercial listings kept dwelling-model values frozen in
 * May through 12+ full recomputes, and after #319 those values were feeding Deal Score
 * grades on vacant land. The script now clears such rows; this check catches the class
 * (ANY writer leaving a value where the model refuses to price) rather than the instance.
 *
 * Error, not warn: a nonzero count is wrong data live on listing pages today, and the
 * fix is mechanical (re-run the full recompute, which clears the rows).
 */
export function checkUnpriceableValues(input: {
  count: number | null;
  error?: string | null;
}): Problem[] {
  if (input.error || input.count === null) {
    return [
      {
        severity: "warn",
        check: "unpriceable-values",
        detail:
          `unpriceable-value count unavailable (${input.error ?? "null count"}) — ` +
          "is migration 113 applied? The invariant is unchecked until this resolves.",
      },
    ];
  }
  if (input.count > 0) {
    return [
      {
        severity: "error",
        check: "unpriceable-values",
        detail:
          `${input.count} ACTIVE unpriceable-type listing(s) carry an AVM value — the dwelling ` +
          "model has nothing valid to say about land/commercial, so these are wrong numbers on " +
          "live pages (and Deal Score inputs since #319). A full estimates recompute " +
          "(estimates-recompute.yml) clears them; if the count comes back, a writer is " +
          "bypassing the empty-result row-clear in refresh-property-estimates.ts.",
      },
    ];
  }
  return [];
}

/**
 * Plausible band for the share of active listings carrying the DISTRESSED badge.
 *
 * Set from the live index the day the rule was rewritten (2026-08-12): 888 of 73,550
 * actives = 1.21%. The band is deliberately wide — genuine distress moves with the market —
 * but tight enough to catch the two ways this silently breaks.
 */
export const DISTRESS_RATE = { min: 0.2, max: 4.0 };

/**
 * raw_vow_sold.transaction_type must be populated on every row.
 *
 * The column separates sales from leases. Since PR #219 the AVM comp pulls, the region
 * metric RPCs (migration 106) and the sold boards all filter `transaction_type = 'For Sale'`,
 * so a NULL is not a cosmetic gap — it is a row that silently drops out of every comparable
 * set while the page still renders a plausible number.
 *
 * It went NULL for 12 days in August 2026 and nothing noticed. extractSoldListingData set the
 * field, but upsertSoldListings built its payload from a hand-maintained field list that
 * omitted it, so every ingested row wrote without the column — ~1,000/day, 4,713 of them
 * sales. The upsert payload is now typed as SoldListingRecord so that exact drift fails the
 * build; this check is the backstop for the general case (a new writer, a migration, or the
 * feed itself ceasing to send TransactionType).
 *
 * Split into recent vs total deliberately. A non-zero total with a zero recent count means
 * someone is part-way through backfilling old rows — that is a warn, not a page. Only a NULL
 * on something ingested in the last 48h means the writer is broken *now*.
 */
export function checkSoldTransactionType(input: {
  total: number;
  nullTotal: number;
  nullRecent: number;
}): Problem[] {
  const { total, nullTotal, nullRecent } = input;

  if (total <= 0) {
    return [
      {
        severity: "warn",
        check: "sold-transaction-type",
        detail:
          "raw_vow_sold returned 0 rows — cannot evaluate transaction_type coverage " +
          "(is the service-role client reachable?)",
      },
    ];
  }

  if (nullRecent > 0) {
    return [
      {
        severity: "error",
        check: "sold-transaction-type",
        detail:
          `${nullRecent.toLocaleString()} raw_vow_sold rows ingested in the last 48h have ` +
          `transaction_type = NULL (${nullTotal.toLocaleString()} of ${total.toLocaleString()} overall) — ` +
          "these are invisible to the AVM comp pulls, the region RPCs (migration 106) and every sold " +
          "board, all of which filter transaction_type = 'For Sale'. The writer has stopped populating " +
          "it: check that the upsert payload in upsertSoldListings (scripts/worker/ingester.ts) still " +
          "lists the column, then repair with scripts/admin/backfillSoldTransactionType.ts --apply.",
      },
    ];
  }

  if (nullTotal > 0) {
    return [
      {
        severity: "warn",
        check: "sold-transaction-type",
        detail:
          `${nullTotal.toLocaleString()} of ${total.toLocaleString()} raw_vow_sold rows have ` +
          "transaction_type = NULL, but none were ingested in the last 48h — ingestion is healthy and " +
          "this is an unrepaired backlog. Clear it with " +
          "scripts/admin/backfillSoldTransactionType.ts --apply.",
      },
    ];
  }

  return [];
}

/**
 * Guard the DISTRESSED flag's population share.
 *
 * WHY: `isDistressed` is written by the ETL at index time, and the nightly sync only
 * re-transforms the ModificationTimestamp delta. So the two failure modes are silent and
 * opposite, and neither shows up as an error anywhere:
 *
 *  • RATE CLIMBS — the old rule (or another loose one) is back in the transformer. Its last
 *    incarnation flagged 19% of the market: time-on-market and a bare `estate` that matched
 *    "real estate". A red badge on one listing in five is indistinguishable from no badge.
 *  • RATE COLLAPSES — the matcher stopped matching (a bad regex edit, or PublicRemarks going
 *    missing from the payload). Zero distressed listings looks like a calm market, not a
 *    broken detector.
 *
 * Checked as a SHARE, not a count, so it survives the active set growing or shrinking.
 */
export function checkDistressRate(input: { actives: number; flagged: number }): Problem[] {
  const { actives, flagged } = input;
  if (actives <= 0) {
    return [
      {
        severity: "warn",
        check: "distress-rate",
        detail: "no active listings returned — cannot evaluate the DISTRESSED share (is the search index reachable?)",
      },
    ];
  }

  const pct = (flagged / actives) * 100;
  const shown = `${flagged.toLocaleString()} of ${actives.toLocaleString()} actives (${pct.toFixed(2)}%)`;

  if (pct > DISTRESS_RATE.max) {
    return [
      {
        severity: "error",
        check: "distress-rate",
        detail:
          `DISTRESSED is on ${shown}, above the ${DISTRESS_RATE.max}% ceiling — the flag is over-firing. ` +
          "Most likely the remarks matcher has been widened, or a non-text branch (days on market, " +
          "price cut) has been added back to calculateDerivedMetrics; time-on-market belongs to " +
          "IsStale and price cuts to TotalPriceDrop. See src/lib/listings/distressSignals.ts, then " +
          "re-run scripts/admin/recompute-distress-flag.ts.",
      },
    ];
  }

  if (pct < DISTRESS_RATE.min) {
    return [
      {
        severity: "error",
        check: "distress-rate",
        detail:
          `DISTRESSED is on only ${shown}, below the ${DISTRESS_RATE.min}% floor — the detector has ` +
          "gone quiet. Check that PublicRemarks is still populated on indexed documents and that " +
          "detectDistress still matches its fixtures, then re-run " +
          "scripts/admin/recompute-distress-flag.ts.",
      },
    ];
  }

  return [];
}

/**
 * Cities whose city-level AVM trend is missing for a KNOWN structural reason, with WHY.
 *
 * Same contract as KNOWN_GAPS: an entry keeps a real gap VISIBLE rather than silencing it,
 * and a city that starts producing trend rows is reported as "trend-gap-resolved" so this
 * list cannot rot. Remove an entry the moment its cause is fixed.
 *
 * Every entry traces to ONE cause. `refresh-avm-trend-offset.ts` skips any sold row whose
 * (city_region × sub-type) has no `avm_multiplier_matrix` cohort — and that skip also
 * removes the row from the CITY trend g(city, sub, period), which never needed a community
 * key at all. There are two routes in:
 *
 *   1. the sold feed ships a blank CityRegion — all of Waterloo Region and Brantford, 93%
 *      of the 10,681 dropped sales;
 *   2. CityRegion is present but every community is too thin to train a matrix —
 *      Chatham-Kent spreads 200 sales across 26 communities, so none qualifies.
 *
 * Measured 2026-08-29: not one listing in these cities ever reaches HIGH AVM confidence,
 * against 33% of the rest of the book. The fix is a coarser matrix rung (FSA, then city).
 */
export const KNOWN_TREND_GAPS: Record<string, string> = {
  // Empty by design. All six original entries (Kitchener, Cambridge, Waterloo, Brantford,
  // Woolwich — blank CityRegion — and Chatham-Kent, thin communities) were closed by the
  // cohort ladder: #443 trained the FSA/city rungs, #446 taught the trend job to walk
  // them, and the 2026-08-31 canary reported all six as trend-gap-resolved. That report
  // is exactly the signal this list exists to produce.
  //
  // Add an entry ONLY for a real, scoped gap, always with the reason and the fix:
  //   'city' (lowercase): 'why the trend cannot be built, and what would fix it',
};

/** One city's trend coverage, from the `city_trend_coverage` RPC (migration 131). */
export interface CityTrendCoverage {
  city: string;
  activeListings: number;
  trendRows: number;
}

/**
 * A city carrying real inventory with NO row in `avm_trend_index` at all.
 *
 * THE FAILURE THIS REPLAYS. On 2026-08-29 the AVM priced 1,292 of 1,292 active Kitchener
 * listings and returned a value for 1,291 of them, so nothing looked broken. But Kitchener
 * had 2,020 Detached sales in the trailing window and ZERO trend rows — every one of its
 * sales was dropped before aggregation. The estimates were real numbers computed without a
 * time trend, and the only visible trace was that no Waterloo-Region listing ever reached
 * HIGH confidence while a third of the book did.
 *
 * That is the silent-null shape: not an outage, a quietly missing INPUT. An output-only
 * check cannot see it, because the output is still a plausible number.
 *
 * Severity is deliberate. An unlisted city is an ERROR — a model input vanished and nobody
 * decided that. A city in KNOWN_TREND_GAPS is a WARN, so a documented, already-scoped gap
 * stays visible every night without turning the run red and masking every other check (the
 * failure mode that hid a broken canary for six days in August 2026).
 */
export function checkCityTrendCoverage(
  rows: CityTrendCoverage[],
  knownGaps: Record<string, string> = KNOWN_TREND_GAPS
): Problem[] {
  const out: Problem[] = [];
  if (rows.length === 0) {
    return [
      {
        severity: "warn",
        check: "city-trend-coverage",
        detail:
          "city_trend_coverage returned no cities — the RPC is empty or unapplied, so the invariant is unchecked",
      },
    ];
  }

  const evaluated = new Set<string>();
  for (const r of rows) {
    const key = r.city.trim().toLowerCase();
    evaluated.add(key);

    if (r.trendRows > 0) {
      if (key in knownGaps) {
        out.push({
          severity: "info",
          check: "trend-gap-resolved",
          detail: `${r.city} now has ${r.trendRows} trend row(s) — remove it from KNOWN_TREND_GAPS`,
        });
      }
      continue;
    }

    if (key in knownGaps) {
      out.push({
        severity: "warn",
        check: "city-trend-coverage",
        detail: `${r.city}: ${r.activeListings} active listings, no city trend rows — known: ${knownGaps[key]}`,
      });
    } else {
      out.push({
        severity: "error",
        check: "city-trend-coverage",
        detail:
          `${r.city}: ${r.activeListings} active listings and NO rows in avm_trend_index — ` +
          "the AVM is pricing them with no city time trend, and still returning plausible numbers",
      });
    }
  }

  for (const key of Object.keys(knownGaps)) {
    if (!evaluated.has(key)) {
      out.push({
        severity: "warn",
        check: "city-trend-coverage",
        detail:
          `KNOWN_TREND_GAPS entry "${key}" was never evaluated — the city was renamed, or its ` +
          "inventory fell below the reporting threshold",
      });
    }
  }

  return out;
}
