import { describe, it, expect } from 'vitest';
import { makeSystem, buyOrders } from './harness';

describe('smoke', () => {
  it('buy then stop is attached then reconcile opens a position', async () => {
    const s = makeSystem();
    s.feed.items = [s.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' })];
    const r = await s.tick();
    console.log(JSON.stringify(r.steps, null, 1), r.errors);
    expect(buyOrders(s).length).toBe(1);
    const r2 = await s.tick();
    const pos = await s.store.select('positions');
    console.log(pos, r2.errors);
    expect(pos.length).toBe(1);
    expect(pos[0].qty).toBeGreaterThan(0);
  });
});
