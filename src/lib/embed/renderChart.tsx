import { ImageResponse } from "next/og";
import { EMBED_HEIGHT, EMBED_WIDTH } from "@/lib/embed/charts";
import type { ChartModel, ColumnsModel, LineModel, RankModel } from "@/lib/embed/chartModels";

/**
 * Renders one embeddable city chart as a 1200×675 PNG (next/og → Satori → resvg).
 *
 * White ground and dark text, because the image sits inside other people's articles,
 * which are mostly white. One series per chart, so no legend: the title names it. Teal
 * #0d9488 is the data-page series colour (validated on light surfaces in
 * MonthlyMarketCharts). The brand, the period and the update date are drawn ON the
 * image, so a copy that loses its caption still says where it came from and when.
 *
 * Satori rules: every element with more than one child declares display:flex; text in
 * an <svg> does not render (no font in resvg), so every label is a positioned <div>.
 */

const PAD = 48;
const CHART_W = EMBED_WIDTH - PAD * 2;
const CHART_H = 372;
const TEAL = "#0d9488";
const INK = "#0f172a";
const MUTED = "#475569";
const FAINT = "#64748b";
const GRID = "#e2e8f0";

/** Cache for a day at the CDN (the board refreshes nightly), serve stale for a week while it re-renders. */
export const EMBED_CACHE_CONTROL = "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";

