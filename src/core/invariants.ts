import type { Ctx } from './ctx';
import type { BrokerState } from './reconcile';
import { HARD } from './settings';
import { etDate } from './time';
import { assertPaperBroker } from './guards';

export interface Breach { key: string; message: string }

/** Checked on every tick. Any breach stops new buys (exits keep running) and emails the owner. */
export async function checkInvariants(ctx: Ctx, bs: BrokerState, extra: { unmanaged: string[]; shorts: string[] }): Promise<Breach[]> {
  const out: Breach[] = [];
  const { account, positions } = bs;
  const today = etDate(ctx.now);
  try { assertPaperBroker(ctx.deps.broker.baseUrl); } catch (e) { out.push({ key: 'not-paper', message: (e as Error).message }); }
  if (account.cash < 0) out.push({ key: 'negative-cash', message: `Cash is negative ($${account.cash.toFixed(2)}).` });
  for (const p of positions) {
    const pct = (p.marketValue / account.equity) * 100;
    if (p.qty > 0 && pct > HARD.positionHardPct) out.push({ key: `over-10-${p.symbol}`, message: `${p.symbol} is ${pct.toFixed(1)}% of the account (limit ${HARD.positionHardPct}%).` });
  }
  for (const s of extra.shorts) out.push({ key: `short-${s}`, message: `Short position in ${s}. The agent never shorts.` });
  for (const s of extra.unmanaged) out.push({ key: `unmanaged-${s}`, message: `Broker holds ${s} but the agent has no record of buying it.` });
  const invested = positions.filter((p) => p.qty > 0).reduce((a, p) => a + p.marketValue, 0) / account.equity * 100;
  const investedLimit = Math.min(ctx.settings.maxInvestedPct, HARD.investedMax);
  if (invested > investedLimit + 5) out.push({ key: 'invested-high', message: `Invested ${invested.toFixed(1)}% (limit ${investedLimit}%, 5 points of price drift tolerated).` });
  const open = await ctx.deps.store.select('positions', { where: { status: 'open' } });
  const openOrders = bs.open;
  for (const p of open) {
    const dayNo = ctx.cal.tradingDaysBetween(p.entry_date, today) + 1;
    if (dayNo > HARD.holdTradingDaysMax) out.push({ key: `held-too-long-${p.symbol}`, message: `${p.symbol} has been held into trading day ${dayNo} (maximum ${HARD.holdTradingDaysMax}).` });
    if (!p.news_url || !p.news_id || !p.news_source_key || !p.news_published_at || !p.reason) out.push({ key: `no-news-${p.symbol}`, message: `${p.symbol} is held without a complete news record.` });
    const b = positions.find((x) => x.symbol === p.symbol);
    if (b && b.qty > 0 && ctx.market.isOpen) {
      const covered = openOrders.filter((o) => o.symbol === p.symbol && o.side === 'sell' && o.type === 'stop').reduce((a, o) => a + (o.qty - o.filledQty), 0);
      const exiting = openOrders.some((o) => o.symbol === p.symbol && o.side === 'sell' && o.type !== 'stop');
      if (covered < b.qty && !exiting && ctx.deps.env.ordersEnabled) out.push({ key: `no-stop-${p.symbol}`, message: `${p.symbol} has no protective stop order for its full size.` });
    }
  }
  return out;
}
