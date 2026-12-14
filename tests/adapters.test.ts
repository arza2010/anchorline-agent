import { afterEach, describe, expect, it, vi } from 'vitest';
import { AlpacaBroker } from '../src/adapters/alpaca';

afterEach(() => vi.unstubAllGlobals());
const reply = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });

describe('adapters (fake HTTP)', () => {
  it('ADAPTER-01 snapshot asks for bars with an explicit start date, and returns null when there is no volume data', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      urls.push(u);
      if (u.includes('/snapshot')) return reply({ latestTrade: { p: 50 }, prevDailyBar: { c: 49 } });
      return reply({ bars: null });
    });
    const b = new AlpacaBroker('https://paper-api.alpaca.markets', 'PKTEST123456789012', 's');
    expect(await b.getSnapshot('AAA')).toBeNull(); // unknown volume: never passes the filter
    expect(urls.find((u) => u.includes('/bars'))).toMatch(/start=\d{4}-\d{2}-\d{2}/);
  });
  it('ADAPTER-02 average volume is the mean of the daily bars', async () => {
    vi.stubGlobal('fetch', async (u: string) => (u.includes('/snapshot') ? reply({ latestTrade: { p: 50 }, prevDailyBar: { c: 49 } }) : reply({ bars: [{ v: 2_000_000 }, { v: 4_000_000 }] })));
    const b = new AlpacaBroker('https://paper-api.alpaca.markets', 'PKTEST123456789012', 's');
    expect((await b.getSnapshot('AAA'))!.avgDailyVolume).toBe(3_000_000);
  });
});
