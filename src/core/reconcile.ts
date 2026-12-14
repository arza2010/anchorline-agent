import type { Ctx } from './ctx';
import type { Account, BrokerOrder, BrokerPosition } from './types';
import { isTerminal } from './types';
import { etDate } from './time';
import { computeSellBy } from './rules';
import { recordTradeForTrust } from './trust';
import type { OrderRow, PositionRow } from './schema';

export interface BrokerState { account: Account; positions: BrokerPosition[]; orders: BrokerOrder[]; open: BrokerOrder[] }

export async function fetchBrokerState(ctx: Ctx): Promise<BrokerState> {
  const { broker } = ctx.deps;
  const since = new Date(ctx.now.getTime() - 14 * 86400_000).toISOString();
  const account = await broker.getAccount();
  const positions = await broker.getPositions();
  const orders = flatten(await broker.listOrders({ status: 'all', sinceIso: since, limit: 500 }));
  return { account, positions, orders, open: orders.filter((o) => !isTerminal(o.status) && o.status !== 'held') };
}
function flatten(list: BrokerOrder[]): BrokerOrder[] {
  const out = new Map<string, BrokerOrder>();
  for (const o of list) { out.set(o.id, o); for (const l of o.legs ?? []) out.set(l.id, l); }
  return [...out.values()];
}

export interface ReconcileResult { opened: string[]; closed: string[]; abandoned: string[]; unmanaged: string[]; shorts: string[] }

const INTENT_GRACE_MS = 3 * 60_000;