const usdK = (n: number) => (n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(2)}M` : `$${Math.round(n / 1000)}K`);
const int = (n: number) => Math.round(n).toLocaleString("en-CA");

/** Round "nice" ticks over [lo, hi] (same rule as MonthlyMarketCharts). */
export function niceTicks(lo: number, hi: number, n = 4): number[] {
  const span = hi - lo || hi || 1;
  const raw = span / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? raw;
  const start = Math.floor(lo / step) * step;
  const out: number[] = [];
  for (let v = start; ; v += step) {
    out.push(v);
    if (v >= hi - step * 0.001 || out.length > 12) break;
  }
  return out;
}

function LineChart({ m }: { m: LineModel }) {
  const AXIS = 96;
  const XLAB = 34;
  const PW = CHART_W - AXIS;
  const PH = CHART_H - XLAB;
  const vals = m.points.map((p) => p.value);
  const ticks = niceTicks(Math.min(...vals) * 0.97, Math.max(...vals) * 1.02);
  const y0 = ticks[0];
  const y1 = ticks[ticks.length - 1];
  const slot = PW / m.points.length;
  const x = (i: number) => slot * (i + 0.5);
  const y = (v: number) => PH - ((v - y0) / (y1 - y0 || 1)) * PH;
  const last = m.points.length - 1;
  const xLabels = [0, Math.floor(last / 2), last];
  return (
    <div style={{ display: "flex", position: "relative", width: CHART_W, height: CHART_H }}>
      {ticks.map((t) => (
        <div key={`g${t}`} style={{ display: "flex", position: "absolute", left: AXIS, top: y(t), width: PW, height: 1, background: GRID }} />
      ))}
      {ticks.map((t) => (
        <div
          key={`l${t}`}
          style={{ display: "flex", position: "absolute", left: 0, top: y(t) - 13, width: AXIS - 14, justifyContent: "flex-end", fontSize: 20, color: FAINT }}
        >
          {usdK(t)}
        </div>
      ))}
      {xLabels.map((i) => (
        <div
          key={`x${i}`}
          style={{
            display: "flex",
            position: "absolute",
            top: PH + 8,
            left: AXIS + x(i) - 60,
            width: 120,
            justifyContent: "center",
            fontSize: 20,
            color: FAINT,
          }}
        >
          {m.points[i].tick}
        </div>
      ))}
      <svg width={PW} height={PH} viewBox={`0 0 ${PW} ${PH}`} style={{ position: "absolute", left: AXIS, top: 0 }}>
        <polyline
          points={m.points.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ")}
          fill="none"
          stroke={TEAL}
          strokeWidth={4}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle cx={x(last)} cy={y(vals[last])} r={8} fill={TEAL} stroke="#ffffff" strokeWidth={3} />
      </svg>
    </div>
  );
}

function Columns({ m }: { m: ColumnsModel }) {
  const VAL = 30;
  const LAB = 34;
  const BAR_MAX = CHART_H - VAL - LAB;
  const max = Math.max(...m.bars.map((b) => b.value), 1);
  const slot = CHART_W / m.bars.length;
  return (
    <div style={{ display: "flex", width: CHART_W, height: CHART_H, alignItems: "flex-end" }}>
      {m.bars.map((b) => {
        const h = Math.max(2, Math.round((b.value / max) * BAR_MAX));
        return (
          <div key={b.label} style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", width: slot, height: CHART_H }}>
            <div style={{ display: "flex", fontSize: 19, fontWeight: b.strong ? 700 : 400, color: b.strong ? INK : FAINT, height: VAL }}>{int(b.value)}</div>
            <div style={{ display: "flex", width: slot - 22, height: h, background: TEAL, opacity: b.strong ? 1 : 0.42, borderRadius: "6px 6px 0 0" }} />
            <div style={{ display: "flex", height: LAB, alignItems: "flex-end", fontSize: 20, color: FAINT }}>{b.label}</div>
          </div>
        );
      })}
    </div>
  );
}

function Rank({ m }: { m: RankModel }) {
  const LABEL = 300;
  const VALUE = 110;
  const BAR_MAX = CHART_W - LABEL - VALUE;
  const max = Math.max(...m.rows.map((r) => r.value), 1);
  const rowH = Math.min(46, Math.floor(CHART_H / m.rows.length));
  return (
    <div style={{ display: "flex", flexDirection: "column", width: CHART_W, height: CHART_H, justifyContent: "center" }}>
      {m.rows.map((r) => (
        <div key={r.position} style={{ display: "flex", alignItems: "center", height: rowH }}>
          <div
            style={{
              display: "flex",
              width: LABEL,
              fontSize: 22,
              fontWeight: r.me ? 700 : 400,
              color: r.me ? INK : MUTED,
            }}
          >
            {`${r.position}. ${r.label}`}
          </div>
          <div
            style={{
              display: "flex",
              width: Math.max(4, Math.round((r.value / max) * BAR_MAX)),
              height: rowH - 14,
              background: r.me ? TEAL : "#cbd5e1",
              borderRadius: "0 6px 6px 0",
            }}
          />
          <div style={{ display: "flex", marginLeft: 12, fontSize: 22, fontWeight: r.me ? 700 : 400, color: r.me ? INK : MUTED }}>
            {`${r.value} days`}
          </div>
        </div>
      ))}
    </div>
  );
}

export function EmbedChartImage({ m }: { m: ChartModel }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        background: "#ffffff",
        padding: PAD,
        paddingTop: 40,
        paddingBottom: 32,
        fontFamily: "sans-serif",
        color: INK,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", fontSize: 40, fontWeight: 700, letterSpacing: "-0.01em" }}>{m.title}</div>
        <div style={{ display: "flex", marginTop: 8, fontSize: 21, color: MUTED, lineHeight: 1.35, maxWidth: CHART_W }}>{m.subtitle}</div>
      </div>

      {m.kind === "line" ? <LineChart m={m} /> : m.kind === "columns" ? <Columns m={m} /> : <Rank m={m} />}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderTop: `1px solid ${GRID}`, paddingTop: 14 }}>
        {/* Wordmark, after logo.svg's colour treatment, darkened for a white ground. */}
        <div style={{ display: "flex", alignItems: "center", fontSize: 24, fontWeight: 700 }}>
          <div style={{ display: "flex", color: INK }}>PURE</div>
          <div style={{ display: "flex", color: "#3f556b", fontWeight: 400 }}>PROPERTY</div>
          <div style={{ display: "flex", color: FAINT, fontWeight: 400 }}>.ca</div>
        </div>
        <div style={{ display: "flex", fontSize: 18, color: FAINT }}>{`MLS® sales, ${m.period} · ${m.updatedLabel}`}</div>
      </div>
    </div>
  );
}

export function renderEmbedChart(m: ChartModel): ImageResponse {
  return new ImageResponse(<EmbedChartImage m={m} />, {
    width: EMBED_WIDTH,
    height: EMBED_HEIGHT,
    headers: { "Cache-Control": EMBED_CACHE_CONTROL },
  });
}
