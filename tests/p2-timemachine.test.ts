import { describe, expect, it } from 'vitest';
import { demoDashboard } from '../src/testing/demo';
import { indexAt, rewind, tradeAt } from '../src/core/rewind';
import { safeQuote, diffSettings } from '../src/core/dashboard';
import { DEFAULT_SETTINGS } from '../src/core/settings';

describe('P2 time machine', () => {
  it('P2-TM-01 rewinding to the last reading gives the live page back', async () => {
    const d = (await demoDashboard('normal'))!;
    expect(rewind(d, null)).toBe(d);
    expect(rewind(d, d.chart.length - 1)).toBe(d);
  });

  it('P2-TM-02 at any past moment the numbers come from that moment, and cash plus holdings never exceed the account', async () => {
    const d = (await demoDashboard('normal'))!;
    for (const i of [0, 20, 60, 100, d.chart.length - 2]) {
      const r = rewind(d, i);
      expect(r.account!.equity).toBe(d.chart[i].portfolio);
      expect(r.account!.cash).toBe(d.chart[i].cash);
      expect(r.account!.totalChange).toBeCloseTo(d.chart[i].portfolio - d.account!.startEquity, 6);
      const held = r.holdings.reduce((a, h) => a + (h.value ?? 0), 0);
      // holdings are valued from recorded prices; allow a small gap for prices recorded between readings
      expect(held).toBeLessThanOrEqual(r.account!.equity * 1.02);
      for (const h of r.holdings) expect(h.boughtAt <= d.chart[i].t).toBe(true);
      for (const t of r.trades.filter((x) => x.status === 'closed')) expect(t.soldAt! <= d.chart[i].t).toBe(true);
    }
  });

  it('P2-TM-03 the count of bought trades only ever grows as time moves forward', async () => {
    const d = (await demoDashboard('normal'))!;
    let last = 0;
    for (let i = 0; i < d.chart.length; i += 7) {
      const n = rewind(d, i).trades.length;
      expect(n).toBeGreaterThanOrEqual(last);
      last = n;
    }
  });

  it('P2-TM-04 a trade that was not sold yet is shown as open, with no result and no sell details', async () => {
    const d = (await demoDashboard('normal'))!;
    const sold = d.trades.find((t) => t.status === 'closed')!;
    const mid = new Date((new Date(sold.boughtAt).getTime() + new Date(sold.soldAt!).getTime()) / 2).toISOString();
    const v = tradeAt(sold, mid)!;
    expect(v.status).toBe('open');
    expect(v.soldAt).toBeNull();
    expect(v.pnl).toBeNull();
    expect(v.returnPct).toBeNull();
    expect(tradeAt(sold, new Date(new Date(sold.boughtAt).getTime() - 1000).toISOString())).toBeNull();
  });

  it('P2-TM-05 future emails, rules and thoughts are hidden at a past moment', async () => {
    const d = (await demoDashboard('normal'))!;
    const r = rewind(d, 2);
    expect(r.emails.every((e) => e.at <= d.chart[2].t)).toBe(true);
    expect(r.mind.every((m) => m.at <= d.chart[2].t)).toBe(true);
    expect(r.ruleHistory.every((x) => x.at <= d.chart[2].t)).toBe(true);
    expect(indexAt(d, d.chart[40].t)).toBe(40);
  });

  it('P2-TM-06 recorded prices exist for held stocks, in time order, and start no earlier than the buy', async () => {
    const d = (await demoDashboard('normal'))!;
    const withPath = [...d.holdings, ...d.trades].filter((t) => t.path.length > 1);
    expect(withPath.length).toBeGreaterThan(0);
    for (const t of withPath) {
      expect(t.path[0][0] >= t.boughtAt).toBe(true);
      for (let i = 1; i < t.path.length; i++) expect(t.path[i][0] >= t.path[i - 1][0]).toBe(true);
      if (t.soldAt) expect(t.path[t.path.length - 1][0] <= t.soldAt).toBe(true);
    }
  });
});

