import type { Ctx } from './ctx';
import type { Deps } from './interfaces';
import type { NewsRow } from './schema';
import { BrokerError, ModelError, type BrokerOrder } from './types';
import { etDate } from './time';
import { flattenDates, round2 } from './rules';
import { HARD } from './settings';
import { callModelJson } from './model';
import {
  DECISION_SYSTEM, DecisionSchema, MIN_CONFIDENCE, RULECHECK_SYSTEM, RuleCheckSchema, SAME_EVENT_JACCARD, clientOrderIdFor, decisionUserPrompt,
  eventKey, headlineTokens, jaccard, looksLikeCorrection, looksLikeRumour, tickerMatchesItem,
} from './decision';
import { dayLossHalted, dayMovePct, newsAgeHours, pendingBuyNotional, sizeBuy, trustMultiplier, universeCheck } from './limits';
import { fetchBrokerState, type BrokerState } from './reconcile';
import { getTrust } from './trust';
import { guardedSubmit } from './exits';

export const MAX_ENTRIES_PER_TICK = 3;
export const MAX_ENTRIES_PER_DAY = 8;
const MAX_MODEL_CALLS_PER_TICK = 8;

export interface BuyReport { bought: string[]; skipped: { id: string; reason: string }[]; blocked: string[]; modelCalls: number; modelDown?: string; dryRun: string[] }

export function buyGate(ctx: Ctx, equityInfo: { equity: number; lastEquity: number }): string[] {
  const r: string[] = [];
  const s = ctx.settings;
  const today = etDate(ctx.now);
  if (!ctx.market.isOpen) r.push('market is closed');
  else {
    const sess = ctx.cal.session(today);
    if (sess) {
      const sinceOpen = (ctx.now.getTime() - new Date(sess.open).getTime()) / 60_000;
      const toClose = (new Date(sess.close).getTime() - ctx.now.getTime()) / 60_000;
      if (sinceOpen < HARD.firstMinutesNoBuy) r.push(`first ${HARD.firstMinutesNoBuy} minutes after the open: no buying`);
      if (toClose < HARD.exitBeforeCloseMinutes) r.push('too close to the market close to open new positions');
    }
  }
  if (s.paused) r.push('new buying is paused by the owner');
  const fl = flattenDates(s, ctx.cal);
  if (fl.includes(today)) r.push('closing day: all positions are being closed, no new buys');
  if (today > fl[fl.length - 1]) r.push('the end date has passed: buying has stopped');
  if (dayLossHalted(equityInfo, s)) r.push(`equity is down ${s.dayLossHaltPct}% today: no new buys for the rest of the day`);
  for (const b of ctx.buysBlocked) r.push(b);
  return r;
}

async function entriesToday(ctx: Ctx): Promise<number> {
  const today = etDate(ctx.now);
  const ds = await ctx.deps.store.select('decisions');
  return ds.filter((d) => d.action === 'buy' && etDate(d.created_at) === today && d.outcome !== 'rejected' && d.outcome !== 'abandoned').length;
}

async function skip(deps: Deps, n: NewsRow, reason: string, report: BuyReport) {
  await deps.store.update('news_items', { id: n.id }, { status: 'skipped', skip_reason: reason });
  report.skipped.push({ id: n.id, reason });
}

async function isDuplicateEvent(deps: Deps, ticker: string, ek: string, headline: string): Promise<string | null> {
  const decisions = (await deps.store.select('decisions')).filter((d) => d.ticker === ticker);
  if (decisions.some((d) => d.event_key === ek)) return 'already acted on this event';
  const toks = headlineTokens(headline);
  for (const d of decisions) {
    const n = await deps.store.get('news_items', { id: d.news_id });
    if (n && jaccard(toks, headlineTokens(n.headline)) >= SAME_EVENT_JACCARD) return 'same story as an earlier purchase';
  }
  return null;
}

