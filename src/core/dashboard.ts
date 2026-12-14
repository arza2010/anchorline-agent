import type { Store } from './interfaces';
import type { PositionRow } from './schema';
import { describeRules } from './describe';
import { loadSettings } from './settingsStore';
import { ist } from './time';
import { getModelStatus } from './model';
import { exitWords } from './words';
import { pathBetween, type Marks } from './marks';
import { DEFAULT_SETTINGS, type Settings } from './settings';
import type { SettingsVersionRow } from './schema';

export const FAMILY_SHARES = 14;
export const STALE_MARKET_MINUTES = 30;

export type StatusKind = 'running' | 'market_closed' | 'attention';
export interface TradeView {
  id: string; symbol: string; status: 'open' | 'closed'; qty: number; boughtAt: string; boughtPrice: number; sellBy: string;
  soldAt: string | null; soldPrice: number | null; pnl: number | null; returnPct: number | null; spyReturnPct: number | null; exitReason: string | null;
  reason: string; newsHeadline: string; newsUrl: string; source: string; publishedAt: string; period: 'pilot' | 'extended' | null; value: number | null;
  /** Recorded prices from entry to exit (or now). Empty when none were recorded. */
  path: [string, number][];
}
export type Limits = { buyPct: number; maxInvestedPct: number; stopLossPct: number; dayLossHaltPct: number; holdTradingDays: number; paused: boolean; excludedSectors: string[]; pilotEndDate: string; endDate: string };
export interface MindEvent { kind: 'bought' | 'passed' | 'sold' | 'rule' | 'blocked'; at: string; symbol?: string; headline: string; url?: string; detail: string; confidence?: number; source?: string }
/** One 10-minute check by the agent: what it looked at and what, if anything, it did. */
export interface MindTick { at: string; ok: boolean; open: boolean; read: number; events: MindEvent[] }
/** One story the agent read, reduced to what the flow diagram needs. */
export interface Story { at: string; cat: 'macro' | 'other' | 'passed' | 'bought' | 'waiting'; grp?: string }
export interface RuleChange { label: string; from: string; to: string }
export interface RuleVersion { version: number; at: string; source: 'default' | 'email' | 'system'; summary: string; quote: string | null; reply: string | null; changes: RuleChange[]; limits: Limits; rules: string[] }
export interface DashboardData {
  generatedAt: string;
  mode: { testMode: boolean; ordersEnabled: boolean; demo: boolean };
  status: { kind: StatusKind; label: string; reasons: string[]; lastSuccessAt: string | null; minutesSinceSuccess: number | null; marketOpen: boolean; stale: boolean; staleWarning: string | null; nextOpen: string | null; nextClose: string | null };
  account: { equity: number; cash: number; dayChange: number; dayChangePct: number; startEquity: number; totalChange: number; totalChangePct: number; spyTotalChangePct: number | null; asOf: string } | null;
  chart: { t: string; portfolio: number; spy: number | null; cash: number }[];
  sentence: string;
  holdings: TradeView[];
  trades: TradeView[];
  results: { pilot: Bucket; extended: Bucket; all: Bucket };
  sources: { key: string; name: string; score: number; trades: number }[];
  trustLog: { at: string; source: string; from: number; to: number; reason: string }[];
  skipped: { at: string; headline: string; url: string; reason: string; tickers: string[] }[];
  emails: { at: string; folder: string; fromPilot: boolean; kind: string; summary: string; action: string }[];
  rules: string[];
  feeds: { feed: string; ok: boolean; lastOkAt: string | null; error: string | null }[];
  costs: { day: string; usd: number }[];
  costToday: number;
  family: { shares: number; value: number; gain: number; gainPct: number; assumption: string };
  anand: { value: number; gain: number; gainPct: number; spyPct: number | null; sentence: string };
  limits: Limits;
  mind: MindTick[];
  stories: Story[];
  ruleHistory: RuleVersion[];
}
export interface Bucket { n: number; wins: number; pnl: number; returnPct: number | null }

const bucket = (rows: PositionRow[], base: number | null): Bucket => {
  const pnl = rows.reduce((a, p) => a + (p.realized_pnl ?? 0), 0);
  return { n: rows.length, wins: rows.filter((p) => (p.realized_pnl ?? 0) > 0).length, pnl, returnPct: base ? (pnl / base) * 100 : null };
};
const toView = (p: PositionRow, price: number | null, path: [string, number][] = []): TradeView => ({
  id: p.id, symbol: p.symbol, status: p.status, qty: p.status === 'open' ? p.qty : p.entry_qty, boughtAt: p.entry_at, boughtPrice: p.entry_price, sellBy: p.sell_by,
  soldAt: p.exit_at, soldPrice: p.exit_price, pnl: p.realized_pnl, returnPct: p.return_pct, spyReturnPct: p.spy_return_pct, exitReason: p.exit_reason, reason: p.reason,
  newsHeadline: p.news_headline, newsUrl: p.news_url, source: p.news_source_name, publishedAt: p.news_published_at, period: p.period,
  value: p.status === 'open' && price ? price * p.qty : null, path,
});