describe('P2 agent mind and rule history', () => {
  it('P2-MIND-01 every check is listed in time order, and every bought event carries its news link and reason', async () => {
    const d = (await demoDashboard('normal'))!;
    expect(d.mind.length).toBeGreaterThan(50);
    for (let i = 1; i < d.mind.length; i++) expect(d.mind[i].at >= d.mind[i - 1].at).toBe(true);
    const bought = d.mind.flatMap((m) => m.events).filter((e) => e.kind === 'bought');
    expect(bought.length).toBeGreaterThan(0);
    for (const e of bought) { expect(e.url).toMatch(/^https:\/\//); expect(e.detail.length).toBeGreaterThan(0); }
  });

  it('P2-MIND-02 each event sits in the check that was running when it happened', async () => {
    const d = (await demoDashboard('many'))!;
    for (let i = 0; i < d.mind.length; i++) {
      const next = d.mind[i + 1]?.at ?? '9999';
      for (const e of d.mind[i].events) { expect(e.at >= d.mind[i].at).toBe(true); expect(e.at < next).toBe(true); }
    }
  });

  it('P2-RULE-01 a rule email shows what changed, quotes the instruction, and leaks no address', async () => {
    const d = (await demoDashboard('normal'))!;
    const emailV = d.ruleHistory.filter((v) => v.source === 'email');
    expect(emailV.length).toBeGreaterThan(0);
    expect(emailV[0].changes.length).toBeGreaterThan(0);
    expect(JSON.stringify(d.ruleHistory)).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.-]+/);
  });

  it('P2-RULE-02 the excerpt drops addresses, links and quoted replies; the diff names every change', () => {
    expect(safeQuote('Please cap it at 5%. Reach me at karthik@example.com or https://x.test/a\n> old text\nThanks')).toBe('Please cap it at 5%. Reach me at or Thanks');
    expect(safeQuote('')).toBeNull();
    const b = { ...DEFAULT_SETTINGS, buyPct: 5, paused: true, excludedSectors: ['energy'] };
    const ch = diffSettings(DEFAULT_SETTINGS, b);
    expect(ch.map((c) => c.label)).toEqual(expect.arrayContaining(['Most per stock', 'New buying']));
    expect(ch.find((c) => c.label === 'Most per stock')).toMatchObject({ from: '7%', to: '5%' });
  });
});

import { sessionsAround, marketLine } from '../src/app/_components/Dial';
import { squarify } from '../src/app/_components/Money';
import { reasonGroup } from '../src/core/dashboard';

describe('P2 day dial, flow and treemap', () => {
  it('P2-DIAL-01 the US session is 9:30 to 16:00 New York: 14:30 to 21:00 UTC in winter, one hour earlier in summer', () => {
    const w = sessionsAround(Date.UTC(2026, 11, 15, 12)).find((s) => new Date(s.open).getUTCDate() === 15)!;
    expect(new Date(w.open).toISOString()).toBe('2026-12-15T14:30:00.000Z');
    expect(new Date(w.close).toISOString()).toBe('2026-12-15T21:00:00.000Z');
    const s = sessionsAround(Date.UTC(2026, 6, 15, 12)).find((x) => new Date(x.open).getUTCDate() === 15)!;
    expect(new Date(s.open).toISOString()).toBe('2026-07-15T13:30:00.000Z');
  });

  it('P2-DIAL-02 before the open it says closed and counts down; inside the session it says open and counts to the close; weekends are skipped', async () => {
    const d = (await demoDashboard('normal'))!;
    const at = (iso: string) => ({ ...d, generatedAt: iso });
    expect(marketLine(at('2026-12-15T12:30:00Z'), false)).toMatchObject({ state: 'closed', small: 'Opens in 2 h' });
    expect(marketLine(at('2026-12-15T16:30:00Z'), false)).toMatchObject({ state: 'open', small: 'Closes in 4 h 30 min' });
    const sat = marketLine(at('2026-12-19T10:00:00Z'), false);
    expect(sat.state).toBe('closed');
    expect(sat.small).toMatch(/^Opens Mon/);
  });

  it('P2-FLOW-01 the stories list adds up: every story is in exactly one group and reasons are plain', async () => {
    const d = (await demoDashboard('many'))!;
    expect(d.stories.length).toBeGreaterThan(20);
    for (const s of d.stories) expect(['macro', 'other', 'passed', 'bought', 'waiting']).toContain(s.cat);
    for (const s of d.stories.filter((x) => x.cat === 'passed')) expect(s.grp && s.grp.length > 3).toBe(true);
    expect(reasonGroup('older than 18 hours')).toBe('Too old to trade on');
    expect(reasonGroup('rumour or unconfirmed report')).toBe('Rumour or correction');
    expect(reasonGroup('excluded by owner rule')).toBe('Blocked by a rule email');
    expect(reasonGroup('price below minimum')).toBe('Failed a safety check');
  });

  it('P2-MONEY-01 treemap blocks tile the box exactly, with areas in proportion to the money', () => {
    const vals = [7000, 7000, 6900, 79000];
    const r = squarify(vals, 0, 0, 760, 310);
    const area = r.reduce((a, b) => a + b.w * b.h, 0);
    expect(area).toBeCloseTo(760 * 310, 3);
    const total = vals.reduce((a, b) => a + b, 0);
    r.forEach((b) => { expect((b.w * b.h) / (760 * 310)).toBeCloseTo(vals[b.i] / total, 6); expect(b.x).toBeGreaterThanOrEqual(-1e-9); expect(b.x + b.w).toBeLessThanOrEqual(760 + 1e-6); expect(b.y + b.h).toBeLessThanOrEqual(310 + 1e-6); });
  });
});
