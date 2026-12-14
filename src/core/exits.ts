import { randomUUID } from 'node:crypto';
import type { Ctx } from './ctx';
import type { BrokerOrder, BrokerPosition } from './types';
import { BrokerError, isTerminal } from './types';
import type { OrderRow, PositionRow } from './schema';
import { etDate } from './time';
import { flattenDates, round2 } from './rules';
import { HARD } from './settings';
import { raiseAlert } from './alerts';
import { fetchBrokerState, type BrokerState } from './reconcile';

export type ExitReason = 'software_stop' | 'sell_all' | 'excluded' | 'flatten' | 'sell_by' | 'trim';
export interface Due { reason: ExitReason; trimQty?: number }

export function isDue(ctx: Ctx, p: PositionRow, b: BrokerPosition, equity: number): Due | null {
  const s = ctx.settings;
  const today = etDate(ctx.now);
  const stopLevel = p.entry_price * (1 - Math.min(s.stopLossPct, HARD.stopLossMax) / 100);
  if (b.currentPrice <= stopLevel) return { reason: 'software_stop' };
  if (s.sellAllRequestedAt && p.entry_at <= s.sellAllRequestedAt) return { reason: 'sell_all' };
  if (s.excludedTickers.includes(p.symbol) || s.excludedSectors.includes(p.sector)) return { reason: 'excluded' };
  if (flattenDates(s, ctx.cal).some((d) => d >= p.entry_date && d <= today)) return { reason: 'flatten' };
  if (p.sell_by <= today) return { reason: 'sell_by' };
  const pct = (b.marketValue / equity) * 100;
  const trigger = Math.min(s.trimTriggerPct, HARD.trimTriggerMax);
  if (pct > trigger) {
    const targetValue = (equity * Math.min(s.buyPct, HARD.buyPctMax)) / 100;
    const trimQty = Math.ceil((b.marketValue - targetValue) / b.currentPrice);
    return { reason: 'trim', trimQty: Math.max(1, Math.min(trimQty, b.qty)) };
  }
  return null;
}

export interface ExitReport { attempted: string[]; waiting: string[]; failed: { symbol: string; why: string }[]; alreadyFlat: string[] }

/** Submit helper that honours ORDERS_ENABLED: with orders off nothing is ever sent to the broker. */
export async function guardedSubmit(ctx: Ctx, req: Parameters<Ctx['deps']['broker']['submitOrder']>[0]): Promise<BrokerOrder | 'dry_run'> {
  if (!ctx.deps.env.ordersEnabled) return 'dry_run';
  return ctx.deps.broker.submitOrder(req);
}

async function cancelStopsAndWait(ctx: Ctx, symbol: string, open: BrokerOrder[]): Promise<boolean> {
  const { broker, clock } = ctx.deps;
  const stops = open.filter((o) => o.symbol === symbol && o.side === 'sell' && o.type === 'stop');
  for (const o of stops) {
    try { await broker.cancelOrder(o.id); } catch (e) { if (!(e instanceof BrokerError && e.kind === 'rejected')) throw e; /* already done */ }
  }
  for (let i = 0; i < 4; i++) {
    const now = await broker.listOrders({ status: 'open' });
    if (!now.some((o) => o.symbol === symbol && o.side === 'sell' && o.type === 'stop' && !isTerminal(o.status))) return true;
    await clock.sleep(1_000);
  }
  return false;
}

