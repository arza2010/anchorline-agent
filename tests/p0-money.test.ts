import { beforeEach, describe, expect, it } from 'vitest';
import { assertPaperBroker, RefusedToRun } from '../src/core/guards';
import { sizeBuy } from '../src/core/limits';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import { computeSellBy } from '../src/core/rules';
import { TradingCalendar, etDate } from '../src/core/time';
import { saveSettings } from '../src/core/settingsStore';
import { __resetEmergency } from '../src/core/tick';
import { FaultStore, MemoryStore } from '../src/testing/fakes';
import { makeSystem, buyOrders, sellSubmits, type Sys } from './harness';
import { BrokerError } from '../src/core/types';

beforeEach(() => __resetEmergency());

/** Buy `ticker` through the real pipeline and reconcile it into a position. */
async function openPos(s: Sys, ticker = 'AAA', headline = `${ticker} Corporation wins large government contract`) {
  s.feed.items = [s.news({ ticker, headline })];
  await s.tick();
  await s.tick();
  const p = (await s.store.select('positions', { where: { symbol: ticker } as never }))[0];
  expect(p, 'position should exist after buy + reconcile').toBeTruthy();
  return p;
}
const acct = (o: object) => ({ accountNumber: 'PA1', equity: 100_000, cash: 100_000, buyingPower: 400_000, lastEquity: 100_000, ...o });
const noPending = { total: 0, bySymbol: new Map<string, number>() };