/** One pass over fresh company news. Every gate that matters is code; the model only says buy/skip and why. */
export async function runBuys(ctx: Ctx, bs0: BrokerState, refreshRules: () => Promise<void>): Promise<BuyReport> {
  const { deps } = ctx;
  const report: BuyReport = { bought: [], skipped: [], blocked: [], modelCalls: 0, dryRun: [] };
  report.blocked = buyGate(ctx, bs0.account);
  if (report.blocked.length) return report;

  const fresh = (await deps.store.select('news_items', { where: { status: 'new' } })).filter((n) => n.kind === 'company');
  const withTrust = await Promise.all(fresh.map(async (n) => ({ n, trust: (await getTrust(deps.store, n.source_key)).score })));
  withTrust.sort((a, b) => b.trust - a.trust || b.n.published_at.localeCompare(a.n.published_at));

  let todayCount = await entriesToday(ctx);
  let thisTick = 0;
  for (const { n } of withTrust) {
    if (ctx.deadline.expired(12_000)) { report.blocked.push('out of time this tick: remaining news waits for the next tick'); break; }
    if (thisTick >= MAX_ENTRIES_PER_TICK) { report.blocked.push('per-tick entry cap reached'); break; }
    if (todayCount >= MAX_ENTRIES_PER_DAY) { report.blocked.push('daily entry cap reached'); break; }
    if (newsAgeHours(n.published_at, ctx.now) > ctx.settings.maxNewsAgeHours) { await skip(deps, n, `older than ${ctx.settings.maxNewsAgeHours} hours`, report); continue; }
    if (looksLikeRumour(toItem(n))) { await skip(deps, n, 'rumour or unconfirmed report', report); continue; }
    if (looksLikeCorrection(toItem(n))) { await skip(deps, n, 'correction, retraction or denial', report); continue; }
    if (n.symbols.length > 3) { await skip(deps, n, 'mentions many tickers, not about one company', report); continue; }

    let boughtAny = false;
    const reasons: string[] = [];
    for (const ticker of n.symbols.map((s) => s.toUpperCase())) {
      const r = await tryTicker(ctx, n, ticker, report, refreshRules);
      if (r.status === 'bought' || r.status === 'dry_run') { boughtAny = true; thisTick++; todayCount++; break; }
      if (r.status === 'stop_cycle') return report;
      reasons.push(`${ticker}: ${r.reason}`);
      if (r.status === 'retry_later') { reasons.length = 0; break; }
    }
    if (!boughtAny && reasons.length) await skip(deps, n, reasons.join('; ').slice(0, 300), report);
  }
  return report;
}

type TryResult = { status: 'bought' } | { status: 'dry_run' } | { status: 'skip'; reason: string } | { status: 'retry_later'; reason: string } | { status: 'stop_cycle' };

function toItem(n: NewsRow) {
  return { id: n.id, provider: n.provider as never, sourceKey: n.source_key, sourceName: n.source_name, url: n.url, headline: n.headline, summary: n.summary, publishedAt: n.published_at, fetchedAt: n.fetched_at, symbols: n.symbols, kind: n.kind };
}

