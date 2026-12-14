// Seeded multi-day simulation on the fake world. Used by scripts/rehearsal.ts and by the dashboard demo states.
import { FakeBroker, FakeFeed, FakeLinks, FakeMailbox, FakeModel, FakeWorld, MemoryStore, testEnv } from './fakes';
import type { Deps, RawMail } from '../core/interfaces';
import type { NewsItem } from '../core/types';
import { runTick } from '../core/tick';
import { TradingCalendar, addDays, etDate, etWallToInstant } from '../core/time';
import { HARD } from '../core/settings';

function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

export interface ScenarioOpts {
  start?: string; end?: string; seed?: number; newsPerDay?: number; drift?: number; vol?: number;
  mail?: boolean; tickMinutes?: number; testMode?: boolean; ordersEnabled?: boolean;
  /** Stop early (for empty / partial demo states). */
  stopAfter?: string;
}
export interface ScenarioResult { deps: Deps; world: FakeWorld; broker: FakeBroker; store: MemoryStore; mail: FakeMailbox; violations: string[]; ticks: number; failedTicks: number; log: string[] }

const TICKERS = ['AAPX', 'BNKR', 'CRWD', 'DRUG', 'ENRG', 'FOOD', 'GRID', 'HOME', 'INDY', 'JETS', 'KART', 'LABS', 'MEDX', 'NETS', 'OPTX', 'PAYS', 'QUAD', 'RAIL', 'SOLR', 'TECX'];
const EVENTS = ['wins a large government contract', 'raises full-year guidance', 'announces a major partnership', 'receives regulatory approval', 'reports record quarterly orders', 'launches a new product line', 'completes an acquisition', 'announces a share buyback', 'signs a multi-year supply agreement', 'beats earnings expectations'];
const SECT = ['technology', 'healthcare', 'financials', 'energy', 'consumer_discretionary', 'industrials', 'utilities'];
const PUBS: [string, string, string][] = [['alpaca:benzinga', 'Benzinga', 'alpaca'], ['alpaca:reuters', 'Reuters', 'alpaca'], ['sec:edgar', 'SEC EDGAR', 'sec']];