describe('P0 money and rules', () => {
  it('P0-MONEY-01 live Alpaca URL or live key refuses to run', async () => {
    for (const u of ['https://api.alpaca.markets', 'https://paper-api.alpaca.markets.evil.test', 'http://paper-api.alpaca.markets', 'https://u:p@paper-api.alpaca.markets', 'https://paper-api.alpaca.markets:8443', 'not a url', 'https://evil.test/paper-api.alpaca.markets']) {
      expect(() => assertPaperBroker(u), u).toThrow(RefusedToRun);
    }
    expect(() => assertPaperBroker('https://paper-api.alpaca.markets', 'AKLIVEKEY123')).toThrow(/LIVE/);
    expect(() => assertPaperBroker('https://paper-api.alpaca.markets', 'XYZ123')).toThrow(RefusedToRun);
    expect(() => assertPaperBroker('https://paper-api.alpaca.markets', 'PKPAPER123')).not.toThrow();
    // whole tick refuses: nothing is read or ordered
    const s = makeSystem();
    s.broker.baseUrl = 'https://api.alpaca.markets';
    s.feed.items = [s.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' })];
    const r = await s.tick();
    expect(r.refused).toMatch(/Refusing to run/);
    expect(s.broker.submitted).toHaveLength(0);
    // a live ACCOUNT behind a paper-looking URL is also refused
    const s2 = makeSystem();
    s2.broker.accountNumber = 'AB9999';
    s2.feed.items = [s2.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' })];
    const r2 = await s2.tick();
    expect(r2.ok).toBe(false);
    expect(s2.broker.submitted).toHaveLength(0);
  });

  it('P0-MONEY-02 cash just short of an order, pending orders included: no order', async () => {
    // $600 stock. cash 1100 minus pending 600 leaves 500: no whole share fits.
    const short = sizeBuy({ account: acct({ cash: 1100 }), positions: [], pending: { total: 600, bySymbol: new Map() }, symbol: 'X', price: 600, settings: DEFAULT_SETTINGS, trustMultiplier: 1 });
    expect(short.qty).toBe(0);
    // same cash, no pending: the share fits (so the pending order is what blocked it)
    expect(sizeBuy({ account: acct({ cash: 1100 }), positions: [], pending: noPending, symbol: 'X', price: 600, settings: DEFAULT_SETTINGS, trustMultiplier: 1 }).qty).toBe(1);
    // exactly enough passes, one dollar less does not
    expect(sizeBuy({ account: acct({ cash: 1210 }), positions: [], pending: { total: 600, bySymbol: new Map() }, symbol: 'X', price: 600, settings: DEFAULT_SETTINGS, trustMultiplier: 1 }).qty).toBe(1);
    expect(sizeBuy({ account: acct({ cash: 1202 }), positions: [], pending: { total: 600, bySymbol: new Map() }, symbol: 'X', price: 600, settings: DEFAULT_SETTINGS, trustMultiplier: 1 }).qty).toBe(0);
    // end to end: a huge open buy order that has not filled (halted stock) eats the cash headroom
    const s = makeSystem();
    s.world.halted.add('BBB'); s.broker.haltRejects = false;
    await s.broker.submitOrder({ clientOrderId: 'stuck-1', symbol: 'BBB', side: 'buy', qty: 1990, type: 'market', timeInForce: 'day' }); // $99,500 pending
    s.feed.items = [s.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' })];
    await s.tick();
    expect(buyOrders(s).filter((o) => o.symbol === 'AAA')).toHaveLength(0);
  });

  it('P0-MONEY-03 buying_power high but cash low: no order', async () => {
    const r = sizeBuy({ account: acct({ cash: 90, buyingPower: 400_000 }), positions: [], pending: noPending, symbol: 'X', price: 100, settings: DEFAULT_SETTINGS, trustMultiplier: 1 });
    expect(r.qty).toBe(0);
    expect(r.limitedBy).toBe('cash');
    // only cash counts: $300 cash buys 2 shares of $100 even though buying power is $400k
    expect(sizeBuy({ account: acct({ cash: 300, buyingPower: 400_000 }), positions: [], pending: noPending, symbol: 'X', price: 100, settings: DEFAULT_SETTINGS, trustMultiplier: 1 }).qty).toBe(2);
    // end to end: margin-funded account with almost no cash
    const s = makeSystem();
    s.broker.positions.set('BBB', { qty: 1000, cost: 50_000 }); s.broker.cash = 50;
    s.feed.items = [s.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' })];
    const before = (await s.broker.getAccount()).buyingPower;
    expect(before).toBeGreaterThan(100_000);
    await s.tick();
    expect(buyOrders(s).filter((o) => o.symbol === 'AAA')).toHaveLength(0);
  });

  it('P0-MONEY-04 holding rises past 9.5% of the account: trimmed back', async () => {
    const s = makeSystem();
    const p = await openPos(s);
    expect(p.entry_qty).toBe(139); // 7% of $100k at $50, one-half-percent slippage allowance
    s.world.setPrice('AAA', 72, { prevClose: 72 });
    const acct1 = await s.broker.getAccount();
    expect((139 * 72) / acct1.equity * 100).toBeGreaterThan(9.5);
    await s.tick();
    const after = await s.broker.getAccount();
    const held = s.broker.heldQty('AAA');
    expect(held).toBeLessThan(139);
    expect((held * 72) / after.equity * 100).toBeLessThanOrEqual(7.1);
    // the remaining shares are protected again
    const stops = s.broker.orders.filter((o) => o.type === 'stop' && ['accepted', 'partially_filled'].includes(o.status));
    expect(stops.reduce((a, o) => a + o.qty, 0)).toBe(held);
    expect((await s.store.select('positions'))[0].status).toBe('open');
  });

  it('P0-MONEY-05 two decisions on the same stock at once: combined exposure stays within the cap', async () => {
    const s = makeSystem();
    s.feed.items = [
      s.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' }),
      s.news({ ticker: 'AAA', headline: 'AAA Corporation announces breakthrough battery partnership with automaker' }),
    ];
    await s.tick();
    await s.tick();
    expect(buyOrders(s)).toHaveLength(1);
    const a = await s.broker.getAccount();
    expect((s.broker.heldQty('AAA') * 50) / a.equity * 100).toBeLessThanOrEqual(7);
  });

  it('P0-MONEY-06 two ticks at the same moment: one order', async () => {
    const s = makeSystem();
    s.feed.items = [s.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' })];
    const [a, b] = await Promise.all([s.tick(), s.tick()]);
    expect([a.skipped, b.skipped].filter(Boolean)).toEqual(['locked']);
    expect(buyOrders(s)).toHaveLength(1);
    // and even if the lock itself failed, the unique decision key and client_order_id stop a second buy
    class NoLockStore extends MemoryStore { async tryLock() { return true; } }
    const s2 = makeSystem();
    (s2.deps as { store: unknown }).store = new NoLockStore();
    s2.feed.items = [s2.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' })];
    await Promise.all([s2.tick(), s2.tick(), s2.tick()]);
    expect(buyOrders(s2)).toHaveLength(1);
  });

  it('P0-MONEY-07 crash after the order is sent but before it is saved: restart finds it, no duplicate', async () => {
    const s = makeSystem();
    const fs = new FaultStore(s.store);
    (s.deps as { store: unknown }).store = fs;
    s.broker.onSubmitted = () => { fs.dead = true; }; // process dies right after Alpaca accepted the order
    s.feed.items = [s.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' })];
    const r1 = await s.tick();
    expect(r1.ok).toBe(false);
    expect(buyOrders(s)).toHaveLength(1);
    // restart: lock from the dead process has to expire, then reconcile adopts the order
    fs.dead = false; s.broker.onSubmitted = null;
    s.world.advance(3 * 60_000);
    const r2 = await s.tick();
    expect(r2.ok).toBe(true);
    expect(buyOrders(s)).toHaveLength(1);
    expect(s.broker.submitted.filter((o) => o.side === 'buy')).toHaveLength(1);
    const pos = await s.store.select('positions');
    expect(pos).toHaveLength(1);
    expect(pos[0].qty).toBe(s.broker.heldQty('AAA'));
    // and a crash BEFORE the broker call: intent saved, nothing sent, never resent blindly
    const s2 = makeSystem();
    const fs2 = new FaultStore(s2.store);
    (s2.deps as { store: unknown }).store = fs2;
    fs2.crashOn('orders', 'insert', 1);
    s2.feed.items = [s2.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' })];
    await s2.tick(); await s2.tick(); await s2.tick();
    expect(buyOrders(s2).length).toBeLessThanOrEqual(1);
  });

  it('P0-MONEY-08a partial fill: state matches Alpaca and the stop covers what filled', async () => {
    const s = makeSystem();
    s.broker.partialFillFraction = 0.5; s.broker.holdRemainder = true;
    s.feed.items = [s.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' })];
    await s.tick();
    await s.tick();
    let p = (await s.store.select('positions'))[0];
    expect(p.qty).toBe(s.broker.heldQty('AAA'));
    expect(p.qty).toBeLessThan(139);
    expect(s.broker.orders.filter((o) => o.type === 'stop' && o.status === 'accepted').reduce((a, o) => a + o.qty, 0)).toBe(p.qty);
    s.broker.holdRemainder = false;
    await s.tick();
    p = (await s.store.select('positions'))[0];
    expect(p.qty).toBe(139);
    expect(p.entry_qty).toBe(139);
    expect(buyOrders(s)).toHaveLength(1);
    expect(s.broker.orders.filter((o) => o.type === 'stop' && ['accepted', 'partially_filled'].includes(o.status)).reduce((a, o) => a + o.qty, 0)).toBe(139);
  });

  it('P0-MONEY-08b rejection: recorded, not resent', async () => {
    const s = makeSystem();
    s.broker.rejectNext = 'order rejected by broker';
    s.feed.items = [s.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' })];
    await s.tick(); await s.tick(); await s.tick();
    expect(s.broker.submitted.filter((o) => o.side === 'buy')).toHaveLength(1);
    expect(buyOrders(s)).toHaveLength(0);
    const d = (await s.store.select('decisions'))[0];
    expect(d.outcome).toBe('rejected');
    expect(await s.store.select('positions')).toHaveLength(0);
  });

  it('P0-MONEY-08c timeout after the broker accepted: reconciled, never resent', async () => {
    const s = makeSystem();
    s.broker.failNext('submitOrder', 'timeout', { afterApply: true });
    s.feed.items = [s.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' })];
    await s.tick();
    expect(s.broker.submitted.filter((o) => o.side === 'buy')).toHaveLength(1);
    await s.tick(); await s.tick();
    expect(s.broker.submitted.filter((o) => o.side === 'buy')).toHaveLength(1);
    const pos = await s.store.select('positions');
    expect(pos).toHaveLength(1);
    expect(pos[0].qty).toBe(s.broker.heldQty('AAA'));
  });

  it('P0-MONEY-08d halted stock: buy refused and not resent; halted sell is retried and reported', async () => {
    const s = makeSystem();
    s.world.halted.add('AAA');
    s.feed.items = [s.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract' })];
    await s.tick(); await s.tick();
    expect(buyOrders(s)).toHaveLength(0);
    expect(s.broker.submitted.filter((o) => o.side === 'buy')).toHaveLength(1);
    // halted on the way out
    const s2 = makeSystem();
    await openPos(s2);
    s2.world.halted.add('AAA'); // halted on the sell-by day
    await s2.tickAtET('2026-12-15', '10:00');
    await s2.tickAtET('2026-12-15', '10:10');
    expect(s2.broker.heldQty('AAA')).toBeGreaterThan(0);
    const alerts = await s2.store.select('alerts');
    expect(alerts.some((a) => a.kind === 'exit failed')).toBe(true);
    // the shares are protected by a stop again while halted
    expect(s2.broker.orders.some((o) => o.type === 'stop' && o.status === 'accepted')).toBe(true);
    s2.world.halted.delete('AAA');
    await s2.tickAtET('2026-12-15', '10:20');
    expect(s2.broker.heldQty('AAA')).toBe(0);
    expect((await s2.store.select('positions'))[0].status).toBe('closed');
  });

  it('P0-MONEY-09 planned sell while a stop order holds the shares: stop cancelled, then sold, no short', async () => {
    for (const latency of [false, true]) {
      const s = makeSystem();
      const p = await openPos(s);
      s.broker.cancelLatency = latency;
      const stopsBefore = s.broker.orders.filter((o) => o.type === 'stop' && o.status === 'accepted');
      expect(stopsBefore).toHaveLength(1);
      await s.tickAtET('2026-12-15', '10:00');
      expect(s.broker.heldQty('AAA')).toBe(0);
      expect(s.broker.positions.size).toBe(0); // no short either
      expect(sellSubmits(s)).toHaveLength(1);
      expect(sellSubmits(s)[0].qty).toBe(p.entry_qty);
      expect(s.broker.orders.find((o) => o.id === stopsBefore[0].id)!.status).toBe('canceled');
      expect((await s.store.select('positions'))[0].status).toBe('closed');
    }
  });

  it('P0-MONEY-10 stop fires just before a planned sell: no second sell', async () => {
    const s = makeSystem();
    await openPos(s);
    s.broker.beforeCancel = () => { s.world.setPrice('AAA', 40, { prevClose: 50 }); }; // the stop triggers as we try to cancel it
    await s.tickAtET('2026-12-15', '10:00');
    expect(sellSubmits(s)).toHaveLength(0);
    expect(s.broker.positions.size).toBe(0);
    const p = (await s.store.select('positions'))[0];
    expect(p.status).toBe('closed');
    expect(['stop', 'gap']).toContain(p.exit_reason);
    expect(s.broker.orders.filter((o) => o.side === 'sell' && o.filledQty > 0)).toHaveLength(1);
  });

  it('P0-MONEY-11 third trading day with a weekend or holiday in between: sold in time', async () => {
    const s = makeSystem();
    const cal = new TradingCalendar(s.world.calendar('2026-12-01', '2027-01-15'));
    const set = (hold: number) => ({ ...DEFAULT_SETTINGS, holdTradingDays: hold, pilotEndDate: '2026-12-18', endDate: '2027-01-08' });
    expect(computeSellBy('2026-12-23', set(2), cal)).toBe('2026-12-24');
    expect(computeSellBy('2026-12-24', set(2), cal)).toBe('2026-12-28'); // Fri 25 closed + weekend
    expect(computeSellBy('2026-12-23', set(3), cal)).toBe('2026-12-28'); // third trading day
    expect(computeSellBy('2026-12-24', set(3), cal)).toBe('2026-12-29');
    expect(computeSellBy('2026-12-22', set(9), cal)).toBe('2026-12-24'); // never later than the third day, whatever is asked
    // end to end across the Christmas holiday
    const t = makeSystem();
    await t.tickAtET('2026-12-24', '09:00'); // start the day, nothing to do
    t.feed.items = [t.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract', publishedAt: '2026-12-24T12:00:00Z' })];
    await t.tickAtET('2026-12-24', '11:00');
    await t.tickAtET('2026-12-24', '11:10');
    expect(t.broker.heldQty('AAA')).toBeGreaterThan(0);
    await t.tickAtET('2026-12-25', '10:00'); // market closed
    expect(t.broker.heldQty('AAA')).toBeGreaterThan(0);
    await t.tickAtET('2026-12-26', '10:00');
    expect(t.broker.heldQty('AAA')).toBeGreaterThan(0);
    await t.tickAtET('2026-12-28', '10:00');
    expect(t.broker.heldQty('AAA')).toBe(0);
    expect((await t.store.select('positions'))[0].sell_by).toBe('2026-12-28');
  });

  it('P0-MONEY-12 18 December, 24 December early close, end date: correct closes at the correct times', async () => {
    // 18 December: positions closed before the close, no new buys
    const s = makeSystem();
    await saveSettings(s.store, { ...DEFAULT_SETTINGS, holdTradingDays: 3 }, { source: 'system', messageId: null, originalText: null, summary: 'hold 3', nowIso: s.world.now().toISOString() });
    s.at('2026-12-17', '10:00');
    s.feed.items = [s.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract', publishedAt: '2026-12-17T12:00:00Z' })];
    await s.tick(); await s.tick();
    expect((await s.store.select('positions'))[0].sell_by).toBe('2026-12-18'); // capped by the pilot end, though 3 days were allowed
    s.feed.items = [s.news({ ticker: 'BBB', headline: 'BBB Corporation signs multi-year supply agreement', publishedAt: '2026-12-18T12:00:00Z' })];
    await s.tickAtET('2026-12-18', '09:45');
    const sold = sellSubmits(s);
    expect(sold).toHaveLength(1);
    expect(s.broker.heldQty('AAA')).toBe(0);
    expect(s.world.now().getTime()).toBeLessThan(new Date(s.world.session('2026-12-18').close).getTime() - 30 * 60_000);
    await s.tickAtET('2026-12-18', '11:00');
    expect(buyOrders(s).filter((o) => o.symbol === 'BBB')).toHaveLength(0); // closing day: no new buys
    s.feed.items = [s.news({ ticker: 'BBB', headline: 'BBB Corporation reports surprise profit and raises guidance', publishedAt: '2026-12-21T13:00:00Z' })];
    await s.tickAtET('2026-12-21', '10:00'); // after the pilot, normal trading resumes
    expect(buyOrders(s).filter((o) => o.symbol === 'BBB').length).toBe(1);
    // 24 December closes at 13:00 ET (18:00Z): no buys in the last 30 minutes, exits still run
    expect(s.world.session('2026-12-24').close).toBe('2026-12-24T18:00:00.000Z');
    const e = makeSystem();
    e.feed.items = [e.news({ ticker: 'CCC', headline: 'CCC Corporation unveils record quarterly orders', publishedAt: '2026-12-24T12:00:00Z' })];
    const late = await e.tickAtET('2026-12-24', '12:40');
    expect((late.steps.buys as { blocked: string[] }).blocked.join()).toMatch(/too close to the market close/);
    expect(buyOrders(e)).toHaveLength(0);
    await e.tickAtET('2026-12-24', '12:20');
    expect(buyOrders(e)).toHaveLength(1);
    // end date: everything closed on 31 December, buying stopped afterwards
    const z = makeSystem();
    await saveSettings(z.store, { ...DEFAULT_SETTINGS, holdTradingDays: 3 }, { source: 'system', messageId: null, originalText: null, summary: 'hold 3', nowIso: z.world.now().toISOString() });
    z.at('2026-12-30', '10:00');
    z.feed.items = [z.news({ ticker: 'AAA', headline: 'AAA Corporation wins large government contract', publishedAt: '2026-12-30T12:00:00Z' })];
    await z.tick(); await z.tick();
    expect((await z.store.select('positions'))[0].sell_by).toBe('2026-12-31');
    await z.tickAtET('2026-12-31', '09:50');
    expect(z.broker.heldQty('AAA')).toBe(0);
    z.feed.items = [z.news({ ticker: 'DDD', headline: 'DDD Corporation lands landmark licensing deal', publishedAt: '2027-01-04T12:00:00Z' })];
    const after = await z.tickAtET('2027-01-04', '10:30');
    expect((after.steps.buys as { blocked: string[] }).blocked.join()).toMatch(/end date has passed/);
    expect(buyOrders(z).filter((o) => o.symbol === 'DDD')).toHaveLength(0);
  });

  it('P0-MONEY-13 price gaps far below the stop overnight: exits and records the real loss', async () => {
    const s = makeSystem();
    const p = await openPos(s);
    s.world.setPrice('AAA', 35, { prevClose: 50 }); // overnight gap, stop was ~48
    await s.tickAtET('2026-12-15', '09:45');
    expect(s.broker.heldQty('AAA')).toBe(0);
    const c = (await s.store.select('positions'))[0];
    expect(c.status).toBe('closed');
    expect(c.exit_reason).toBe('gap');
    expect(c.exit_price).toBeCloseTo(35, 5);
    expect(c.realized_pnl).toBeCloseTo((35 - c.entry_price) * p.entry_qty, 2);
    expect(c.return_pct).toBeLessThan(-29);
  });
});
void BrokerError; void etDate;