async function tryTicker(ctx: Ctx, n: NewsRow, ticker: string, report: BuyReport, refreshRules: () => Promise<void>): Promise<TryResult> {
  const { deps } = ctx;
  const s0 = ctx.settings;
  if (s0.excludedTickers.includes(ticker)) return { status: 'skip', reason: 'excluded by owner' };
  const ek = eventKey(ticker, n.headline);
  const dup = await isDuplicateEvent(deps, ticker, ek, n.headline);
  if (dup) return { status: 'skip', reason: dup };

  const asset = await deps.broker.getAsset(ticker);
  const snap = await deps.broker.getSnapshot(ticker);
  const uni = universeCheck(asset, snap, s0, ticker);
  if (!uni.ok) return { status: 'skip', reason: uni.reason };
  const move = dayMovePct(snap!);
  if (Math.abs(move) > Math.min(s0.maxDayMovePct, HARD.dayMovePctMax)) return { status: 'skip', reason: `already moved ${move.toFixed(1)}% today (limit ${s0.maxDayMovePct}%)` };
  const m = tickerMatchesItem(toItem(n), ticker, asset!.name);
  if (!m.ok) return { status: 'skip', reason: m.reason };

  // already holding or already buying this stock: one position per stock
  const open = await deps.store.select('positions', { where: { status: 'open' } });
  if (open.some((p) => p.symbol === ticker)) return { status: 'skip', reason: 'already holding this stock' };

  if (report.modelCalls >= MAX_MODEL_CALLS_PER_TICK) return { status: 'retry_later', reason: 'model call budget for this tick used' };
  const trust = await getTrust(deps.store, n.source_key);
  let decision;
  try {
    report.modelCalls++;
    decision = await callModelJson(deps, { purpose: 'decision', system: DECISION_SYSTEM, user: decisionUserPrompt(toItem(n), ticker, asset!, { sourceTrust: trust.score, sourceTrades: trust.trades }) }, DecisionSchema);
  } catch (e) {
    const me = e as ModelError;
    report.modelDown = me.kind === 'credits' ? 'OpenRouter credit is exhausted' : `model unavailable or returned unusable output (${me.message.slice(0, 120)})`;
    ctx.buysBlocked.add(report.modelDown);
    return { status: 'stop_cycle' };
  }
  if (decision.ticker !== ticker) return { status: 'skip', reason: `model answered for ${decision.ticker}, not ${ticker}` };
  if (decision.action !== 'buy') return { status: 'skip', reason: `model: ${decision.reason}`.slice(0, 200) };
  if (decision.rumour || decision.correction) return { status: 'skip', reason: 'model flagged rumour or correction' };
  if (decision.confidence < MIN_CONFIDENCE) return { status: 'skip', reason: `confidence ${decision.confidence.toFixed(2)} is below the ${MIN_CONFIDENCE} bar` };

  // A new email may have arrived while we were thinking: apply it before the order.
  await refreshRules();
  const s = ctx.settings;
  if (s.paused) return { status: 'stop_cycle' };
  if (s.excludedTickers.includes(ticker) || s.excludedSectors.includes(decision.sector)) return { status: 'skip', reason: `excluded by owner (${decision.sector})` };

  if (s.writtenRules.length) {
    try {
      const chk = await callModelJson(deps, { purpose: 'rulecheck', system: RULECHECK_SYSTEM, user: JSON.stringify({ rules: s.writtenRules.map((r) => r.text), proposal: { ticker, company: asset!.name, sector: decision.sector, reason: decision.reason } }) }, RuleCheckSchema);
      report.modelCalls++;
      if (chk.violates) return { status: 'skip', reason: `owner's written rule: ${chk.which ?? chk.why}`.slice(0, 200) };
    } catch { ctx.buysBlocked.add('written rules cannot be checked (model unavailable)'); return { status: 'stop_cycle' }; }
  }

  if (!(await deps.links.opens(n.url))) return { status: 'skip', reason: 'news link does not open' };

  // fresh broker state right before sizing: two decisions can never both spend the same cash
  const bs: BrokerState = await fetchBrokerState(ctx);
  if (buyGate(ctx, bs.account).length) return { status: 'stop_cycle' };
  const priceCache = new Map<string, number | null>();
  for (const o of bs.open.filter((o) => o.side === 'buy')) priceCache.set(o.symbol, (await deps.broker.getSnapshot(o.symbol))?.price ?? null);
  const pending = pendingBuyNotional(bs.open, (sym) => priceCache.get(sym) ?? null);
  if (pending.unknown.length) { ctx.buysBlocked.add(`cannot price pending orders (${pending.unknown.join(', ')})`); return { status: 'stop_cycle' }; }
  if (bs.positions.some((p) => p.symbol === ticker && p.qty !== 0) || pending.bySymbol.has(ticker)) return { status: 'skip', reason: 'already holding or buying this stock' };
  const size = sizeBuy({ account: bs.account, positions: bs.positions, pending, symbol: ticker, price: snap!.price, settings: s, trustMultiplier: trustMultiplier(trust.score) });
  if (size.qty < 1) return { status: 'skip', reason: size.reason ?? 'no room' };

  const res = await placeBuy(ctx, n, ticker, decision, size.qty, snap!.price, ek);
  if (res === 'duplicate') return { status: 'skip', reason: 'already acted on this event' };
  if (res === 'dry_run') { report.dryRun.push(`${ticker} x${size.qty}`); return { status: 'dry_run' }; }
  if (res === 'sent') { report.bought.push(`${ticker} x${size.qty}`); return { status: 'bought' }; }
  if (res === 'unknown') { report.bought.push(`${ticker} x${size.qty} (unconfirmed, reconciling)`); return { status: 'bought' }; }
  return { status: 'skip', reason: `broker rejected the order: ${res}` };
}

