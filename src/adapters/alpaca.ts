import type { Broker } from '../core/interfaces';
import { assertPaperBroker } from '../core/guards';
import { etWallToInstant } from '../core/time';
import { BrokerError, type Account, type AssetInfo, type BrokerOrder, type BrokerPosition, type CalendarDay, type DateStr, type Iso, type MarketClock, type OrderRequest, type OrderStatus, type Snapshot } from '../core/types';
import { httpJson } from './http';

const DATA = 'https://data.alpaca.markets';
const num = (v: unknown): number => (v === null || v === undefined || v === '' ? 0 : Number(v));

/** Alpaca PAPER broker. The constructor refuses any other host or any live-looking key. */
export class AlpacaBroker implements Broker {
  readonly baseUrl: string;
  constructor(baseUrl: string, private keyId: string, private secret: string, private dataFeed = process.env.ALPACA_DATA_FEED ?? 'iex') {
    assertPaperBroker(baseUrl, keyId);
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }
  private headers() { return { 'APCA-API-KEY-ID': this.keyId, 'APCA-API-SECRET-KEY': this.secret, 'content-type': 'application/json' }; }
  private async call(base: string, path: string, init: RequestInit = {}): Promise<unknown> {
    let r;
    try { r = await httpJson(base + path, { ...init, headers: this.headers() }); } catch (e) { throw new BrokerError('unavailable', `network: ${(e as Error).name}`); }
    if (r.status >= 200 && r.status < 300) return r.body;
    const msg = String((r.body as { message?: string } | null)?.message ?? r.text).slice(0, 200);
    if (r.status === 429 || r.status >= 500) throw new BrokerError('unavailable', `HTTP ${r.status}: ${msg}`);
    if (r.status === 422 && /client_order_id/i.test(msg) && /unique|already/i.test(msg)) throw new BrokerError('duplicate', msg);
    if (/halt/i.test(msg)) throw new BrokerError('halted', msg);
    if (/insufficient/i.test(msg)) throw new BrokerError('insufficient', msg);
    throw new BrokerError('rejected', `HTTP ${r.status}: ${msg}`);
  }
  private mapOrder(o: Record<string, unknown>): BrokerOrder {
    const legs = Array.isArray(o.legs) ? (o.legs as Record<string, unknown>[]).map((l) => this.mapOrder(l)) : undefined;
    return {
      id: String(o.id), clientOrderId: String(o.client_order_id), symbol: String(o.symbol), side: o.side as 'buy' | 'sell', type: o.type as BrokerOrder['type'],
      qty: num(o.qty), filledQty: num(o.filled_qty), filledAvgPrice: o.filled_avg_price == null ? null : num(o.filled_avg_price),
      status: String(o.status) as OrderStatus, stopPrice: o.stop_price == null ? null : num(o.stop_price),
      submittedAt: String(o.submitted_at ?? o.created_at), filledAt: o.filled_at ? String(o.filled_at) : null, legs,
    };
  }
  /** Legs come nested under the parent; flatten so callers see every order once. */
  private flatten(orders: BrokerOrder[]): BrokerOrder[] {
    const out: BrokerOrder[] = [];
    for (const o of orders) { out.push(o); for (const l of o.legs ?? []) out.push(l); }
    return out;
  }
  async getAccount(): Promise<Account> {
    const a = (await this.call(this.baseUrl, '/v2/account')) as Record<string, unknown>;
    return { accountNumber: String(a.account_number), equity: num(a.equity), cash: num(a.cash), buyingPower: num(a.buying_power), lastEquity: num(a.last_equity) };
  }
  async getPositions(): Promise<BrokerPosition[]> {
    const p = (await this.call(this.baseUrl, '/v2/positions')) as Record<string, unknown>[];
    return p.map((x) => ({ symbol: String(x.symbol), qty: num(x.qty), avgEntryPrice: num(x.avg_entry_price), marketValue: num(x.market_value), currentPrice: num(x.current_price) }));
  }
  async listOrders(q: { status: 'open' | 'all'; sinceIso?: Iso; limit?: number }): Promise<BrokerOrder[]> {
    const p = new URLSearchParams({ status: q.status, nested: 'true', direction: 'desc', limit: String(q.limit ?? 200) });
    if (q.sinceIso) p.set('after', q.sinceIso);
    const o = (await this.call(this.baseUrl, `/v2/orders?${p}`)) as Record<string, unknown>[];
    return this.flatten(o.map((x) => this.mapOrder(x)));
  }
  async getOrderByClientId(clientOrderId: string): Promise<BrokerOrder | null> {
    try {
      const o = (await this.call(this.baseUrl, `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientOrderId)}`)) as Record<string, unknown>;
      return this.mapOrder(o);
    } catch (e) {
      if (e instanceof BrokerError && e.kind === 'rejected' && /HTTP 404/.test(e.message)) return null;
      throw e;
    }
  }
  async submitOrder(req: OrderRequest): Promise<BrokerOrder> {
    const body: Record<string, unknown> = { symbol: req.symbol, qty: String(req.qty), side: req.side, type: req.type, time_in_force: req.timeInForce, client_order_id: req.clientOrderId };
    if (req.type === 'stop') body.stop_price = String(req.stopPrice);
    if (req.stopLoss) { body.order_class = 'oto'; body.stop_loss = { stop_price: String(req.stopLoss.stopPrice) }; }
    const o = (await this.call(this.baseUrl, '/v2/orders', { method: 'POST', body: JSON.stringify(body) })) as Record<string, unknown>;
    return this.mapOrder(o);
  }
  async cancelOrder(orderId: string): Promise<void> {
    try { await this.call(this.baseUrl, `/v2/orders/${encodeURIComponent(orderId)}`, { method: 'DELETE' }); }
    catch (e) {
      // 404 = already gone, 422 = already filled/cancelled: the caller re-reads the position anyway.
      if (e instanceof BrokerError && e.kind === 'rejected' && /HTTP (404|422)/.test(e.message)) return;
      throw e;
    }
  }
  async getClock(): Promise<MarketClock> {
    const c = (await this.call(this.baseUrl, '/v2/clock')) as Record<string, unknown>;
    return { isOpen: Boolean(c.is_open), now: new Date(String(c.timestamp)).toISOString(), nextOpen: new Date(String(c.next_open)).toISOString(), nextClose: new Date(String(c.next_close)).toISOString() };
  }
  async getCalendar(start: DateStr, end: DateStr): Promise<CalendarDay[]> {
    const c = (await this.call(this.baseUrl, `/v2/calendar?start=${start}&end=${end}`)) as { date: string; open: string; close: string }[];
    return c.map((d) => ({ date: d.date, open: etWallToInstant(d.date, d.open).toISOString(), close: etWallToInstant(d.date, d.close).toISOString() }));
  }
  async getAsset(symbol: string): Promise<AssetInfo | null> {
    try {
      const a = (await this.call(this.baseUrl, `/v2/assets/${encodeURIComponent(symbol)}`)) as Record<string, unknown>;
      return { symbol: String(a.symbol), name: String(a.name ?? ''), tradable: Boolean(a.tradable), assetClass: String(a.class ?? ''), exchange: String(a.exchange ?? '') };
    } catch (e) {
      if (e instanceof BrokerError && e.kind === 'rejected' && /HTTP 404/.test(e.message)) return null;
      throw e;
    }
  }
  async getSnapshot(symbol: string): Promise<Snapshot | null> {
    const s = encodeURIComponent(symbol);
    let snap: Record<string, Record<string, unknown> | undefined>;
    try { snap = (await this.call(DATA, `/v2/stocks/${s}/snapshot?feed=${this.dataFeed}`)) as typeof snap; }
    catch (e) { if (e instanceof BrokerError && e.kind === 'rejected' && /HTTP 404/.test(e.message)) return null; throw e; }
    const price = num(snap.latestTrade?.p ?? snap.dailyBar?.c);
    const prevClose = num(snap.prevDailyBar?.c);
    if (!price || !prevClose) return null;
    // Average daily volume from the last 20 daily bars. SIP bars older than 15 minutes are allowed on the free plan.
    const start = new Date(Date.now() - 45 * 86_400_000).toISOString().slice(0, 10); // without start Alpaca defaults to today and returns no bars
    const bars = (await this.call(DATA, `/v2/stocks/${s}/bars?timeframe=1Day&limit=20&start=${start}&feed=sip&sort=desc`)) as { bars?: { v: number }[] | null };
    const vols = (bars.bars ?? []).map((b) => b.v);
    if (!vols.length) return null; // unknown volume must never pass the volume filter
    const adv = vols.reduce((a, b) => a + b, 0) / vols.length;
    return { symbol, price, prevClose, avgDailyVolume: adv };
  }
}