/** Runs every due exit. Cancels the protective stop first, re-reads the position, never sells more than is held. */
export async function runExits(ctx: Ctx, bs: BrokerState): Promise<{ report: ExitReport; bs: BrokerState }> {
  const { store, broker } = ctx.deps;
  const report: ExitReport = { attempted: [], waiting: [], failed: [], alreadyFlat: [] };
  const open = await store.select('positions', { where: { status: 'open' } });
  const orders = await store.select('orders');
  const bpos = new Map(bs.positions.map((p) => [p.symbol, p]));
  for (const p of open) {
    if (ctx.deadline.expired(8_000)) { report.waiting.push(`${p.symbol} (out of time, resumes next tick)`); continue; }
    const b = bpos.get(p.symbol);
    if (!b || b.qty <= 0) continue;
    const due = isDue(ctx, p, b, bs.account.equity);
    if (!due) continue;
    const mine = orders.filter((o) => o.symbol === p.symbol && o.side === 'sell' && o.kind !== 'stop');
    if (mine.some((o) => !isTerminal(o.status) && o.status !== 'abandoned' && o.status !== 'dry_run')) { report.waiting.push(`${p.symbol} (sell already in flight)`); continue; }

    try {
      const stopsGone = await cancelStopsAndWait(ctx, p.symbol, bs.open);
      if (!stopsGone) { report.waiting.push(`${p.symbol} (stop still cancelling)`); continue; }
      // the stop may have filled while we cancelled: re-read before selling anything
      const fresh = (await broker.getPositions()).find((x) => x.symbol === p.symbol);
      if (!fresh || fresh.qty <= 0) { report.alreadyFlat.push(p.symbol); continue; }
      const want = due.reason === 'trim' ? due.trimQty! : fresh.qty;
      const qty = Math.min(want, fresh.qty); // never more than held: no short positions
      const kind: OrderRow['kind'] = due.reason === 'trim' && qty < fresh.qty ? 'trim' : 'sell';
      const attempt = mine.length + 1;
      const clientOrderId = `sell-${p.id}-${attempt}`;
      const nowIso = ctx.now.toISOString();
      const row: OrderRow = { client_order_id: clientOrderId, broker_order_id: null, position_id: p.id, symbol: p.symbol, side: 'sell', kind, qty, status: 'intent', filled_qty: 0, filled_avg_price: null, stop_price: null, last_error: null, created_at: nowIso, updated_at: nowIso, exit_reason: due.reason };
      const ins = await store.insert('orders', row);
      if (!ins.inserted) { report.waiting.push(`${p.symbol} (sell ${clientOrderId} already recorded)`); continue; }
      report.attempted.push(`${p.symbol} ${due.reason}`);
      try {
        const o = await guardedSubmit(ctx, { clientOrderId, symbol: p.symbol, side: 'sell', qty, type: 'market', timeInForce: 'day' });
        if (o === 'dry_run') await store.update('orders', { client_order_id: clientOrderId }, { status: 'dry_run', updated_at: nowIso });
        else await store.update('orders', { client_order_id: clientOrderId }, { broker_order_id: o.id, status: o.status, filled_qty: o.filledQty, filled_avg_price: o.filledAvgPrice, updated_at: nowIso });
      } catch (e) {
        const err = e as BrokerError;
        const terminal = e instanceof BrokerError && (err.kind === 'rejected' || err.kind === 'halted' || err.kind === 'insufficient');
        await store.update('orders', { client_order_id: clientOrderId }, { status: terminal ? 'rejected' : 'intent', last_error: err.message.slice(0, 200), updated_at: nowIso });
        report.failed.push({ symbol: p.symbol, why: err.message });
        await raiseAlert(ctx.deps, `exit-failed-${p.symbol}-${etDate(ctx.now)}`, 'exit failed', `Could not sell ${p.symbol} (${due.reason}): ${err.message}. Will retry on the next tick.`);
      }
    } catch (e) {
      report.failed.push({ symbol: p.symbol, why: (e as Error).message });
    }
  }
  return { report, bs: report.attempted.length || report.alreadyFlat.length ? await fetchBrokerState(ctx) : bs };
}

/** Every open position must have a protective stop for its full quantity. Skips symbols with a sell in flight. */
export async function ensureStops(ctx: Ctx, bs: BrokerState): Promise<string[]> {
  const { store } = ctx.deps;
  const placed: string[] = [];
  const open = await store.select('positions', { where: { status: 'open' } });
  const rows = await store.select('orders');
  for (const p of open) {
    const b = bs.positions.find((x) => x.symbol === p.symbol);
    if (!b || b.qty <= 0) continue;
    const inflight = bs.open.some((o) => o.symbol === p.symbol && o.side === 'sell' && o.type !== 'stop') || rows.some((r) => r.symbol === p.symbol && r.side === 'sell' && r.kind !== 'stop' && r.status === 'intent');
    if (inflight) continue;
    const covered = bs.open.filter((o) => o.symbol === p.symbol && o.side === 'sell' && o.type === 'stop').reduce((a, o) => a + (o.qty - o.filledQty), 0);
    const need = b.qty - covered;
    if (need <= 0) continue;
    const stopPrice = round2(p.entry_price * (1 - Math.min(ctx.settings.stopLossPct, HARD.stopLossMax) / 100));
    if (b.currentPrice <= stopPrice) continue; // already through the stop: the software stop in runExits sells it
    const clientOrderId = `stop-${p.id}-${randomUUID().slice(0, 8)}`;
    const nowIso = ctx.now.toISOString();
    await store.insert('orders', { client_order_id: clientOrderId, broker_order_id: null, position_id: p.id, symbol: p.symbol, side: 'sell', kind: 'stop', qty: need, status: 'intent', filled_qty: 0, filled_avg_price: null, stop_price: stopPrice, last_error: null, created_at: nowIso, updated_at: nowIso, exit_reason: null });
    try {
      const o = await guardedSubmit(ctx, { clientOrderId, symbol: p.symbol, side: 'sell', qty: need, type: 'stop', stopPrice, timeInForce: 'gtc' });
      if (o === 'dry_run') await store.update('orders', { client_order_id: clientOrderId }, { status: 'dry_run' });
      else { await store.update('orders', { client_order_id: clientOrderId }, { broker_order_id: o.id, status: o.status, updated_at: nowIso }); placed.push(p.symbol); }
    } catch (e) {
      await store.update('orders', { client_order_id: clientOrderId }, { status: 'rejected', last_error: (e as Error).message.slice(0, 200) });
      await raiseAlert(ctx.deps, `stop-failed-${p.symbol}-${etDate(ctx.now)}`, 'stop order failed', `Could not place the protective stop for ${p.symbol}: ${(e as Error).message}`);
    }
  }
  return placed;
}
