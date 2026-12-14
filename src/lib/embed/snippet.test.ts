import { describe, it, expect } from 'vitest';
import { buildEmbedSnippet, chartSnippet, escapeHtml } from './snippet';
import { EMBED_METRICS, EMBED_METRIC_DEFS, embedImagePath, parseEmbedParams } from './charts';

const SITE = 'https://www.pureproperty.ca';

const unescape = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-z-]+)="([^"]*)"/g)) out[m[1]] = unescape(m[2]);
  return out;
}

/**
 * Read the snippet the way a host page would (no DOM in this test environment). Every
 * value is escaped, so a literal `<` or `"` can only come from our own markup — which is
 * what makes these regexes sound here.
 */
function parse(html: string) {
  const tags = [...html.matchAll(/<\/?([a-z0-9]+)/gi)].map((m) => m[1].toLowerCase());
  const caption = /<figcaption[^>]*>([\s\S]*?)<\/figcaption>/.exec(html)?.[1] ?? null;
  const aTag = caption ? /<a\s[^>]*>/.exec(caption)?.[0] ?? null : null;
  const aText = caption ? /<a\s[^>]*>([\s\S]*?)<\/a>/.exec(caption)?.[1] ?? null : null;
  const imgTag = /<img\s[^>]*>/.exec(html)?.[0] ?? null;
  return {
    tags,
    caption,
    a: aTag ? ({ ...attrs(aTag), text: unescape(aText ?? '') } as Record<string, string>) : null,
    img: imgTag ? attrs(imgTag) : null,
  };
}

describe('buildEmbedSnippet', () => {
  const base = {
    imageUrl: `${SITE}/embed/chart/median-price/toronto.png`,
    pageUrl: `${SITE}/data/housing-market/toronto`,
    alt: 'Line chart of the monthly median sale price of all home types in Toronto, Ontario, December 2024 to November 2026. Source: PureProperty.ca.',
    linkText: 'Toronto median sale price — PureProperty.ca',
  };

  it('puts a normal <a href> in the host page, in the figcaption — never inside an iframe', () => {
    const html = buildEmbedSnippet(base);
    expect(html).not.toMatch(/<iframe/i);
    const { tags, caption, a } = parse(html);
    expect(tags).toEqual(['figure', 'img', 'figcaption', 'a', 'a', 'figcaption', 'figure']);
    expect(caption).not.toBeNull();
    expect(a).not.toBeNull();
    expect(a!.href).toBe(base.pageUrl);
    // A followed link: no rel=nofollow/sponsored/ugc, and no target games.
    expect(a!.rel).toBeUndefined();
    expect(a!.text).toBe(base.linkText);
  });

  it('uses absolute URLs for both the image and the link', () => {
    const { img, a } = parse(buildEmbedSnippet(base));
    expect(img!.src).toBe(base.imageUrl);
    expect(new URL(img!.src).host).toBe('www.pureproperty.ca');
    expect(new URL(a!.href).host).toBe('www.pureproperty.ca');
  });

  it('rejects relative or non-http URLs, which would resolve against the blog domain', () => {
    expect(() => buildEmbedSnippet({ ...base, imageUrl: '/embed/chart/median-price/toronto.png' })).toThrow(/absolute/);
    expect(() => buildEmbedSnippet({ ...base, pageUrl: 'data/housing-market/toronto' })).toThrow(/absolute/);
    expect(() => buildEmbedSnippet({ ...base, pageUrl: 'javascript:alert(1)' })).toThrow(/http/);
  });

  it('carries the alt text, the intrinsic size and lazy loading on the image', () => {
    const { img } = parse(buildEmbedSnippet(base));
    expect(img!.alt).toBe(base.alt);
    expect(img!.width).toBe('1200');
    expect(img!.height).toBe('675');
    expect(img!.loading).toBe('lazy');
  });

  it('escapes every value, so a city name cannot break out of the markup', () => {
    const html = buildEmbedSnippet({ ...base, alt: 'A "quoted" <b>alt</b> & more', linkText: `O'Brien <script>alert(1)</script> & Co` });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>');
    const { tags, img, a } = parse(html);
    expect(tags).toEqual(['figure', 'img', 'figcaption', 'a', 'a', 'figcaption', 'figure']);
    expect(img!.alt).toBe('A "quoted" <b>alt</b> & more');
    expect(a!.text).toBe(`O'Brien <script>alert(1)</script> & Co`);
  });

  it('escapes the five HTML-significant characters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });
});

describe('chartSnippet', () => {
  it.each(EMBED_METRICS)('%s: image under /embed (not /api), link to the city page, city and period in the alt', (metric) => {
    const html = chartSnippet(metric, 'Richmond Hill', 'richmond-hill', 'December 2024 to November 2026');
    const { img, a } = parse(html);
    const src = img!.src;
    expect(src).toBe(`${SITE}${embedImagePath(metric, 'richmond-hill')}`);
    expect(new URL(src).pathname.startsWith('/embed/chart/')).toBe(true);
    expect(new URL(src).pathname.startsWith('/api/')).toBe(false);
    expect(a!.href).toBe(`${SITE}${EMBED_METRIC_DEFS[metric].pagePath('richmond-hill')}`);
    expect(img!.alt).toContain('Richmond Hill');
    expect(img!.alt).toContain('November 2026');
    expect(img!.alt).toContain('PureProperty.ca');
    expect(a!.text).toContain('Richmond Hill');
    expect(a!.text).toContain('PureProperty.ca');
    // The snippet's own image URL routes back to a valid metric + slug.
    const [, , , m, file] = new URL(src).pathname.split('/');
    expect(parseEmbedParams(m, file)).toEqual({ metric, slug: 'richmond-hill' });
  });
});