export const limitsOf = (s: Settings): Limits => ({ buyPct: s.buyPct, maxInvestedPct: s.maxInvestedPct, stopLossPct: s.stopLossPct, dayLossHaltPct: s.dayLossHaltPct, holdTradingDays: s.holdTradingDays, paused: s.paused, excludedSectors: [...s.excludedSectors], pilotEndDate: s.pilotEndDate, endDate: s.endDate });

/** What changed between two settings, in words a family can read. */
export function diffSettings(a: Settings, b: Settings): RuleChange[] {
  const out: RuleChange[] = [];
  const num = (label: string, x: number, y: number, unit = '') => { if (x !== y) out.push({ label, from: `${x}${unit}`, to: `${y}${unit}` }); };
  num('Most per stock', a.buyPct, b.buyPct, '%');
  num('Most invested', a.maxInvestedPct, b.maxInvestedPct, '%');
  num('Safety sell order', a.stopLossPct, b.stopLossPct, '% below');
  num('Stop buying after a day down', a.dayLossHaltPct, b.dayLossHaltPct, '%');
  num('Oldest news allowed', a.maxNewsAgeHours, b.maxNewsAgeHours, ' hours');
  num('Sell by trading day', a.holdTradingDays, b.holdTradingDays);
  num('Lowest share price', a.minPrice, b.minPrice, ' dollars');
  if (a.paused !== b.paused) out.push({ label: 'New buying', from: a.paused ? 'paused' : 'on', to: b.paused ? 'paused' : 'on' });
  const list = (label: string, x: string[], y: string[]) => {
    const add = y.filter((v) => !x.includes(v)), del = x.filter((v) => !y.includes(v));
    if (add.length) out.push({ label: `${label}, now blocked`, from: '', to: add.join(', ') });
    if (del.length) out.push({ label: `${label}, allowed again`, from: del.join(', '), to: '' });
  };
  list('Sectors', a.excludedSectors, b.excludedSectors);
  list('Stocks', a.excludedTickers, b.excludedTickers);
  if (a.reportTimeIST !== b.reportTimeIST) out.push({ label: 'Daily report time', from: `${a.reportTimeIST} IST`, to: `${b.reportTimeIST} IST` });
  if (a.pilotEndDate !== b.pilotEndDate) out.push({ label: 'Pilot ends', from: a.pilotEndDate, to: b.pilotEndDate });
  if (a.endDate !== b.endDate) out.push({ label: 'Final end date', from: a.endDate, to: b.endDate });
  for (const r of b.writtenRules.filter((r) => !a.writtenRules.some((q) => q.id === r.id))) out.push({ label: 'New written rule', from: '', to: r.text });
  for (const n of b.reportNotes.filter((n) => !a.reportNotes.includes(n))) out.push({ label: 'Added to the report', from: '', to: n });
  if (b.sellAllRequestedAt && b.sellAllRequestedAt !== a.sellAllRequestedAt) out.push({ label: 'Sell everything', from: '', to: 'requested' });
  return out;
}

/** Keeps a short, readable excerpt of the instruction. Addresses and links are removed, so the page never shows them. */
export function safeQuote(text: string | null): string | null {
  if (!text) return null;
  const lines = text.split(/\r?\n/).filter((l) => !/^\s*>/.test(l) && !/^\s*(on .+ wrote:|from:|sent:|to:|subject:)/i.test(l));
  const cut = lines.join(' ').replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
  if (!cut) return null;
  return cut.length > 320 ? `${cut.slice(0, 317).trimEnd()}...` : cut;
}

const clean = (r: string) => r.replace(/^[A-Z.]{1,6}:\s*/, '').replace(/^model:\s*/i, 'Judged not worth it: ').replace(/^excluded by owner/i, 'Excluded by the owner');