export async function placeBuy(ctx: Ctx, n: NewsRow, ticker: string, d: { reason: string; confidence: number; sector: string }, qty: number, price: number, ek: string): Promise<'sent' | 'dry_run' | 'duplicate' | 'unknown' | string> {
  const { store } = ctx.deps;
  // Spec rule 5: no news, no order. Everything stored comes from the fetched item.
  if (!n.url || !n.published_at || !n.source_key || !d.reason?.trim()) throw new Error('refusing to buy: news id, link, source, publish time and reason are all required');
  const nowIso = ctx.now.toISOString();
  const clientOrderId = clientOrderIdFor(ek, 'buy');
  const dec = await store.insert('decisions', {
    id: clientOrderId, event_key: ek, news_id: n.id, ticker, action: 'buy', reason: d.reason, confidence: d.confidence, sector: d.sector,
    news_url: n.url, news_source_key: n.source_key, news_source_name: n.source_name, news_published_at: n.published_at, outcome: 'intent', detail: null, created_at: nowIso,
  });
  if (!dec.inserted) return 'duplicate';
  const stopPrice = round2(price * (1 - Math.min(ctx.settings.stopLossPct, HARD.stopLossMax) / 100));
  const ord = await store.insert('orders', {
    client_order_id: clientOrderId, broker_order_id: null, position_id: null, symbol: ticker, side: 'buy', kind: 'buy', qty, status: 'intent', filled_qty: 0,
    filled_avg_price: null, stop_price: stopPrice, last_error: null, created_at: nowIso, updated_at: nowIso, exit_reason: null,
  });
  if (!ord.inserted) return 'duplicate';
  try {
    const o: BrokerOrder | 'dry_run' = await guardedSubmit(ctx, { clientOrderId, symbol: ticker, side: 'buy', qty, type: 'market', timeInForce: 'gtc', stopLoss: { stopPrice } });
    if (o === 'dry_run') {
      await store.update('orders', { client_order_id: clientOrderId }, { status: 'dry_run' });
      await store.update('decisions', { id: clientOrderId }, { outcome: 'dry_run', detail: 'ORDERS_ENABLED is off: nothing was sent' });
      await store.update('news_items', { id: n.id }, { status: 'considered' });
      return 'dry_run';
    }
    await store.update('orders', { client_order_id: clientOrderId }, { broker_order_id: o.id, status: o.status, filled_qty: o.filledQty, filled_avg_price: o.filledAvgPrice, updated_at: nowIso });
    await store.update('decisions', { id: clientOrderId }, { outcome: 'sent' });
    await store.update('news_items', { id: n.id }, { status: 'bought' });
    return 'sent';
  } catch (e) {
    const err = e as BrokerError;
    if (err instanceof BrokerError && (err.kind === 'rejected' || err.kind === 'insufficient' || err.kind === 'halted')) {
      await store.update('orders', { client_order_id: clientOrderId }, { status: 'rejected', last_error: err.message.slice(0, 200) });
      await store.update('decisions', { id: clientOrderId }, { outcome: 'rejected', detail: err.message.slice(0, 200) });
      return err.message.slice(0, 120);
    }
    if (err instanceof BrokerError && err.kind === 'duplicate') return 'duplicate';
    // timeout / unavailable: the order may or may not exist. Leave the intent; reconcile looks it up by client_order_id. Never resend.
    await store.update('orders', { client_order_id: clientOrderId }, { last_error: `unconfirmed: ${err.message}`.slice(0, 200) });
    return 'unknown';
  }
}
