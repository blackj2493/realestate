import { describe, it, expect, vi, beforeEach } from 'vitest';

// The loader reads the market board (Supabase) and the renderer runs next/og; both are
// stubbed so the test covers only the route's own job: validate, 404, 503, render.
const loadEmbedChart = vi.fn();
const renderEmbedChart = vi.fn();
vi.mock('@/lib/embed/chartData', () => ({ loadEmbedChart: (...a: unknown[]) => loadEmbedChart(...a) }));
vi.mock('@/lib/embed/renderChart', () => ({ renderEmbedChart: (...a: unknown[]) => renderEmbedChart(...a) }));

import { GET } from './route';

const call = (metric: string, file: string) =>
  GET(new Request(`https://www.pureproperty.ca/embed/chart/${metric}/${file}`), { params: Promise.resolve({ metric, file }) });

beforeEach(() => {
  loadEmbedChart.mockReset();
  renderEmbedChart.mockReset();
  renderEmbedChart.mockImplementation(() => new Response('png', { status: 200, headers: { 'Content-Type': 'image/png' } }));
});

describe('GET /embed/chart/[metric]/[file]', () => {
  it('renders a known metric and city', async () => {
    const model = { kind: 'line', metric: 'median-price', city: 'Toronto', slug: 'toronto' };
    loadEmbedChart.mockResolvedValue(model);
    const res = await call('median-price', 'toronto.png');
    expect(res.status).toBe(200);
    expect(loadEmbedChart).toHaveBeenCalledWith('median-price', 'toronto');
    expect(renderEmbedChart).toHaveBeenCalledWith(model);
  });

  it.each([
    ['unknown metric', 'price-per-sqft', 'toronto.png'],
    ['no .png extension', 'median-price', 'toronto'],
    ['other extension', 'median-price', 'toronto.jpg'],
    ['upper case slug', 'median-price', 'Toronto.png'],
    ['path tricks', 'median-price', '..%2Ftoronto.png'],
    ['empty slug', 'median-price', '.png'],
    ['double dash', 'days-to-sell', 'richmond--hill.png'],
  ])('404s without touching the data on %s', async (_label, metric, file) => {
    const res = await call(metric, file);
    expect(res.status).toBe(404);
    expect(loadEmbedChart).not.toHaveBeenCalled();
    expect(renderEmbedChart).not.toHaveBeenCalled();
  });

  it('404s an unknown city, or a chart the city page would not show', async () => {
    loadEmbedChart.mockResolvedValue(null);
    const res = await call('best-month', 'atlantis.png');
    expect(res.status).toBe(404);
    expect(renderEmbedChart).not.toHaveBeenCalled();
  });

  it('answers 503 (never cached) when the board cannot be read, instead of crashing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    loadEmbedChart.mockRejectedValue(new Error('db down'));
    const res = await call('days-to-sell', 'toronto.png');
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(renderEmbedChart).not.toHaveBeenCalled();
  });
});