const fmtIst = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso)) + ' IST';
/** The one-line "what happened last" under the big number. Takes trades newest first. */
export function sentenceFrom(trades: TradeView[], hasAccount: boolean): string {
  const lastBuy = trades[0];
  const lastSell = trades.filter((t) => t.soldAt).sort((a, b) => b.soldAt!.localeCompare(a.soldAt!))[0];
  if (!lastBuy) return hasAccount ? 'No trades yet. The agent is watching the news and will buy only when a story is strong and the safety checks pass.' : 'The agent has not reported in yet.';
  if (lastSell && lastSell.soldAt! > lastBuy.boughtAt) return `Last action: sold ${lastSell.symbol} on ${fmtIst(lastSell.soldAt!)} (${(lastSell.returnPct ?? 0) >= 0 ? 'gain' : 'loss'} of ${Math.abs(lastSell.returnPct ?? 0).toFixed(1)}%).`;
  return `Last action: bought ${lastBuy.symbol} on ${fmtIst(lastBuy.boughtAt)}. ${lastBuy.reason}`;
}
export function anandLine(hasAccount: boolean, gain: number, gainPct: number, spyPct: number | null, nTrades: number): string {
  const vs = spyPct === null ? '' : gainPct >= spyPct ? `, ahead of the US market (${spyPct >= 0 ? '+' : ''}${spyPct.toFixed(1)}%)` : `, behind the US market (${spyPct >= 0 ? '+' : ''}${spyPct.toFixed(1)}%)`;
  return !hasAccount ? 'No results yet.' : nTrades === 0 ? 'The agent has not made any trades yet, so the value has not moved.' : `The practice portfolio is ${gain >= 0 ? 'up' : 'down'} ${Math.abs(gainPct).toFixed(1)}% since the start${vs}.`;
}

/** Groups the many wordings of "why not" into a few plain headings. */
export function reasonGroup(r: string | null): string {
  const t = (r ?? '').toLowerCase();
  if (/older than|hours old|too old/.test(t)) return 'Too old to trade on';
  if (/rumou?r|unconfirmed|correction|retraction|denial/.test(t)) return 'Rumour or correction';
  if (/many tickers|not tied|not about one/.test(t)) return 'Not about one company';
  if (/exclud/.test(t)) return 'Blocked by a rule email';
  if (/model|judged|not worth/.test(t)) return 'AI judged it not worth it';
  return 'Failed a safety check';
}