export async function runScenario(o: ScenarioOpts = {}): Promise<ScenarioResult> {
  const start = o.start ?? '2026-12-14', end = o.end ?? '2026-12-31';
  const r = rng(o.seed ?? 7);
  const world = new FakeWorld(etWallToInstant(start, '08:00').toISOString());
  const broker = new FakeBroker(world, 100_000);
  const model = new FakeModel();
  const feed = new FakeFeed('alpaca', 'company');
  const mail = new FakeMailbox();
  const store = new MemoryStore();
  const deps: Deps = { clock: world, broker, model, feeds: [feed], links: new FakeLinks(), mail, store, env: testEnv({ testMode: o.testMode ?? false, ordersEnabled: o.ordersEnabled ?? true }) };
  world.setPrice('SPY', 500);
  for (const t of TICKERS) world.setPrice(t, 20 + Math.floor(r() * 180), { avgVol: 2_000_000 + Math.floor(r() * 8_000_000) });
  for (const [t, p] of world.prices) p.prevClose = p.price;
  model.handler = (req) => {
    if (req.purpose === 'rulecheck') return JSON.stringify({ violates: false, which: null, why: 'ok' });
    if (req.purpose === 'email') return JSON.stringify({ classification: 'noise', changes: [], ambiguous: null, cannot: [], summary: 'noise' });
    const c = JSON.parse(req.user).candidate;
    const q = r();
    if (q < 0.18) return JSON.stringify({ action: 'skip', ticker: c.ticker, confidence: 0.4, sector: 'other', reason: 'Routine news, already priced in, not a strong reason to buy.', rumour: false, correction: false });
    return JSON.stringify({ action: 'buy', ticker: c.ticker, confidence: 0.66 + r() * 0.3, sector: SECT[Math.floor(r() * SECT.length)], reason: `${c.headline.slice(0, 120)}: company-specific, confirmed and likely to lift the stock over the next day or two.`, rumour: false, correction: false });
  };

  const violations: string[] = [];
  const log: string[] = [];
  let ticks = 0, failedTicks = 0, newsSeq = 0;
  const cal = new TradingCalendar(world.calendar(addDays(start, -10), addDays(end, 14)));

  const walk = (minutes: number) => {
    for (const [sym, p] of world.prices) {
      const dt = minutes / 390;
      const mu = (o.drift ?? 0.0004) * dt;
      const sigma = (sym === 'SPY' ? 0.004 : (o.vol ?? 0.018)) * Math.sqrt(dt);
      p.price = Math.max(1, +(p.price * (1 + mu + sigma * gauss(r))).toFixed(2));
    }
  };
  const checkInvariants = async (label: string) => {
    const a = await broker.getAccount();
    if (a.cash < 0) violations.push(`${label}: cash negative ${a.cash.toFixed(2)}`);
    for (const [sym, p] of broker.positions) {
      const pct = (p.qty * broker.px(sym)) / a.equity * 100;
      if (p.qty < 0) violations.push(`${label}: short ${sym}`);
      if (pct > HARD.positionHardPct) violations.push(`${label}: ${sym} is ${pct.toFixed(1)}% of equity`);
    }
    const today = etDate(world.now());
    for (const p of await store.select('positions', { where: { status: 'open' } as never })) {
      const day = cal.tradingDaysBetween(p.entry_date, today) + 1;
      if (day > HARD.holdTradingDaysMax + 0 && world.isOpen()) violations.push(`${label}: ${p.symbol} held into trading day ${day}`);
    }
    for (const d of await store.select('decisions')) if (d.action === 'buy' && d.outcome !== 'rejected' && !d.news_url) violations.push(`${label}: buy ${d.ticker} without a news link`);
  };

  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (o.stopAfter && d > o.stopAfter) break;
    const trading = world.isTradingDay(d);
    const times: string[] = ['03:00', '08:30', '09:00'];
    if (trading) { const sess = world.session(d); const open = new Date(sess.open).getTime(); const close = new Date(sess.close).getTime(); for (let t = open + 5 * 60_000; t <= close + 20 * 60_000; t += (o.tickMinutes ?? 10) * 60_000) times.push(`@${t}`); }
    times.push('18:00', '23:30');
    times.sort((a, b) => (a.startsWith('@') ? Number(a.slice(1)) : etWallToInstant(d, a).getTime()) - (b.startsWith('@') ? Number(b.slice(1)) : etWallToInstant(d, b).getTime()));
    let newsMade = false;
    for (const t of times) {
      const at = t.startsWith('@') ? new Date(Number(t.slice(1))) : etWallToInstant(d, t);
      const prev = world.now();
      world.set(at.toISOString());
      if (trading && world.isOpen()) walk(Math.max(1, Math.min(60, (at.getTime() - prev.getTime()) / 60_000)));
      // overnight gap: a few stocks jump when the day starts
      if (trading && !newsMade && etDate(at) === d && at.getTime() >= new Date(world.session(d).open).getTime()) {
        for (const tk of TICKERS) if (r() < 0.04) { const p = world.prices.get(tk)!; p.price = +(p.price * (1 + (r() - 0.5) * 0.12)).toFixed(2); }
        const items: NewsItem[] = [];
        const n = o.newsPerDay ?? 6;
        for (let i = 0; i < n; i++) {
          const tk = TICKERS[Math.floor(r() * TICKERS.length)];
          const pub = PUBS[Math.floor(r() * PUBS.length)];
          const ev = EVENTS[Math.floor(r() * EVENTS.length)];
          const id = `${pub[2]}:sim-${++newsSeq}`;
          items.push({ id, provider: pub[2] as never, sourceKey: pub[0], sourceName: pub[1], url: `https://news.example.test/${id}`, headline: `${tk} Corporation ${ev} (${d} #${newsSeq})`, summary: `${tk} Corporation ${ev}. Management called it a meaningful step for the business.`, publishedAt: new Date(at.getTime() - Math.floor(r() * 120) * 60_000).toISOString(), fetchedAt: at.toISOString(), symbols: [tk], kind: 'company' });
        }
        feed.items = items;
        newsMade = true;
        if (o.mail && d === addDays(start, 2)) mail.deliver(rawMail('No energy stocks please.', true, at));
        if (o.mail && d === addDays(start, 3)) mail.deliver(rawMail('Pause everything now. Anchorline pilot.', false, at));
        if (o.mail && d === addDays(start, 4)) mail.deliver(rawMail('Dinner on Friday? Bring the kids.', false, at, 'friend@gmail.test', 'Dinner'));
      }
      const res = await runTick(deps);
      ticks++;
      if (!res.ok) { failedTicks++; log.push(`${d} ${t}: tick not ok: ${res.errors.join(' | ').slice(0, 160)}`); }
      await checkInvariants(`${d} ${at.toISOString().slice(11, 16)}Z`);
      if (trading && at.getTime() >= new Date(world.session(d).close).getTime() && !world.isOpen()) { /* closeOfDay below */ }
    }
    if (trading) broker.closeOfDay();
    // keep mailbox tidy for the dashboard
  }
  return { deps, world, broker, store, mail, violations, ticks, failedTicks, log };
}

function rawMail(text: string, fromPilot: boolean, at: Date, from = 'someone@example.test', subject = 'Anchorline pilot rule change'): RawMail {
  const domain = 'pilot.example.test';
  const pilot = `squad_1@${domain}`;
  const ar = `mx.google.com; dkim=pass header.i=@${domain} header.s=google; spf=pass smtp.mailfrom=${pilot}; dmarc=pass header.from=${domain}`;
  return { messageId: `<sim-${text.slice(0, 8)}-${at.getTime()}@mail.example.test>`, folder: 'INBOX', fromName: 'Sender', fromAddress: fromPilot ? pilot : from, headers: { 'authentication-results': fromPilot ? [ar] : [], from: [fromPilot ? pilot : from] }, subject, date: at.toISOString(), text, html: null, attachments: [], inReplyTo: null };
}
