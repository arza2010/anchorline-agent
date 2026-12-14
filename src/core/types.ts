// Shared domain types. Money in USD floats (paper account); percentages are plain numbers (7 = 7%).
export type Iso = string;
export type DateStr = string; // YYYY-MM-DD

export interface Account {
  accountNumber: string;
  equity: number;
  cash: number;
  buyingPower: number; // NEVER used for sizing (spec rule 4); kept only so tests can prove that
  lastEquity: number;
}
export interface BrokerPosition {
  symbol: string;
  qty: number; // negative = short
  avgEntryPrice: number;
  marketValue: number;
  currentPrice: number;
}
export type OrderStatus =
  | 'new' | 'accepted' | 'pending_new' | 'partially_filled' | 'filled' | 'canceled'
  | 'pending_cancel' | 'rejected' | 'expired' | 'held' | 'done_for_day' | 'replaced';
export const TERMINAL_STATUSES: OrderStatus[] = ['filled', 'canceled', 'rejected', 'expired', 'done_for_day', 'replaced'];
export const isTerminal = (s: string) => (TERMINAL_STATUSES as string[]).includes(s);
export interface BrokerOrder {
  id: string;
  clientOrderId: string;
  symbol: string;
  side: 'buy' | 'sell';
  type: 'market' | 'stop' | 'limit';
  qty: number;
  filledQty: number;
  filledAvgPrice: number | null;
  status: OrderStatus;
  stopPrice: number | null;
  submittedAt: Iso;
  filledAt: Iso | null;
  legs?: BrokerOrder[];
}
export interface OrderRequest {
  clientOrderId: string;
  symbol: string;
  side: 'buy' | 'sell';
  qty: number;
  type: 'market' | 'stop';
  stopPrice?: number;
  timeInForce: 'day' | 'gtc';
  /** One-triggers-other: the stop leg is placed by the broker when the buy fills. */
  stopLoss?: { stopPrice: number };
}
export interface MarketClock { isOpen: boolean; now: Iso; nextOpen: Iso; nextClose: Iso }
export interface CalendarDay { date: DateStr; open: Iso; close: Iso } // instants, not wall-clock strings
export interface Snapshot {
  symbol: string;
  price: number;
  prevClose: number;
  avgDailyVolume: number;
}
export interface AssetInfo { symbol: string; name: string; tradable: boolean; assetClass: string; exchange: string }

export type NewsKind = 'company' | 'macro';
export interface NewsItem {
  id: string; // provider:nativeId, globally unique
  provider: 'alpaca' | 'sec' | 'fed' | 'bls' | 'bea' | 'press';
  /** Trust-score key. Alpaca items: alpaca:<publisher/author>. */
  sourceKey: string;
  sourceName: string;
  url: string;
  headline: string;
  summary: string;
  publishedAt: Iso;
  fetchedAt: Iso;
  symbols: string[];
  kind: NewsKind;
}

export class BrokerError extends Error {
  constructor(public kind: 'rejected' | 'halted' | 'unavailable' | 'duplicate' | 'insufficient' | 'timeout', msg: string) {
    super(msg);
  }
}
export class ModelError extends Error {
  constructor(public kind: 'unavailable' | 'credits' | 'bad_output', msg: string) {
    super(msg);
  }
}
export class FeedError extends Error {}
