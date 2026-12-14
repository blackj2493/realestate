import { parseEmbedParams } from "@/lib/embed/charts";
import { loadEmbedChart } from "@/lib/embed/chartData";
import { renderEmbedChart } from "@/lib/embed/renderChart";

/**
 * /embed/chart/{metric}/{city}.png — the PNG behind the "Embed this chart" snippet.
 *
 * Under /embed/, not /api/: robots.txt disallows /api/, and Google Images must be able to
 * crawl the picture for it to rank with our name. A static "chart" segment, so it never
 * collides with the /embed/[tracker] iframe widgets.
 *
 * The URL never changes, the picture does: each request reads the same data as the city
 * page (the board is cached 1 h upstream), and the CDN keeps the PNG for a day
 * (EMBED_CACHE_CONTROL), so a blog's chart follows the nightly refresh without an edit.
 *
 * Unknown metric, malformed file name, unknown city or a chart the page would not show
 * (sample below its floor) → 404. A board read failure → 503, never cached, so a
 * transient outage does not pin a broken image on someone's article for a day.
 */
const notFound = () =>
  new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300, s-maxage=3600" } });

export async function GET(_req: Request, ctx: { params: Promise<{ metric: string; file: string }> }) {
  const { metric, file } = await ctx.params;
  const parsed = parseEmbedParams(metric, file);
  if (!parsed) return notFound();

  let model;
  try {
    model = await loadEmbedChart(parsed.metric, parsed.slug);
  } catch (err) {
    console.error(`[embed-chart] load failed for ${parsed.metric}/${parsed.slug}:`, err);
    return new Response("Temporarily unavailable", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "300" },
    });
  }
  if (!model) return notFound();
  return renderEmbedChart(model);
}
