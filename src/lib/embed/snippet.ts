/**
 * The copy-paste HTML a blog puts on its page to show one of our charts.
 *
 * The backlink is a normal <a href> in the <figcaption>, in the HOST page's own HTML —
 * never only inside an iframe, where it would count for the framed document instead.
 * No iframe at all: the chart is a static PNG, so an <img> is lighter, works in every
 * CMS that strips iframes, and lets Google Images index the picture with our name.
 *
 * Every value is escaped for its HTML context, and both URLs must be absolute: a
 * relative URL would resolve against the blog's own domain.
 */
import { EMBED_HEIGHT, EMBED_METRIC_DEFS, EMBED_WIDTH, embedImageUrl, embedPageUrl, type EmbedMetric } from "@/lib/embed/charts";

export interface SnippetInput {
  imageUrl: string;
  pageUrl: string;
  alt: string;
  linkText: string;
  width?: number;
  height?: number;
}

/** Escape text for an HTML attribute value in double quotes, or for element text. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function absoluteHttpUrl(u: string, what: string): string {
  let parsed: URL;
  try {
    parsed = new URL(u);
  } catch {
    throw new Error(`embed snippet: ${what} must be an absolute URL, got "${u}"`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`embed snippet: ${what} must be http(s), got "${u}"`);
  }
  return parsed.toString();
}

export function buildEmbedSnippet(input: SnippetInput): string {
  const img = escapeHtml(absoluteHttpUrl(input.imageUrl, "imageUrl"));
  const href = escapeHtml(absoluteHttpUrl(input.pageUrl, "pageUrl"));
  const width = Math.round(input.width ?? EMBED_WIDTH);
  const height = Math.round(input.height ?? EMBED_HEIGHT);
  return (
    `<figure style="margin:1em 0;max-width:${width}px">\n` +
    `  <img src="${img}" alt="${escapeHtml(input.alt)}" width="${width}" height="${height}" loading="lazy" style="width:100%;height:auto">\n` +
    `  <figcaption style="font-size:13px">Source: <a href="${href}">${escapeHtml(input.linkText)}</a></figcaption>\n` +
    `</figure>`
  );
}

/** The snippet for one chart of one city. `period` names the months the chart covers. */
export function chartSnippet(metric: EmbedMetric, city: string, slug: string, period: string): string {
  const def = EMBED_METRIC_DEFS[metric];
  return buildEmbedSnippet({
    imageUrl: embedImageUrl(metric, slug),
    pageUrl: embedPageUrl(metric, slug),
    alt: def.alt(city, period),
    linkText: def.linkText(city),
  });
}
