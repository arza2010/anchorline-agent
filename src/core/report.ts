import type { Ctx } from './ctx';
import type { PositionRow } from './schema';
import { describeLimits, describeRules } from './describe';
import { etDate, hhmmToMinutes, ist } from './time';
import { flattenDates } from './rules';
import { queueMail } from './outbox';
import { getModelStatus } from './model';
import { renderReportHtml, type ReportView } from './report-html';

const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (n: number | null) => (n === null ? 'n/a' : `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`);

interface Latest { at: string; equity: number; cash: number; lastEquity: number; positions: { symbol: string; qty: number; price: number; value: number }[] }

export async function composeReport(ctx: Ctx, kind: 'daily' | 'close', forDate: string, sinceIso: string): Promise<{ subject: string; body: string; html: string; view: ReportView }> {
  const { store } = ctx.deps;
  const latest = (await store.get('kv', { key: 'latest_account' }))?.value as Latest | undefined;
  const positions = await store.select('positions');
  const bought = positions.filter((p) => p.entry_at >= sinceIso);
  const sold = positions.filter((p) => p.status === 'closed' && (p.exit_at ?? '') >= sinceIso);
  const open = positions.filter((p) => p.status === 'open');
  const emails = (await store.select('emails')).filter((e) => e.processed_at >= sinceIso);
  const runs = (await store.select('tick_runs')).filter((r) => r.started_at >= sinceIso);
  const alerts = (await store.select('alerts')).filter((a) => a.created_at >= sinceIso);
  const feeds = await store.select('feed_status');
  const model = await getModelStatus(ctx.deps);
  const snaps = await store.select('equity_snapshots', { orderBy: ['at', 'asc'] });
  const costToday = (await store.select('model_costs')).filter((c) => c.day === ist(ctx.now).date).reduce((a, c) => a + c.cost_usd, 0);
  const pilotEnd = ctx.cal.lastTradingDayOnOrBefore(ctx.settings.pilotEndDate);
  const L: string[] = [];
  let account: ReportView['account'] = null;
  let sinceStart: ReportView['sinceStart'] = null;
  let noBuyNote: string | null = null;

  L.push(kind === 'close' ? `Report after the market close of ${forDate}.` : `Daily report for ${forDate} (India date).`);
  if (ctx.deps.env.testMode) L.push('*** TEST MODE: this is a rehearsal. It was sent to the owner only. ***');
  if (!ctx.deps.env.ordersEnabled) L.push('*** ORDERS ARE OFF: the agent is watching and deciding but sending no orders. ***');
  L.push('');
  if (latest) {
    const first = snaps[0];
    const day = latest.lastEquity ? ((latest.equity / latest.lastEquity) - 1) * 100 : 0;
    account = { equity: latest.equity, cash: latest.cash, dayPct: day };
    L.push(`Account value ${usd(latest.equity)} (${pct(day)} on the last session). Cash ${usd(latest.cash)}.`);
    if (first) {
      const start = first.equity;
      const spy0 = first.spy_price; const spy1 = [...snaps].reverse().find((s) => s.spy_price)?.spy_price ?? null;
      sinceStart = { pct: (latest.equity / start - 1) * 100, spyPct: spy0 && spy1 ? (spy1 / spy0 - 1) * 100 : null };
      L.push(`Since the start: ${pct((latest.equity / start - 1) * 100)}${spy0 && spy1 ? ` against SPY ${pct((spy1 / spy0 - 1) * 100)}` : ''}.`);
    }
  } else L.push('No account snapshot yet.');

  L.push('', `Bought (${bought.length}):`);
  for (const p of bought) L.push(`- ${p.symbol}: ${p.entry_qty} shares at ${usd(p.entry_price)}. Why: ${p.reason}\n  News: ${p.news_headline} (${p.news_source_name}, published ${p.news_published_at})\n  Link: ${p.news_url}\n  Sell by: ${p.sell_by}`);
  if (!bought.length) L.push('- nothing');
  L.push('', `Sold (${sold.length}):`);
  for (const p of sold) L.push(`- ${p.symbol}: ${usd(p.realized_pnl ?? 0)} (${pct(p.return_pct)}) vs SPY ${pct(p.spy_return_pct)}. Exit: ${p.exit_reason}. Bought for: ${p.reason.slice(0, 120)}\n  Link: ${p.news_url}`);
  if (!sold.length) L.push('- nothing');

  L.push('', `Holdings (${open.length}):`);
  for (const p of open) { const v = latest?.positions.find((x) => x.symbol === p.symbol); L.push(`- ${p.symbol}: ${p.qty} shares${v ? `, now ${usd(v.value)}` : ''}, bought ${usd(p.entry_price)}, sell by ${p.sell_by}`); }
  if (!open.length) L.push('- none');

  const closed = positions.filter((p) => p.status === 'closed');
  const grp = (rows: PositionRow[]) => ({ n: rows.length, pnl: rows.reduce((a, p) => a + (p.realized_pnl ?? 0), 0), wins: rows.filter((p) => (p.realized_pnl ?? 0) > 0).length });
  const pilot = grp(closed.filter((p) => p.period === 'pilot')); const later = grp(closed.filter((p) => p.period === 'extended'));
  L.push('', `Results, 14 to ${pilotEnd.slice(8)} December pilot: ${pilot.n} closed trades, ${pilot.wins} winners, ${usd(pilot.pnl)}.`);
  L.push(`Results, later period: ${later.n} closed trades, ${later.wins} winners, ${usd(later.pnl)}.`);

  L.push('', 'Rules in force:', ...describeRules(ctx.settings).map((x) => `- ${x}`));

  const mailLines = emails.map((e) => `- ${e.folder === 'SPAM' ? '[spam folder] ' : ''}${e.classification}: ${e.summary} (${e.action_taken})`);
  L.push('', `Emails about the pilot (${emails.length}):`, ...(mailLines.length ? mailLines : ['- none']));

  if (!bought.length) {
    const why = new Set<string>();
    for (const r of runs) { const b = (r.steps as { buys?: { blocked?: string[]; skipped?: unknown[] } }).buys; (b?.blocked ?? []).forEach((x) => why.add(x)); }
    const skipped = (await store.select('news_items', { where: { status: 'skipped' } })).filter((n) => n.created_at >= sinceIso).length;
    noBuyNote = `No purchases in this period. ${why.size ? `Reasons: ${[...why].slice(0, 5).join('; ')}.` : skipped ? `${skipped} news item(s) were reviewed and skipped (see the dashboard for each reason).` : 'No qualifying news was found.'}`;
    L.push('', noBuyNote);
  }

  const problems: string[] = [];
  for (const f of feeds.filter((x) => !x.ok)) problems.push(`News feed "${f.feed}" is failing: ${f.last_error}`);
  if (model && !model.ok) problems.push(model.kind === 'credits' ? 'The AI model credit (OpenRouter) is exhausted: no new buys until topped up.' : `The AI model is having problems (${model.message}). No new buys while this lasts.`);
  for (const a of alerts) problems.push(`${a.kind}: ${a.message}`);
  // Only what is still going wrong counts as a problem: errors in the latest check. Anything from earlier in the period that has since stopped is listed apart, as resolved.
  const latestRun = [...runs].sort((a, b) => a.started_at.localeCompare(b.started_at)).at(-1);
  const current = new Set(latestRun?.errors ?? []);
  [...current].slice(0, 8).forEach((e) => problems.push(e));
  const resolved = [...new Set(runs.flatMap((r) => r.errors))].filter((e) => !current.has(e) && !problems.some((p) => p.includes(e))).slice(0, 5);
  L.push('', 'Problems:', ...(problems.length ? problems.map((x) => `- ${x}`) : ['- none']));
  if (resolved.length) L.push('Earlier in this period, since resolved:', ...resolved.map((x) => `- ${x}`));
  L.push('', `AI cost today: ${usd(costToday)}. Paper trading only: no real money is involved.`);
  const subject = kind === 'close' ? `Anchorline: report after market close ${forDate}` : `Anchorline: daily report ${forDate}`;
  const view: ReportView = {
    kind, forDate, testMode: ctx.deps.env.testMode, ordersOff: !ctx.deps.env.ordersEnabled, account, sinceStart,
    bought: bought.map((p) => ({ symbol: p.symbol, qty: p.entry_qty, price: p.entry_price, reason: p.reason, headline: p.news_headline, source: p.news_source_name, published: p.news_published_at, url: p.news_url, sellBy: p.sell_by })),
    sold: sold.map((p) => ({ symbol: p.symbol, pnl: p.realized_pnl ?? 0, retPct: p.return_pct, spyPct: p.spy_return_pct, exitReason: p.exit_reason ?? '', boughtFor: p.reason.slice(0, 120), url: p.news_url })),
    open: open.map((p) => ({ symbol: p.symbol, qty: p.qty, value: latest?.positions.find((x) => x.symbol === p.symbol)?.value ?? null, entryPrice: p.entry_price, sellBy: p.sell_by })),
    pilotLabel: `14 to ${pilotEnd.slice(8)} December pilot`, pilot, later, rules: describeRules(ctx.settings), limits: describeLimits(ctx.settings),
    emails: emails.map((e) => `${e.folder === 'SPAM' ? '[spam folder] ' : ''}${e.classification}: ${e.summary} (${e.action_taken})`),
    noBuyNote, problems, resolved, costUsd: costToday,
  };
  return { subject, body: L.join('\n'), html: renderReportHtml(view), view };
}