/** Makes our records match Alpaca. Never sends orders. Idempotent: safe to run twice in a row. */
export async function reconcile(ctx: Ctx, bs: BrokerState): Promise<ReconcileResult> {
  const { store } = ctx.deps;
  const nowIso = ctx.now.toISOString();
  const res: ReconcileResult = { opened: [], closed: [], abandoned: [], unmanaged: [], shorts: [] };
  const openPositions = (await store.select('positions', { where: { status: 'open' } }));

  // 1. orders: broker truth -> local rows (also adopts OTO stop legs we did not create)
  const localOrders = new Map((await store.select('orders')).map((o) => [o.client_order_id, o]));
  for (const o of bs.orders) {
    const local = localOrders.get(o.clientOrderId);
    if (local) {
      await store.update('orders', { client_order_id: o.clientOrderId }, {
        broker_order_id: o.id, status: o.status, filled_qty: o.filledQty, filled_avg_price: o.filledAvgPrice, qty: o.qty, stop_price: o.stopPrice ?? local.stop_price, updated_at: nowIso,
      });
    } else {
      const pos = openPositions.find((p) => p.symbol === o.symbol);
      const row: OrderRow = {
        client_order_id: o.clientOrderId, broker_order_id: o.id, position_id: pos?.id ?? null, symbol: o.symbol, side: o.side,
        kind: o.side === 'buy' ? 'buy' : o.type === 'stop' ? 'stop' : 'sell', qty: o.qty, status: o.status, filled_qty: o.filledQty,
        filled_avg_price: o.filledAvgPrice, stop_price: o.stopPrice, last_error: null, created_at: o.submittedAt, updated_at: nowIso, exit_reason: null,
      };
      await store.insert('orders', row);
    }
  }

  // 2. intents that never reached the broker: never resend blindly
  const known = new Set(bs.orders.map((o) => o.clientOrderId));
  for (const row of await store.select('orders', { where: { status: 'intent' } })) {
    if (known.has(row.client_order_id)) continue;
    let existing: BrokerOrder | null = null;
    try { existing = await ctx.deps.broker.getOrderByClientId(row.client_order_id); } catch { continue; }
    if (existing) continue; // will be picked up next pass
    if (ctx.now.getTime() - new Date(row.created_at).getTime() < INTENT_GRACE_MS) continue;
    await store.update('orders', { client_order_id: row.client_order_id }, { status: 'abandoned', last_error: 'never reached the broker; not resent', updated_at: nowIso });
    if (row.kind === 'buy') await store.update('decisions', { id: row.client_order_id }, { outcome: 'abandoned' });
    res.abandoned.push(row.client_order_id);
  }

  // 3. decisions follow their buy orders
  const orderRows = await store.select('orders');
  for (const o of orderRows.filter((r) => r.kind === 'buy')) {
    const outcome = o.filled_qty > 0 ? 'filled' : o.status === 'rejected' || o.status === 'canceled' || o.status === 'expired' ? 'rejected' : null;
    if (outcome) await store.update('decisions', { id: o.client_order_id }, { outcome });
  }

  // 4. open / grow positions from filled buys
  const spy = await safeSpy(ctx);
  for (const o of orderRows.filter((r) => r.kind === 'buy' && r.filled_qty > 0)) {
    const posId = `pos-${o.client_order_id}`;
    const dec = await store.get('decisions', { id: o.client_order_id });
    if (!dec) continue; // a buy we did not make: shows up as unmanaged below
    const bo = bs.orders.find((b) => b.clientOrderId === o.client_order_id);
    const entryAt = bo?.filledAt ?? nowIso;
    const entryDate = etDate(entryAt);
    const existing = await store.get('positions', { id: posId });
    if (!existing) {
      const news = await store.get('news_items', { id: dec.news_id });
      const p: PositionRow = {
        id: posId, symbol: o.symbol, status: 'open', qty: o.filled_qty, entry_qty: o.filled_qty, entry_price: o.filled_avg_price ?? 0, entry_at: entryAt, entry_date: entryDate,
        sell_by: computeSellBy(entryDate, ctx.settings, ctx.cal), sector: dec.sector, decision_id: dec.id, event_key: dec.event_key,
        news_id: dec.news_id, news_url: dec.news_url, news_source_key: dec.news_source_key, news_source_name: dec.news_source_name,
        news_headline: news?.headline ?? '', news_published_at: dec.news_published_at, reason: dec.reason,
        spy_entry: spy, exit_price: null, exit_at: null, exit_reason: null, trim_pnl: 0, realized_pnl: null, return_pct: null, spy_return_pct: null, period: null,
      };
      await store.insert('positions', p);
      await store.update('news_items', { id: dec.news_id }, { status: 'bought' });
      res.opened.push(posId);
    } else if (existing.status === 'open' && (existing.entry_qty !== o.filled_qty || existing.entry_price !== (o.filled_avg_price ?? 0))) {
      await store.update('positions', { id: posId }, { entry_qty: o.filled_qty, entry_price: o.filled_avg_price ?? existing.entry_price });
    }
  }

  // 5. trims: realised part of a partial sale
  const positions = await store.select('positions', { where: { status: 'open' } });
  for (const p of positions) {
    const trimPnl = orderRows.filter((r) => r.kind === 'trim' && r.symbol === p.symbol && r.position_id === p.id && r.filled_qty > 0)
      .reduce((a, r) => a + ((r.filled_avg_price ?? p.entry_price) - p.entry_price) * r.filled_qty, 0);
    if (Math.abs(trimPnl - p.trim_pnl) > 1e-9) await store.update('positions', { id: p.id }, { trim_pnl: trimPnl });
    p.trim_pnl = trimPnl;
  }

  // 6. positions that the broker no longer holds are closed from the fills; others follow the broker's quantity
  const bpos = new Map(bs.positions.map((p) => [p.symbol, p]));
  for (const p of positions) {
    const b = bpos.get(p.symbol);
    if (b && b.qty > 0) {
      const sellBy = computeSellBy(p.entry_date, ctx.settings, ctx.cal);
      if (p.qty !== b.qty || p.sell_by !== sellBy) await store.update('positions', { id: p.id }, { qty: b.qty, sell_by: sellBy });
      continue;
    }
    const inflightEntry = orderRows.some((r) => r.kind === 'buy' && `pos-${r.client_order_id}` === p.id && !isTerminal(r.status));
    if (inflightEntry && !b) continue; // partial fill, broker position not visible yet
    if (await closePosition(ctx, p, bs, orderRows, spy)) res.closed.push(p.id);
  }

  // 7. anything at the broker we do not manage
  const managed = new Set((await store.select('positions', { where: { status: 'open' } })).map((p) => p.symbol));
  for (const b of bs.positions) {
    if (b.qty < 0) res.shorts.push(b.symbol);
    else if (b.qty > 0 && !managed.has(b.symbol)) res.unmanaged.push(b.symbol);
  }
  return res;
}

