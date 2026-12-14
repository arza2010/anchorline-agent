import type { Deps } from './interfaces';
import { BrokerError, isTerminal } from './types';
import { TradingCalendar, addDays, etDate } from './time';
import { DEFAULT_SETTINGS } from './settings';
import { computeSellBy } from './rules';
import { assertPaperBroker } from './guards';

/**
 * Database unreachable. The broker still knows what we hold and when each buy filled, so due exits can still run from broker data alone.
 * Uses the DEFAULT rules (an email may have tightened them; that cannot be read now), the default stop level, and a per-day client_order_id
 * so two overlapping emergency ticks cannot both sell.
 */
export async function emergencyExits(deps: Deps): Promise<string[]> {
  assertPaperBroker(deps.broker.baseUrl);
  if (!deps.env.ordersEnabled) return [];
  const clock = await deps.broker.getClock();
  if (!clock.isOpen) return [];
  const now = deps.clock.now();
  const today = etDate(now);
  const cal = new TradingCalendar(await deps.broker.getCalendar(addDays(today, -21), addDays(DEFAULT_SETTINGS.endDate, 14)));
  const positions = (await deps.broker.getPositions()).filter((p) => p.qty > 0);
  const orders = await deps.broker.listOrders({ status: 'all', sinceIso: new Date(now.getTime() - 21 * 86400_000).toISOString(), limit: 500 });
  const sold: string[] = [];
  for (const p of positions) {
    const buy = orders.filter((o) => o.side === 'buy' && o.symbol === p.symbol && o.filledQty > 0 && o.filledAt).sort((a, b) => b.filledAt!.localeCompare(a.filledAt!))[0];
    if (!buy) continue; // cannot tell when it was bought: leave it to the normal path once the database is back
    const entryDate = etDate(buy.filledAt!);
    const sellBy = computeSellBy(entryDate, DEFAULT_SETTINGS, cal);
    const throughStop = p.currentPrice <= p.avgEntryPrice * (1 - DEFAULT_SETTINGS.stopLossPct / 100);
    if (!(sellBy <= today || throughStop)) continue;
    for (const o of orders.filter((x) => x.symbol === p.symbol && x.side === 'sell' && x.type === 'stop' && !isTerminal(x.status) && x.status !== 'held')) {
      try { await deps.broker.cancelOrder(o.id); } catch { /* already gone */ }
    }
    for (let i = 0; i < 4; i++) {
      const open = await deps.broker.listOrders({ status: 'open' });
      if (!open.some((x) => x.symbol === p.symbol && x.side === 'sell' && x.type === 'stop')) break;
      await deps.clock.sleep(1000);
    }
    const fresh = (await deps.broker.getPositions()).find((x) => x.symbol === p.symbol);
    if (!fresh || fresh.qty <= 0) continue;
    try {
      await deps.broker.submitOrder({ clientOrderId: `emerg-${p.symbol}-${today}`, symbol: p.symbol, side: 'sell', qty: fresh.qty, type: 'market', timeInForce: 'day' });
      sold.push(p.symbol);
    } catch (e) { if (!(e instanceof BrokerError && e.kind === 'duplicate')) throw e; }
  }
  return sold;
}