/** Queues the report to the pilot address, plus a separate copy to the owner so they can see exactly what was sent. The copy is skipped when both addresses are the same (test mode). */
async function queueReport(deps: Ctx['deps'], key: string, c: { subject: string; body: string; html: string; view: ReportView }): Promise<void> {
  await queueMail(deps, { id: `report-${key}`, kind: 'report', to: deps.env.reportTo, subject: c.subject, body: c.body, html: c.html });
  if (deps.env.ownerEmail.toLowerCase() !== deps.env.reportTo.toLowerCase()) {
    const note = `This is your copy. The same report was sent to ${deps.env.reportTo}.`;
    await queueMail(deps, { id: `report-${key}-owner-copy`, kind: 'report', to: deps.env.ownerEmail, subject: c.subject, body: `${c.body}\n\n(${note})`, html: renderReportHtml({ ...c.view, copyNote: note }) });
  }
}

/** Queues any report that is due. Idempotent: a key is only ever queued once, so a retry or a second tick never sends twice. */
export async function queueDueReports(ctx: Ctx): Promise<string[]> {
  const { deps, now } = ctx;
  const queued: string[] = [];
  const started = (await deps.store.get('kv', { key: 'started_on' }))?.value as { ist: string; et: string } | undefined;
  const nowIst = ist(now);
  const lastReport = (await deps.store.select('reports', { orderBy: ['created_at', 'desc'], limit: 1 }))[0];
  const since = lastReport?.created_at ?? new Date(now.getTime() - 24 * 3600_000).toISOString();

  const dates = [nowIst.date, ...[1, 2, 3].map((n) => new Date(new Date(`${nowIst.date}T00:00:00Z`).getTime() - n * 86400_000).toISOString().slice(0, 10))];
  for (const d of dates) {
    if (started && d < started.ist) continue;
    if (d > nowIst.date) continue;
    let tradingDay = false;
    try { tradingDay = ctx.cal.isTradingDay(d); } catch { continue; }
    if (!tradingDay) continue;
    if (d === nowIst.date && nowIst.minutes < hhmmToMinutes(ctx.settings.reportTimeIST)) continue;
    const key = `daily-${d}`;
    if (await deps.store.get('reports', { key })) continue;
    const c = await composeReport(ctx, 'daily', d, since);
    await queueReport(deps, key, c);
    await deps.store.insert('reports', { key, kind: 'daily', for_date: d, outbox_id: `report-${key}`, created_at: now.toISOString() });
    queued.push(key);
  }

  const today = etDate(now);
  const flatten = flattenDates(ctx.settings, ctx.cal);
  for (let i = 0; i <= 3; i++) {
    const d = new Date(new Date(`${today}T00:00:00Z`).getTime() - i * 86400_000).toISOString().slice(0, 10);
    if (started && d < started.et) continue;
    const sess = ctx.cal.session(d);
    if (!sess) continue;
    if (!(ctx.cal.isLastTradingDayOfWeek(d) || flatten.includes(d))) continue;
    if (now.getTime() < new Date(sess.close).getTime() + 10 * 60_000) continue;
    const key = `close-${d}`;
    if (await deps.store.get('reports', { key })) continue;
    const c = await composeReport(ctx, 'close', d, since);
    await queueReport(deps, key, c);
    await deps.store.insert('reports', { key, kind: 'close', for_date: d, outbox_id: `report-${key}`, created_at: now.toISOString() });
    queued.push(key);
  }
  return queued;
}