async function safeSpy(ctx: Ctx): Promise<number | null> {
  try { return (await ctx.deps.broker.getSnapshot('SPY'))?.price ?? null; } catch { return null; }
}

async function closePosition(ctx: Ctx, p: PositionRow, bs: BrokerState, rows: OrderRow[], spyNow: number | null): Promise<boolean> {
  const { store } = ctx.deps;
  const kinds = new Map(rows.map((r) => [r.client_order_id, r]));
  const sells = bs.orders.filter((o) => o.side === 'sell' && o.symbol === p.symbol && o.filledQty > 0 && (o.filledAt ?? '') >= p.entry_at && kinds.get(o.clientOrderId)?.kind !== 'trim');
  if (!sells.length) {
    const pending = bs.orders.some((o) => o.side === 'sell' && o.symbol === p.symbol && !isTerminal(o.status) && o.status !== 'held');
    if (pending) return false;
    // flat at the broker but no fill we can attribute: close with what we know and tell the owner
    await finishClose(ctx, p, p.entry_price, ctx.now.toISOString(), 'unknown', p.qty, spyNow);
    return true;
  }
  const qty = sells.reduce((a, o) => a + o.filledQty, 0);
  const avg = sells.reduce((a, o) => a + o.filledQty * (o.filledAvgPrice ?? 0), 0) / qty;
  const last = sells.map((o) => o.filledAt!).sort().pop()!;
  const stopFill = sells.find((o) => o.type === 'stop');
  let reason = kinds.get(sells.find((o) => o.type !== 'stop')?.clientOrderId ?? '')?.exit_reason ?? 'planned';
  if (stopFill) reason = (stopFill.stopPrice !== null && avg < stopFill.stopPrice * 0.995) ? 'gap' : 'stop';
  await finishClose(ctx, p, avg, last, reason, qty, spyNow);
  return true;
}

async function finishClose(ctx: Ctx, p: PositionRow, exitPrice: number, exitAt: string, reason: string, closedQty: number, spyNow: number | null) {
  const { store } = ctx.deps;
  const fresh = await store.get('positions', { id: p.id });
  if (!fresh || fresh.status === 'closed') return; // already closed by an earlier pass: trust must not move twice
  const realized = (exitPrice - p.entry_price) * closedQty + p.trim_pnl;
  const basis = p.entry_qty * p.entry_price;
  const ret = basis > 0 ? (realized / basis) * 100 : 0;
  const spyRet = p.spy_entry && spyNow ? (spyNow / p.spy_entry - 1) * 100 : null;
  const exitDate = etDate(exitAt);
  const pilotEnd = ctx.cal.lastTradingDayOnOrBefore(ctx.settings.pilotEndDate);
  const closed: PositionRow = { ...p, status: 'closed', qty: 0, exit_price: exitPrice, exit_at: exitAt, exit_reason: reason, realized_pnl: realized, return_pct: ret, spy_return_pct: spyRet, period: exitDate <= pilotEnd ? 'pilot' : 'extended' };
  await store.update('positions', { id: p.id }, closed);
  await recordTradeForTrust(store, closed, ctx.now.toISOString());
}
