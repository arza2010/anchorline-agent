import type { Account, AssetInfo, BrokerOrder, BrokerPosition, Snapshot } from './types';
import { HARD, type Settings } from './settings';

/** Notional of buy orders that have not filled yet (spec rule 4: cash minus pending buys). */
export function pendingBuyNotional(orders: BrokerOrder[], priceOf: (symbol: string) => number | null): { total: number; bySymbol: Map<string, number>; unknown: string[] } {
  const bySymbol = new Map<string, number>();
  const unknown: string[] = [];
  let total = 0;
  for (const o of orders) {
    if (o.side !== 'buy' || ['filled', 'canceled', 'rejected', 'expired', 'done_for_day', 'replaced'].includes(o.status)) continue;
    const remaining = o.qty - o.filledQty;
    if (remaining <= 0) continue;
    const px = priceOf(o.symbol);
    if (px === null) { unknown.push(o.symbol); continue; }
    const n = remaining * px;
    total += n;
    bySymbol.set(o.symbol, (bySymbol.get(o.symbol) ?? 0) + n);
  }
  return { total, bySymbol, unknown };
}

export interface SizeInput {
  account: Account;
  positions: BrokerPosition[];
  pending: { total: number; bySymbol: Map<string, number> };
  symbol: string;
  price: number;
  settings: Settings;
  trustMultiplier: number; // 0.2..1, never above 1 so it can only shrink the 7% cap
}
export interface SizeResult { qty: number; notional: number; limitedBy: 'stock_cap' | 'invested_cap' | 'cash' | 'none'; reason?: string }

/** Buy size in whole shares. Uses cash (not buying power) minus pending buys. */
export function sizeBuy(i: SizeInput): SizeResult {
  const { equity, cash } = i.account;
  if (equity <= 0) return { qty: 0, notional: 0, limitedBy: 'none', reason: 'equity is zero' };
  const posValue = i.positions.filter((p) => p.qty > 0).reduce((a, p) => a + p.marketValue, 0);
  const heldHere = i.positions.find((p) => p.symbol === i.symbol)?.marketValue ?? 0;
  const pendingHere = i.pending.bySymbol.get(i.symbol) ?? 0;
  const stockCapPct = Math.min(i.settings.buyPct, HARD.buyPctMax) * Math.min(1, Math.max(0.2, i.trustMultiplier));
  const byStock = (equity * stockCapPct) / 100 - heldHere - pendingHere;
  const byInvested = (equity * Math.min(i.settings.maxInvestedPct, HARD.investedMax)) / 100 - posValue - i.pending.total;
  const byCash = cash - i.pending.total;
  const slip = 1.005; // price may tick up before the fill
  const caps: [number, SizeResult['limitedBy']][] = [[byStock, 'stock_cap'], [byInvested, 'invested_cap'], [byCash, 'cash']];
  const [notional, limitedBy] = caps.reduce((a, b) => (b[0] < a[0] ? b : a));
  const qty = Math.floor(Math.max(0, notional) / (i.price * slip));
  if (qty < 1) return { qty: 0, notional: 0, limitedBy, reason: `no room: ${limitedBy} leaves $${Math.max(0, notional).toFixed(0)} (one share is $${i.price.toFixed(2)})` };
  return { qty, notional: qty * i.price, limitedBy };
}

const NOT_COMMON_STOCK = /\b(ETF|ETN|ETP|FUND|TRUST UNITS?|ULTRA\w*|PROSHARES|DIREXION|ISHARES|SPDR|VANGUARD|LEVERAGED|INVERSE|BULL|BEAR|[23]X|-[123]X|WARRANTS?|RIGHTS?|PREFERRED|DEPOSITARY|NOTES?|UNITS?)\b/i;
const DENYLIST = new Set(['TQQQ', 'SQQQ', 'SOXL', 'SOXS', 'UVXY', 'SVXY', 'SPXU', 'SPXL', 'UPRO', 'TNA', 'TZA', 'LABU', 'LABD', 'FNGU', 'FNGD', 'TECL', 'TECS', 'NUGT', 'DUST', 'JNUG', 'JDST', 'SH', 'SDS', 'QID', 'QLD', 'SSO', 'DDM', 'GDX', 'SPY', 'QQQ', 'IWM', 'DIA']);
const OTC = /OTC|PINK/i;

export function universeCheck(a: AssetInfo | null, s: Snapshot | null, settings: Settings, symbol: string): { ok: true } | { ok: false; reason: string } {
  if (!a) return { ok: false, reason: 'asset not found at broker' };
  if (!a.tradable) return { ok: false, reason: 'not tradable' };
  if (a.assetClass !== 'us_equity') return { ok: false, reason: `asset class ${a.assetClass}, not US equity` };
  if (OTC.test(a.exchange)) return { ok: false, reason: `exchange ${a.exchange} is not a major US exchange` };
  if (DENYLIST.has(symbol.toUpperCase()) || NOT_COMMON_STOCK.test(a.name)) return { ok: false, reason: `not a plain common stock (${a.name})` };
  if (!s) return { ok: false, reason: 'no price data' };
  if (!(s.price > Math.max(settings.minPrice, HARD.minPriceFloor))) return { ok: false, reason: `price $${s.price} is not above $${Math.max(settings.minPrice, HARD.minPriceFloor)}` };
  if (!(s.avgDailyVolume > Math.max(settings.minAvgVolume, HARD.minVolumeFloor))) return { ok: false, reason: `average volume ${Math.round(s.avgDailyVolume)} is not above ${Math.max(settings.minAvgVolume, HARD.minVolumeFloor)}` };
  return { ok: true };
}

export function dayMovePct(s: Snapshot) { return s.prevClose > 0 ? ((s.price / s.prevClose) - 1) * 100 : 0; }

export function newsAgeHours(publishedAt: string, now: Date) { return (now.getTime() - new Date(publishedAt).getTime()) / 3_600_000; }

export function trustMultiplier(score: number) { return Math.min(1, Math.max(0.2, score / 0.5)); }

/** Day-loss circuit breaker uses Alpaca's own previous-close equity. */
export function dayLossHalted(a: Pick<Account, 'equity' | 'lastEquity'>, settings: Settings) {
  if (a.lastEquity <= 0) return false;
  return (a.equity / a.lastEquity - 1) * 100 <= -Math.min(settings.dayLossHaltPct, HARD.dayLossHaltMax);
}
