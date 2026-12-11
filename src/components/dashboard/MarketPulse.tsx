"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  PULSE_TYPES,
  FLAT_PRICE_PCT,
  FLAT_SALES_PCT,
  THIN_SALES_PER_MONTH,
  pulseFigures,
  pulseSentence,
  rollingSeries,
  type PulseKey,
} from "@/lib/dashboard/marketPulse";
import VowGateOverlay from "@/components/auth/VowGateOverlay";
import { useChartTheme } from "@/lib/theme/useChartTheme";
import { formatRegionLabel, formatRegionParts } from "@/lib/regions/formatRegionLabel";
import RegionSwitcher from "./RegionSwitcher";

interface TrendPoint {
  month: string; // YYYY-MM
  medianPrice: number;
  medianPpsf: number | null;
  sales: number;
}

type Metric = "price" | "ppsf";

function shortMonth(key: string): string {
  const [y, m] = key.split("-");
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const idx = Number(m) - 1;
  return idx >= 0 && idx < 12 ? `${names[idx]} '${y.slice(2)}` : key;
}

const fmtPrice = (v: number) =>
  v >= 1_000_000 ? `$${(v / 1_000_000).toFixed(2)}M` : `$${Math.round(v / 1000)}K`;
const fmtPpsf = (v: number) => `$${Math.round(v)}`;

const SEG = "terminal-font border-r border-border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider transition-colors last:border-r-0";
const SEG_ON = "bg-[color:var(--dt-sig)] text-white dark:bg-cyan-500/20 dark:text-cyan-300";
const SEG_OFF = "text-muted-foreground hover:bg-muted/60 hover:text-foreground";

/** A change; grey (■) under `flatBelow`, the same limit pulseSentence calls "about the same". */
function Change({ pct, suffix, flatBelow }: { pct: number | null; suffix: string; flatBelow: number }) {
  if (pct == null) return null;
  const flat = Math.abs(pct) < flatBelow;
  return (
    <span
      className={`terminal-font text-[10px] font-bold tabular-nums ${
        flat ? "text-muted-foreground" : pct > 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"
      }`}
    >
      {flat ? "■" : pct > 0 ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}% {suffix}
    </span>
  );
}

/**
 * Sold-price trend for one dashboard area (owner review 2026-12-11). Leads with three figures
 * and one sentence; the chart is a 3-month rolling line (single months as faint dots, see
 * marketPulse.ts for why) with sales per month in a separate strip, so there is one axis to read.
 */