/** Everything the three dashboard views need. Reads only the store; contains no email addresses or message bodies. */
export async function buildDashboard(store: Store, now: Date, flags: { testMode: boolean; ordersEnabled: boolean; demo?: boolean }): Promise<DashboardData> {
  const [positions, snaps, runs, feeds, trust, trustLog, newsAll, emails, costs, kvAcct, kvMarket, model, { settings }, decisions, versions, kvMarks] = await Promise.all([
    store.select('positions'), store.select('equity_snapshots', { orderBy: ['at', 'asc'] }), store.select('tick_runs', { orderBy: ['started_at', 'desc'], limit: 400 }),
    store.select('feed_status'), store.select('trust'), store.select('trust_log', { orderBy: ['at', 'desc'], limit: 30 }),
    store.select('news_items'), store.select('emails', { orderBy: ['processed_at', 'desc'], limit: 50 }),
    store.select('model_costs'), store.get('kv', { key: 'latest_account' }), store.get('kv', { key: 'market_state' }), getModelStatus({ store } as never), loadSettings(store, now.toISOString()),
    store.select('decisions'), store.select('settings_versions', { orderBy: ['version', 'asc'] }), store.get('kv', { key: 'marks' }),
  ]);
  const news = newsAll.filter((n) => n.status === 'skipped');
  const marks = (kvMarks?.value ?? {}) as Marks;
  const acct = kvAcct?.value as { at: string; equity: number; cash: number; lastEquity: number; positions: { symbol: string; price: number; value: number }[] } | undefined;
  const market = kvMarket?.value as { isOpen: boolean; at: string; nextOpen?: string | null; nextClose?: string | null } | undefined;

  // ---- status
  const lastOk = runs.find((r) => r.ok);
  const minutesSince = lastOk ? Math.round((now.getTime() - new Date(lastOk.started_at).getTime()) / 60_000) : null;
  const marketOpen = !!market?.isOpen && minutesSince !== null && minutesSince < 120;
  const reasons: string[] = [];
  const stale = minutesSince === null ? true : minutesSince > (marketOpen ? STALE_MARKET_MINUTES : 90);
  let staleWarning: string | null = null;
  if (minutesSince === null) staleWarning = runs.length ? 'The agent has not completed a successful check yet.' : null;
  else if (marketOpen && minutesSince > STALE_MARKET_MINUTES) staleWarning = `No successful check for ${minutesSince} minutes while the market is open. Numbers may be out of date.`;
  else if (!marketOpen && minutesSince > 90) staleWarning = `No successful check for ${minutesSince} minutes. Numbers may be out of date.`;
  if (staleWarning) reasons.push(staleWarning);
  if (model && !model.ok) reasons.push(model.kind === 'credits' ? 'AI credit is used up: no new buys.' : 'AI model is unavailable: no new buys.');
  for (const f of feeds.filter((x) => !x.ok)) reasons.push(`News source "${f.feed}" is failing.`);
  const lastRun = runs[0];
  if (lastRun && !lastRun.ok) reasons.push('The latest check had errors.');
  const blocked = ((lastRun?.steps as { buys?: { blocked?: string[] } } | undefined)?.buys?.blocked ?? []).filter((b) => /invariant breach/.test(b));
  reasons.push(...blocked);
  const kind: StatusKind = reasons.length ? 'attention' : marketOpen ? 'running' : 'market_closed';
  const status = { kind, label: kind === 'attention' ? 'Needs attention' : kind === 'running' ? 'Running' : 'Market closed', reasons, lastSuccessAt: lastOk?.started_at ?? null, minutesSinceSuccess: minutesSince, marketOpen, stale, staleWarning, nextOpen: market?.nextOpen ?? null, nextClose: market?.nextClose ?? null };

  // ---- money
  const start = snaps[0]?.equity ?? null;
  const spy0 = snaps.find((s) => s.spy_price)?.spy_price ?? null;
  const spyNow = [...snaps].reverse().find((s) => s.spy_price)?.spy_price ?? null;
  const spyPct = spy0 && spyNow ? (spyNow / spy0 - 1) * 100 : null;
  const account = acct && start ? {
    equity: acct.equity, cash: acct.cash, dayChange: acct.equity - acct.lastEquity, dayChangePct: acct.lastEquity ? (acct.equity / acct.lastEquity - 1) * 100 : 0,
    startEquity: start, totalChange: acct.equity - start, totalChangePct: (acct.equity / start - 1) * 100, spyTotalChangePct: spyPct, asOf: acct.at,
  } : null;
  const step = Math.max(1, Math.ceil(snaps.length / 300));
  const chart = snaps.filter((_, i) => i % step === 0 || i === snaps.length - 1).map((s) => ({ t: s.at, portfolio: s.equity, spy: spy0 && s.spy_price && start ? (s.spy_price / spy0) * start : null, cash: s.cash }));

  // ---- trades
  const priceOf = (sym: string) => acct?.positions.find((p) => p.symbol === sym)?.price ?? null;
  const views = positions.map((p) => toView(p, priceOf(p.symbol))).sort((a, b) => b.boughtAt.localeCompare(a.boughtAt));
  views.forEach((v, i) => { if (i < 40) v.path = pathBetween(marks, v.symbol, v.boughtAt, v.soldAt, 90); });
  const holdings = views.filter((v) => v.status === 'open');
  const closed = positions.filter((p) => p.status === 'closed');
  const base = start;
  const results = { pilot: bucket(closed.filter((p) => p.period === 'pilot'), base), extended: bucket(closed.filter((p) => p.period === 'extended'), base), all: bucket(closed, base) };

  const sentence = sentenceFrom(views, !!account);

  // ---- other panels
  const names = new Map(positions.map((p) => [p.news_source_key, p.news_source_name]));
  const sources = trust.map((t) => ({ key: t.source_key, name: names.get(t.source_key) ?? t.source_key.replace(/^[a-z]+:/, ''), score: t.score, trades: t.trades })).sort((a, b) => b.score - a.score);
  const skipped = news.filter((n) => n.kind === 'company').sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 60).map((n) => ({ at: n.created_at, headline: n.headline, url: n.url, reason: n.skip_reason ?? 'skipped', tickers: n.symbols }));
  const costByDay = new Map<string, number>();
  for (const c of costs) costByDay.set(c.day, (costByDay.get(c.day) ?? 0) + c.cost_usd);
  const costRows = [...costByDay].sort().map(([day, usd]) => ({ day, usd }));
  const costToday = costByDay.get(ist(now).date) ?? 0;

  const equity = account?.equity ?? 0;
  const gain = account?.totalChange ?? 0;
  const gainPct = account?.totalChangePct ?? 0;
  const anandSentence = anandLine(!!account, gain, gainPct, spyPct, views.length);
  // ---- the agent's mind: every check it made, and what it did with the stories it read
  const newsById = new Map(newsAll.map((n) => [n.id, n]));
  const events: MindEvent[] = [];
  for (const dc of decisions) {
    if (dc.action !== 'buy') continue;
    const n = newsById.get(dc.news_id);
    const failed = dc.outcome === 'rejected' || dc.outcome === 'abandoned';
    events.push({ kind: failed ? 'blocked' : 'bought', at: dc.created_at, symbol: dc.ticker, headline: n?.headline ?? dc.reason, url: dc.news_url, source: dc.news_source_name, confidence: dc.confidence,
      detail: failed ? `Wanted to buy ${dc.ticker}, but the order did not go through.` : dc.outcome === 'dry_run' ? `Would have bought ${dc.ticker} (orders are off, so nothing was sent). ${dc.reason}` : dc.reason });
  }
  for (const n of news) if (n.kind === 'company') events.push({ kind: 'passed', at: n.created_at, symbol: n.symbols[0], headline: n.headline, url: n.url, source: n.source_name, detail: clean(n.skip_reason ?? 'skipped') });
  for (const p of closed) if (p.exit_at) events.push({ kind: 'sold', at: p.exit_at, symbol: p.symbol, headline: p.news_headline, url: p.news_url, source: p.news_source_name, detail: `Sold ${p.symbol} because ${exitWords(p.exit_reason) ?? 'the plan said so'}.` });
  for (const v of versions) if (v.source === 'email') events.push({ kind: 'rule', at: v.created_at, headline: v.summary, detail: 'A rule email changed the limits. See Rules by email.' });
  events.sort((a, b) => a.at.localeCompare(b.at));
  const ticksAsc = [...runs].reverse();
  const mind: MindTick[] = ticksAsc.map((r) => {
    const st = r.steps as { news?: { added?: number; feeds?: Record<string, { items?: number }> } };
    const read = st.news?.added ?? 0;
    return { at: r.started_at, ok: r.ok, open: r.market_open, read, events: [] };
  });
  if (mind.length) {
    let k = 0;
    for (const e of events) {
      while (k + 1 < mind.length && mind[k + 1].at <= e.at) k++;
      if (mind[k].at <= e.at) mind[k].events.push(e);
    }
  }


  const stories: Story[] = newsAll.slice().sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(-4000).map((n) => ({
    at: n.created_at,
    cat: n.kind === 'macro' ? 'macro' : n.status === 'bought' ? 'bought' : n.status === 'skipped' ? (/not tied/.test(n.skip_reason ?? '') ? 'other' : 'passed') : 'waiting',
    grp: n.status === 'skipped' && n.kind === 'company' ? reasonGroup(n.skip_reason) : undefined,
  }));

  // ---- rule history, with what each email changed
  const emailById = new Map(emails.map((e) => [e.message_id, e]));
  const ruleHistory: RuleVersion[] = versions.map((v: SettingsVersionRow, i: number) => {
    const prev = i ? versions[i - 1].settings : null;
    const full = { ...structuredClone(DEFAULT_SETTINGS), ...v.settings } as Settings;
    const before = prev ? ({ ...structuredClone(DEFAULT_SETTINGS), ...prev } as Settings) : null;
    return {
      version: v.version, at: v.created_at, source: v.source, summary: v.summary, quote: safeQuote(v.original_text),
      reply: v.email_message_id ? emailById.get(v.email_message_id)?.action_taken ?? null : null,
      changes: before ? diffSettings(before, full) : [], limits: limitsOf(full), rules: describeRules(full),
    };
  });

  return {
    generatedAt: now.toISOString(), mode: { testMode: flags.testMode, ordersEnabled: flags.ordersEnabled, demo: !!flags.demo }, status, account, chart, sentence,
    holdings, trades: views.slice(0, 200), results, sources,
    trustLog: trustLog.map((t) => ({ at: t.at, source: names.get(t.source_key) ?? t.source_key, from: t.old_score, to: t.new_score, reason: t.reason })),
    skipped,
    emails: emails.map((e) => ({ at: e.received_at, folder: e.folder, fromPilot: e.from_kind === 'pilot', kind: e.classification, summary: e.summary, action: e.action_taken })),
    rules: describeRules(settings), feeds: feeds.map((f) => ({ feed: f.feed, ok: f.ok, lastOkAt: f.last_ok_at, error: f.last_error })),
    costs: costRows, costToday,
    family: { shares: FAMILY_SHARES, value: equity / FAMILY_SHARES, gain: gain / FAMILY_SHARES, gainPct, assumption: `Assumes the practice account is split into ${FAMILY_SHARES} equal shares, one per family. Your share is the total divided by ${FAMILY_SHARES}.` },
    anand: { value: equity, gain, gainPct, spyPct, sentence: anandSentence },
    limits: limitsOf(settings), mind, stories, ruleHistory,
  };
}
