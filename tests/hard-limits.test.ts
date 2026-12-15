import { beforeEach, describe, expect, it } from 'vitest';
import { makeSystem, buyOrders, sellSubmits, pilotMail, PILOT, OWNER, type Sys } from './harness';
import { sizeBuy } from '../src/core/limits';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import { nextTrust, TRUST_MAX, TRUST_MIN } from '../src/core/trust';
import { __resetEmergency } from '../src/core/tick';
import { FaultStore } from '../src/testing/fakes';
import { MAX_ENTRIES_PER_DAY, MAX_ENTRIES_PER_TICK } from '../src/core/buyer';

beforeEach(() => __resetEmergency());
const HEAD = 'AAA Corporation wins large government contract';
const one = (s: Sys, t = 'AAA', h = `${t} Corporation wins large government contract`) => { s.feed.items = [s.news({ ticker: t, headline: h })]; };
async function openPos(s: Sys, ticker = 'AAA') { one(s, ticker); await s.tick(); await s.tick(); return (await s.store.select('positions', { where: { symbol: ticker } as never }))[0]; }

describe('Hard limits that are in the spec but not in the plan table', () => {
  it('LIMIT-01 every buy carries a protective stop 4% below the price', async () => {
    const s = makeSystem();
    one(s);
    await s.tick();
    const req = s.broker.submitted[0];
    expect(req.stopLoss!.stopPrice).toBe(48);
    expect(req.timeInForce).toBe('gtc'); // a day-order stop would vanish at the close
    expect(req.qty).toBe(139);
  });

  it('LIMIT-02 equity down 3% on the day: no new buys, exits still run', async () => {
    const s = makeSystem();
    await openPos(s);
    s.broker.lastEquity = (await s.broker.getAccount()).equity / 0.96; // account is 4% below yesterday's close
    s.feed.items = [s.news({ ticker: 'BBB', headline: 'BBB Corporation unveils record quarterly orders' })];
    const r = await s.tick();
    expect(buyOrders(s).filter((o) => o.symbol === 'BBB')).toHaveLength(0);
    expect((r.steps.buys as { blocked: string[] }).blocked.join()).toMatch(/down 3%/);
    s.at('2026-12-15', '10:00');
    await s.tick();
    expect(s.broker.heldQty('AAA')).toBe(0); // the due exit ran anyway
  });

  it('LIMIT-03 a stock that already moved more than 8% today is skipped', async () => {
    let s = makeSystem();
    s.world.setPrice('AAA', 55.5, { prevClose: 50 }); // +11%
    one(s); await s.tick();
    expect(buyOrders(s)).toHaveLength(0);
    expect((await s.store.select('news_items'))[0].skip_reason).toMatch(/already moved 11\.0%/);
    s = makeSystem();
    s.world.setPrice('AAA', 46, { prevClose: 50 }); // -8% is not "more than 8%"... -8.0 exactly is allowed, -9 is not
    one(s); await s.tick();
    expect(buyOrders(s)).toHaveLength(1);
    s = makeSystem();
    s.world.setPrice('AAA', 45, { prevClose: 50 }); // -10%
    one(s); await s.tick();
    expect(buyOrders(s)).toHaveLength(0);
  });

  it('LIMIT-04 universe: price above $10, volume above 1M, plain common stock only', async () => {
    const cases: [string, (s: Sys) => void][] = [
      ['price $9.50', (s) => s.world.setPrice('AAA', 9.5, { prevClose: 9.5 })],
      ['price exactly $10', (s) => s.world.setPrice('AAA', 10, { prevClose: 10 })],
      ['volume 900k', (s) => s.world.setPrice('AAA', 50, { avgVol: 900_000 })],
      ['volume exactly 1M', (s) => s.world.setPrice('AAA', 50, { avgVol: 1_000_000 })],
      ['leveraged ETF name', (s) => s.broker.assets.set('AAA', { symbol: 'AAA', name: 'ProShares UltraPro QQQ', tradable: true, assetClass: 'us_equity', exchange: 'NASDAQ' })],
      ['inverse fund name', (s) => s.broker.assets.set('AAA', { symbol: 'AAA', name: 'Direxion Daily Bear 3X Shares', tradable: true, assetClass: 'us_equity', exchange: 'NYSE' })],
      ['crypto asset', (s) => s.broker.assets.set('AAA', { symbol: 'AAA', name: 'AAA Coin', tradable: true, assetClass: 'crypto', exchange: 'CRYPTO' })],
      ['OTC', (s) => s.broker.assets.set('AAA', { symbol: 'AAA', name: 'AAA Corporation', tradable: true, assetClass: 'us_equity', exchange: 'OTC' })],
      ['not tradable', (s) => s.broker.assets.set('AAA', { symbol: 'AAA', name: 'AAA Corporation', tradable: false, assetClass: 'us_equity', exchange: 'NASDAQ' })],
    ];
    for (const [name, setup] of cases) {
      const s = makeSystem();
      setup(s); one(s); await s.tick();
      expect(buyOrders(s), name).toHaveLength(0);
    }
    const ok = makeSystem(); ok.world.setPrice('AAA', 10.01, { avgVol: 1_000_001, prevClose: 10.01 }); one(ok); await ok.tick();
    expect(buyOrders(ok)).toHaveLength(1);
  });

  it('LIMIT-05 no buys in the first 15 minutes after the open', async () => {
    const s = makeSystem();
    one(s);
    const early = await s.tickAtET('2026-12-14', '09:40');
    expect(buyOrders(s)).toHaveLength(0);
    expect((early.steps.buys as { blocked: string[] }).blocked.join()).toMatch(/first 15 minutes/);
    await s.tickAtET('2026-12-14', '09:46');
    expect(buyOrders(s)).toHaveLength(1);
  });

  it('LIMIT-06 total invested never above its cap (75% by default, 90% at most), and per-stock never above 9% at most (7% by default)', () => {
    const acct = { accountNumber: 'PA1', equity: 100_000, cash: 30_000, buyingPower: 1e6, lastEquity: 100_000 };
    const pos = (v: number) => [{ symbol: 'ZZZ', qty: 1, avgEntryPrice: v, marketValue: v, currentPrice: v }];
    // 72% already invested: only 3% (not 7%) may be added
    const r = sizeBuy({ account: acct, positions: pos(72_000), pending: { total: 0, bySymbol: new Map() }, symbol: 'X', price: 50, settings: DEFAULT_SETTINGS, trustMultiplier: 1 });
    expect(r.limitedBy).toBe('invested_cap');
    expect(r.notional).toBeLessThanOrEqual(3_000);
    // pending buys count as invested
    const p = sizeBuy({ account: acct, positions: pos(60_000), pending: { total: 15_000, bySymbol: new Map() }, symbol: 'X', price: 50, settings: DEFAULT_SETTINGS, trustMultiplier: 1 });
    expect(p.qty).toBe(0);
    // the default stays 7%; an email may raise it to 9% at most, and the cap math never exceeds 9% even with a 10% setting injected
    const dflt = sizeBuy({ account: { ...acct, cash: 100_000 }, positions: [], pending: { total: 0, bySymbol: new Map() }, symbol: 'X', price: 50, settings: DEFAULT_SETTINGS, trustMultiplier: 1 });
    expect(dflt.notional).toBeLessThanOrEqual(7_000);
    const big = sizeBuy({ account: { ...acct, cash: 100_000 }, positions: [], pending: { total: 0, bySymbol: new Map() }, symbol: 'X', price: 50, settings: { ...DEFAULT_SETTINGS, buyPct: 10 }, trustMultiplier: 1 });
    expect(big.notional).toBeLessThanOrEqual(9_000);
    expect(big.notional).toBeGreaterThan(dflt.notional);
    // low-trust sources get smaller positions
    const low = sizeBuy({ account: { ...acct, cash: 100_000 }, positions: [], pending: { total: 0, bySymbol: new Map() }, symbol: 'X', price: 50, settings: DEFAULT_SETTINGS, trustMultiplier: 0.4 });
    expect(low.notional).toBeLessThan(big.notional);
  });

  it('LIMIT-07 entry caps: at most 3 per tick and 8 per day (quality over quantity)', async () => {
    const s = makeSystem({ tickers: ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF', 'GGG', 'HHH', 'III', 'JJJ'] });
    const names = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF', 'GGG', 'HHH', 'III', 'JJJ'];
    s.feed.items = names.map((t, i) => s.news({ ticker: t, headline: `${t} Corporation announces ${['record orders', 'major partnership', 'new drug approval', 'big buyback', 'strong guidance', 'chip breakthrough', 'defence contract', 'merger completion', 'patent win', 'upgrade'][i]}` }));
    await s.tick();
    expect(buyOrders(s)).toHaveLength(MAX_ENTRIES_PER_TICK);
    for (let i = 0; i < 6; i++) { s.world.advance(10 * 60_000); await s.tick(); }
    expect(buyOrders(s).length).toBeLessThanOrEqual(MAX_ENTRIES_PER_DAY);
    const a = await s.broker.getAccount();
    const invested = [...s.broker.positions].reduce((x, [sym, p]) => x + p.qty * 50, 0);
    expect(invested / a.equity * 100).toBeLessThanOrEqual(75);
  });

  it('LIMIT-08 trust: small steps, clamped 0.1 to 0.9, every change logged with the trade count', async () => {
    expect(nextTrust(0.5, 6, 1).score).toBeGreaterThan(0.5);
    expect(nextTrust(0.5, 6, 1).score - 0.5).toBeLessThanOrEqual(0.03 + 1e-9);
    expect(nextTrust(0.5, -6, 1).score).toBeLessThan(0.5);
    expect(nextTrust(0.5, 1, 0.9).score).toBe(0.5); // within 0.25 points of SPY: no change
    expect(nextTrust(0.89, 20, 0).score).toBe(TRUST_MAX);
    expect(nextTrust(0.11, -20, 0).score).toBe(TRUST_MIN);
    // end to end: a winning trade that beats SPY raises the source, a loser lowers a different one
    const s = makeSystem();
    const p = await openPos(s);
    s.world.setPrice('AAA', 55, { prevClose: 55 }); // +10% while SPY is flat
    s.at('2026-12-15', '10:00');
    await s.tick();
    const t = await s.store.get('trust', { source_key: 'alpaca:benzinga' });
    expect(t!.score).toBeGreaterThan(0.5);
    expect(t!.trades).toBe(1);
    const log = await s.store.select('trust_log');
    expect(log).toHaveLength(1);
    expect(log[0].reason).toMatch(/beat SPY/);
    expect(log[0].position_id).toBe(p.id);
    // closing is processed once: another tick changes nothing
    await s.tick();
    expect((await s.store.get('trust', { source_key: 'alpaca:benzinga' }))!.trades).toBe(1);
  });

  it('LIMIT-09 invariants: an unknown holding or a short stops new buys and alerts the owner', async () => {
    const s = makeSystem();
    s.broker.positions.set('EEE', { qty: 10, cost: 500 }); // not bought by the agent
    one(s);
    await s.tick(); await s.tick();
    expect(buyOrders(s)).toHaveLength(0);
    expect(s.mail.to(OWNER).some((m) => /rule breach/.test(m.subject))).toBe(true);
    const t = makeSystem();
    t.broker.positions.set('EEE', { qty: -10, cost: -500 });
    one(t);
    await t.tick();
    expect(buyOrders(t)).toHaveLength(0);
    expect((await t.store.select('alerts')).some((a) => /Short position/.test(a.message))).toBe(true);
  });

  it('LIMIT-10 test mode: every email goes to the owner, never to the pilot address; banner shown', async () => {
    const s = makeSystem({ env: { testMode: true } });
    s.mail.deliver(pilotMail('No energy stocks.'));
    await s.tick();
    expect(s.mail.sent.length).toBeGreaterThan(0);
    expect(s.mail.sent.every((m) => m.to === OWNER)).toBe(true);
    expect(s.mail.sent.every((m) => m.subject.startsWith('[TEST]'))).toBe(true);
    expect(s.mail.sent.some((m) => /TEST MODE/.test(m.text))).toBe(true);
    expect(s.mail.sent.some((m) => m.to === PILOT)).toBe(false);
  });

  it('LIMIT-11 orders off: the whole pipeline runs but nothing is ever sent to the broker', async () => {
    const s = makeSystem({ env: { ordersEnabled: false } });
    one(s);
    await s.tick(); await s.tick();
    expect(s.broker.submitted).toHaveLength(0);
    const d = (await s.store.select('decisions'))[0];
    expect(d.outcome).toBe('dry_run');
    expect(d.news_url).toBeTruthy();
    expect(await s.store.select('positions')).toHaveLength(0);
  });

  it('LIMIT-12 a slow tick stops starting new work near its time budget and the next tick finishes it', async () => {
    const s = makeSystem({ env: { tickBudgetMs: 60_000 } });
    s.broker.latencyMs = 8_000; // every broker read costs 8 seconds
    s.feed.items = ['AAA', 'BBB', 'CCC'].map((t, i) => s.news({ ticker: t, headline: `${t} Corporation announces ${['record orders', 'major partnership', 'new drug approval'][i]}` }));
    const r1 = await s.tick();
    expect(r1.ok).toBe(true);
    expect(r1.durationMs).toBeLessThan(60_000 + 25_000); // budget plus at most the step in flight
    expect(buyOrders(s).length).toBeLessThan(3);
    expect(JSON.stringify(r1.steps)).toMatch(/out of time/);
    const first = buyOrders(s).length;
    s.broker.latencyMs = 0;
    await s.tick(); await s.tick();
    expect(buyOrders(s).length).toBe(3); // resumed on the next tick, no duplicates
    expect(first).toBeLessThan(3);
  });

  it('LIMIT-13 a missed day: due exits are caught up first, before mail, news and buys', async () => {
    const s = makeSystem();
    await openPos(s);
    s.feed.items = [s.news({ ticker: 'BBB', headline: 'BBB Corporation unveils record quarterly orders', publishedAt: '2026-12-17T13:00:00Z' })];
    const r = await s.tickAtET('2026-12-17', '10:00'); // no ticks on Tue 15 or Wed 16
    expect(s.broker.heldQty('AAA')).toBe(0);
    const keys = Object.keys(r.steps);
    expect(keys.indexOf('exits')).toBeLessThan(keys.indexOf('inbox'));
    expect(keys.indexOf('inbox')).toBeLessThan(keys.indexOf('buys'));
    expect(await s.store.select('positions')).toHaveLength(1);
    expect((await s.store.select('positions'))[0].status).toBe('closed'); // caught up before the day-4 limit could matter
  });

  it('LIMIT-14 email send failures retry on later ticks and never send the same report twice', async () => {
    const s = makeSystem(); // 20:30 IST: the daily report is due
    s.mail.failSends = 4; // two ticks of failures; each tick tries the pilot report and the owner copy
    await s.tick();
    expect(s.mail.sent.filter((m) => m.subject.includes('daily report') && m.to === PILOT)).toHaveLength(0);
    await s.tick();
    expect(s.mail.sent.filter((m) => m.subject.includes('daily report') && m.to === PILOT)).toHaveLength(0);
    await s.tick(); await s.tick(); await s.tick();
    expect(s.mail.sent.filter((m) => m.subject.includes('daily report') && m.to === PILOT)).toHaveLength(1);
    // crash after SMTP accepted but before we marked it sent: found in Sent, not resent
    const t = makeSystem();
    const fs = new FaultStore(t.store);
    (t.deps as { store: unknown }).store = fs;
    fs.crashOn('outbox', 'update', 2); // 1st update = "sending", 2nd = "sent"
    await t.tick();
    expect(t.mail.sent.filter((m) => m.subject.includes('daily report') && m.to === PILOT)).toHaveLength(1);
    t.world.advance(3 * 60_000);
    await t.tick(); await t.tick();
    expect(t.mail.sent.filter((m) => m.subject.includes('daily report') && m.to === PILOT)).toHaveLength(1);
  });
  it('LIMIT-15 one open position per stock: a second story on a held stock never adds to it, even when the first buy was small', async () => {
    const s = makeSystem();
    await s.store.upsert('trust', { source_key: 'alpaca:benzinga', score: 0.2, trades: 6, updated_at: s.world.now().toISOString() }); // low trust: first buy ends well under the 7% cap
    one(s, 'AAA', 'AAA Corporation wins large government contract');
    await s.tick(); await s.tick();
    expect(buyOrders(s)).toHaveLength(1);
    const held = s.broker.heldQty('AAA');
    expect((held * 50) / (await s.broker.getAccount()).equity * 100).toBeLessThan(4);
    // trust rises, so the per-stock cap would now leave room to add: it must still not add
    await s.store.upsert('trust', { source_key: 'alpaca:benzinga', score: 0.5, trades: 7, updated_at: s.world.now().toISOString() });
    one(s, 'AAA', 'AAA Corporation announces breakthrough battery partnership with automaker');
    await s.tick(); await s.tick();
    expect(buyOrders(s)).toHaveLength(1);
    expect(s.broker.heldQty('AAA')).toBe(held);
    expect((await s.store.select('positions', { where: { symbol: 'AAA' } as never })).filter((p) => p.status === 'open')).toHaveLength(1);
  });
});
void HEAD; void sellSubmits;
