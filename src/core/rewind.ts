import { FAMILY_SHARES, anandLine, sentenceFrom, type Bucket, type DashboardData, type TradeView } from './dashboard';

const etDayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const bucketOf = (rows: TradeView[], base: number | null): Bucket => {
  const pnl = rows.reduce((a, t) => a + (t.pnl ?? 0), 0);
  return { n: rows.length, wins: rows.filter((t) => (t.pnl ?? 0) > 0).length, pnl, returnPct: base ? (pnl / base) * 100 : null };
};

/** The last recorded price at or before a moment, or the buy price if none was recorded yet. */
export function priceAt(t: TradeView, atIso: string): number {
  let p = t.boughtPrice;
  for (const [when, price] of t.path) { if (when <= atIso) p = price; else break; }
  return p;
}

/** How a trade looked at a past moment: not yet bought, still open, or already finished. */
export function tradeAt(t: TradeView, atIso: string): TradeView | null {
  if (t.boughtAt > atIso) return null;
  if (t.soldAt && t.soldAt <= atIso) return t;
  return { ...t, status: 'open', soldAt: null, soldPrice: null, pnl: null, returnPct: null, spyReturnPct: null, exitReason: null, value: t.qty * priceAt(t, atIso) };
}

/** Index of the last chart reading at or before a moment. */
export function indexAt(d: DashboardData, atIso: string): number {
  let lo = 0, hi = d.chart.length - 1, ans = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (d.chart[mid].t <= atIso) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

/**
 * The whole dashboard as it stood at chart reading `i`. Pure: the same inputs always give the same page,
 * so every view, table and bar can be rendered from it unchanged. The chart itself stays complete.
 */
export function rewind(d: DashboardData, i: number | null): DashboardData {
  if (i === null || !d.account || d.chart.length < 2) return d;
  const n = d.chart.length;
  const k = Math.max(0, Math.min(n - 1, Math.round(i)));
  if (k === n - 1) return d;
  const p = d.chart[k];
  const at = p.t;
  const start = d.account.startEquity;
  const prevDay = [...d.chart.slice(0, k + 1)].reverse().find((q) => etDayOf(q.t) < etDayOf(at));
  const lastEquity = prevDay?.portfolio ?? d.chart[0].portfolio;
  const spyPct = p.spy !== null && start ? (p.spy / start - 1) * 100 : null;
  const equity = p.portfolio;
  const account = {
    equity, cash: p.cash, dayChange: equity - lastEquity, dayChangePct: lastEquity ? (equity / lastEquity - 1) * 100 : 0,
    startEquity: start, totalChange: equity - start, totalChangePct: (equity / start - 1) * 100, spyTotalChangePct: spyPct, asOf: at,
  };

  const seen = new Set<string>();
  const views: TradeView[] = [];
  for (const t of [...d.holdings, ...d.trades]) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    const v = tradeAt(t, at);
    if (v) views.push(v);
  }
  views.sort((a, b) => b.boughtAt.localeCompare(a.boughtAt));
  const holdings = views.filter((v) => v.status === 'open');
  const closed = views.filter((v) => v.status === 'closed');
  const version = [...d.ruleHistory].reverse().find((r) => r.at <= at) ?? d.ruleHistory[0];
  const gain = account.totalChange;
  const gainPct = account.totalChangePct;

  return {
    ...d,
    generatedAt: at,
    account,
    sentence: sentenceFrom(views, true),
    holdings,
    trades: views,
    results: { pilot: bucketOf(closed.filter((t) => t.period === 'pilot'), start), extended: bucketOf(closed.filter((t) => t.period === 'extended'), start), all: bucketOf(closed, start) },
    trustLog: d.trustLog.filter((x) => x.at <= at),
    skipped: d.skipped.filter((x) => x.at <= at),
    emails: d.emails.filter((x) => x.at <= at),
    costs: d.costs.filter((c) => c.day <= etDayOf(at)),
    family: { ...d.family, value: equity / FAMILY_SHARES, gain: gain / FAMILY_SHARES, gainPct },
    anand: { value: equity, gain, gainPct, spyPct, sentence: anandLine(true, gain, gainPct, spyPct, views.length) },
    limits: version ? version.limits : d.limits,
    rules: version ? version.rules : d.rules,
    ruleHistory: d.ruleHistory.filter((r) => r.at <= at),
    mind: d.mind.filter((m) => m.at <= at),
    stories: d.stories.filter((x) => x.at <= at),
  };
}