export default function MarketPulse({
  regions,
  selected,
  onSelect,
  defaultType = "",
}: {
  regions: string[];
  selected: string;
  onSelect: (region: string) => void;
  /** propertyTypes.ts key to open on ("" = all types). */
  defaultType?: string;
}) {
  const chart = useChartTheme();
  const [points, setPoints] = useState<TrendPoint[] | null>(null);
  const [soldToList, setSoldToList] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const [locked, setLocked] = useState(false);
  const [metric, setMetric] = useState<Metric>("price");
  const [type, setType] = useState(defaultType);

  useEffect(() => {
    let alive = true;
    setPoints(null);
    setError(false);
    setLocked(false);
    const q = new URLSearchParams({ region: selected });
    if (type) q.set("types", type);
    fetch(`/api/market/price-trend?${q}`)
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        setLocked(!!d.locked);
        setPoints(Array.isArray(d.points) ? d.points : []);
        setSoldToList(typeof d.summary?.soldToListPct === "number" ? d.summary.soldToListPct : null);
      })
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [selected, type]);

  const isPrice = metric === "price";
  const key: PulseKey = isPrice ? "medianPrice" : "medianPpsf";
  const lineFmt = isPrice ? fmtPrice : fmtPpsf;
  const area = formatRegionParts(selected).name || formatRegionLabel(selected);
  const typeInfo = PULSE_TYPES.find((t) => t.key === type) ?? PULSE_TYPES[0];

  const view = useMemo(() => {
    if (!points || points.length === 0) return null;
    const rolling = rollingSeries(points, key);
    const data = points.map((p, i) => ({ ...p, rolling: rolling[i], single: p[key] ?? null }));
    const figures = pulseFigures(points, key);
    return { data, figures, sentence: pulseSentence(figures, typeInfo.what, area, key) };
  }, [points, key, typeInfo.what, area]);

  const thin = view?.figures.salesPerMonth != null && view.figures.salesPerMonth < THIN_SALES_PER_MONTH;

  return (
    <div className="dt-panel dt-reg border border-border bg-card dark:bg-card/40">
      <div className="space-y-2 border-b border-border px-3 py-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="terminal-font text-[11px] font-bold uppercase tracking-wider text-foreground">
            Market Pulse{regions.length > 1 ? "" : ` — ${formatRegionLabel(selected)}`}
          </h3>
          {regions.length > 1 && <RegionSwitcher regions={regions} selected={selected} onSelect={onSelect} />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex border border-border" role="group" aria-label="Home type">
            {PULSE_TYPES.map((t) => (
              <button
                key={t.key || "all"}
                type="button"
                onClick={() => setType(t.key)}
                aria-pressed={t.key === type}
                className={`${SEG} ${t.key === type ? SEG_ON : SEG_OFF}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="flex border border-border" role="group" aria-label="Measure">
            {([
              ["price", "Price"],
              ["ppsf", "$ / Sqft"],
            ] as [Metric, string][]).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMetric(id)}
                aria-pressed={id === metric}
                className={`${SEG} ${id === metric ? SEG_ON : SEG_OFF}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {locked ? (
        <div className="relative h-56 p-3">
          {/* Stand-in for the chart the gate is hiding: a wash rising off the floor, so the
              lock reads as covering something. Inverts per theme (see RenoMarketBridge). */}
          <div
            className="h-full w-full rounded bg-gradient-to-t from-black/10 to-transparent blur-sm dark:from-slate-800/50 dark:to-slate-900/10"
            aria-hidden="true"
          />
          <VowGateOverlay message="Sign in to view sold-price trends" />
        </div>
      ) : error ? (
        <p className="flex h-56 items-center justify-center text-xs text-rose-700 dark:text-rose-400">Failed to load trend</p>
      ) : points === null ? (
        <div className="m-3 h-72 animate-pulse bg-muted/40" />
      ) : !view ? (
        <p className="flex h-40 items-center justify-center px-3 text-center text-xs text-muted-foreground">
          No recent {type ? `${typeInfo.what} ` : ""}sales in {area}.
        </p>
      ) : (
        <div className="space-y-3 p-3">
          <dl className="grid grid-cols-3 gap-2">
            <div className="min-w-0">
              <dt className="terminal-font text-[9px] uppercase tracking-wider text-muted-foreground">
                {isPrice ? "Median price" : "Median $/sqft"}
              </dt>
              <dd className="terminal-font text-lg font-bold tabular-nums text-foreground">
                {view.figures.latest != null ? lineFmt(view.figures.latest) : "—"}
              </dd>
              <dd>
                <Change pct={view.figures.changePct} suffix="yr" flatBelow={FLAT_PRICE_PCT} />
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="terminal-font text-[9px] uppercase tracking-wider text-muted-foreground">Sales / month</dt>
              <dd className="terminal-font text-lg font-bold tabular-nums text-foreground">
                {view.figures.salesPerMonth != null ? Math.round(view.figures.salesPerMonth) : "—"}
              </dd>
              <dd>
                <Change pct={view.figures.salesChangePct} suffix="yr" flatBelow={FLAT_SALES_PCT} />
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="terminal-font text-[9px] uppercase tracking-wider text-muted-foreground">Sold vs ask</dt>
              <dd className="terminal-font text-lg font-bold tabular-nums text-foreground">
                {soldToList != null ? `${soldToList.toFixed(1)}%` : "—"}
              </dd>
              <dd className="text-[10px] text-muted-foreground">last 90 days</dd>
            </div>
          </dl>

          {view.sentence && <p className="text-sm text-foreground">{view.sentence}</p>}

          <div>
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={view.data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} syncId="pulse">
                  <CartesianGrid stroke={chart.grid} vertical={false} />
                  <XAxis dataKey="month" hide />
                  {/* Scaled to the data, not zero-based, so a few-percent move has a shape. */}
                  <YAxis
                    tickFormatter={lineFmt}
                    tick={{ fill: chart.axisText, fontSize: 10 }}
                    stroke={chart.axisLine}
                    width={48}
                    domain={[(min: number) => Math.floor(min * 0.96), (max: number) => Math.ceil(max * 1.02)]}
                  />
                  <Tooltip
                    contentStyle={{ background: chart.tooltipBg, border: `1px solid ${chart.tooltipBorder}`, fontSize: 12 }}
                    labelFormatter={(m) => shortMonth(String(m))}
                    formatter={(value, name) => [
                      value == null ? "—" : lineFmt(Number(value)),
                      name === "rolling" ? "3-month" : name === "single" ? "This month" : String(name),
                    ]}
                  />
                  {/* Single months: faint dots only. They show the spread without drawing it as a trend. */}
                  <Line
                    dataKey="single"
                    stroke="none"
                    dot={{ r: 2, fill: chart.axisText, fillOpacity: 0.35, stroke: "none" }}
                    activeDot={{ r: 3 }}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="rolling"
                    stroke={chart.line}
                    strokeWidth={2}
                    connectNulls
                    isAnimationActive={false}
                    dot={(p: { cx?: number; cy?: number; index?: number; key?: string; value?: number }) =>
                      p.cx == null || p.cy == null || p.index !== view.data.length - 1 ? (
                        <g key={p.key ?? p.index} />
                      ) : (
                        <circle key={p.key ?? p.index} cx={p.cx} cy={p.cy} r={4} fill={chart.endpoint} stroke={chart.surface} strokeWidth={1.6} />
                      )
                    }
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="terminal-font mt-1 text-[9px] uppercase tracking-wider text-muted-foreground">Sales per month</p>
            <div className="h-14">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={view.data} margin={{ top: 2, right: 8, bottom: 0, left: 0 }} syncId="pulse">
                  <XAxis
                    dataKey="month"
                    tickFormatter={shortMonth}
                    tick={{ fill: chart.axisText, fontSize: 10 }}
                    stroke={chart.axisLine}
                    minTickGap={24}
                  />
                  <YAxis width={48} hide />
                  <Tooltip content={() => null} cursor={{ fill: chart.grid }} />
                  <Bar dataKey="sales" fill={chart.bar} fillOpacity={0.55} radius={[2, 2, 0, 0]} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
              <span className="flex items-center gap-1">
                <span className="h-0.5 w-4 rounded" style={{ background: chart.line }} /> 3-month median
              </span>
              <span className="flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: chart.axisText, opacity: 0.5 }} /> single month
              </span>
              <span>{area} · {typeInfo.key ? typeInfo.label : "all types"} · 24 months</span>
            </p>
            {thin && (
              <p className="mt-1 text-[10px] text-muted-foreground">
                Few sales each month here, so single months jump. Read the 3-month line.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
