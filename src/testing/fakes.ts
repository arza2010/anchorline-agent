// Test doubles. The fake broker deliberately mimics the dangerous parts of Alpaca paper:
// margin buying power (cash may go negative), shorting on oversell, unique client_order_id,
// stop orders that hold shares, gaps that fill below the stop.
import { randomUUID } from 'node:crypto';
import {
  BrokerError, ModelError, FeedError, isTerminal,
  type Account, type AssetInfo, type BrokerOrder, type BrokerPosition, type CalendarDay, type DateStr, type Iso, type MarketClock,
  type NewsItem, type OrderRequest, type Snapshot,
} from '../core/types';
import type { Broker, Clock, LinkChecker, Mailbox, ModelClient, ModelRequest, ModelResponse, NewsFeed, OutMail, RawMail, RuntimeEnv, SelectOpts, Store } from '../core/interfaces';
import { UNIQUE_KEY, type TableMap, type TableName } from '../core/schema';
import { addDays, etDate, etWallToInstant } from '../core/time';

// ---------------------------------------------------------------- world / clock
export class FakeWorld implements Clock {
  private t: number;
  holidays = new Set<DateStr>(['2026-11-26', '2026-12-25', '2027-01-01']);
  earlyCloses = new Map<DateStr, string>([['2026-12-24', '13:00']]);
  prices = new Map<string, { price: number; prevClose: number; avgVol: number }>();
  halted = new Set<string>();
  sleeps = 0;
  constructor(startIso: Iso) { this.t = new Date(startIso).getTime(); }
  now() { return new Date(this.t); }
  async sleep(ms: number) { this.sleeps++; this.t += ms; }
  set(iso: Iso) { this.t = new Date(iso).getTime(); }
  advance(ms: number) { this.t += ms; }
  setPrice(symbol: string, price: number, opts: { prevClose?: number; avgVol?: number } = {}) {
    const cur = this.prices.get(symbol);
    this.prices.set(symbol, { price, prevClose: opts.prevClose ?? cur?.prevClose ?? price, avgVol: opts.avgVol ?? cur?.avgVol ?? 5_000_000 });
  }
  isTradingDay(d: DateStr) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    return wd !== 0 && wd !== 6 && !this.holidays.has(d);
  }
  calendar(start: DateStr, end: DateStr): CalendarDay[] {
    const out: CalendarDay[] = [];
    for (let d = start; d <= end; d = addDays(d, 1)) {
      if (!this.isTradingDay(d)) continue;
      out.push({ date: d, open: etWallToInstant(d, '09:30').toISOString(), close: etWallToInstant(d, this.earlyCloses.get(d) ?? '16:00').toISOString() });
    }
    return out;
  }
  session(d: DateStr) { return this.calendar(d, d)[0]; }
  isOpen(): boolean {
    const s = this.session(etDate(this.now()));
    return !!s && this.t >= new Date(s.open).getTime() && this.t < new Date(s.close).getTime();
  }
  /** Jump to a given minute offset after the open of a date. */
  toSession(d: DateStr, minutesAfterOpen: number) { this.t = new Date(this.session(d).open).getTime() + minutesAfterOpen * 60_000; }
  toCloseMinus(d: DateStr, minutes: number) { this.t = new Date(this.session(d).close).getTime() - minutes * 60_000; }
}

// ---------------------------------------------------------------- broker
type FaultKind = 'unavailable' | 'timeout' | 'rejected';
interface Fault { method: string; kind: FaultKind; afterApply: boolean; times: number }

export class FakeBroker implements Broker {
  baseUrl = 'https://paper-api.alpaca.markets';
  cash: number;
  lastEquity: number;
  accountNumber = 'PA3TEST00001';
  positions = new Map<string, { qty: number; cost: number }>();
  orders: (BrokerOrder & { parentId?: string })[] = [];
  assets = new Map<string, AssetInfo>();
  partialFillFraction: number | null = null;
  /** With partialFillFraction set: never fill the rest until this is switched off. */
  holdRemainder = false;
  /** Every broker read advances the fake clock by this much (simulates a slow broker for the tick time budget). */
  latencyMs = 0;
  cancelLatency = false;
  down = false;
  haltRejects = true;
  rejectNext: string | null = null;
  submitted: OrderRequest[] = [];
  /** Fired right after an order is applied at the broker, before the caller sees the response. */
  onSubmitted: (() => void) | null = null;
  /** Fired at the start of cancelOrder (tests move the price here so a stop fills mid-cancel). */
  beforeCancel: (() => void) | null = null;
  private faults: Fault[] = [];
  private seq = 0;
  constructor(private world: FakeWorld, startCash = 100_000) {
    this.cash = startCash;
    this.lastEquity = startCash;
  }

  failNext(method: string, kind: FaultKind = 'unavailable', opts: { afterApply?: boolean; times?: number } = {}) {
    this.faults.push({ method, kind, afterApply: !!opts.afterApply, times: opts.times ?? 1 });
  }
  private checkFault(method: string, phase: 'before' | 'after') {
    if (this.down) throw new BrokerError('unavailable', 'broker down');
    const f = this.faults.find((x) => x.method === method && x.times > 0 && (phase === 'after') === x.afterApply);
    if (!f) return;
    f.times--;
    throw new BrokerError(f.kind === 'rejected' ? 'rejected' : f.kind === 'timeout' ? 'timeout' : 'unavailable', `injected ${f.kind} on ${method}`);
  }

  // ---- helpers
  px(sym: string) {
    const p = this.world.prices.get(sym);
    if (!p) throw new Error(`fake broker: no price for ${sym}`);
    return p.price;
  }
  equity() {
    let e = this.cash;
    for (const [s, p] of this.positions) e += p.qty * this.px(s);
    return e;
  }
  closeOfDay() { this.lastEquity = this.equity(); for (const [s, p] of this.world.prices) p.prevClose = p.price; }
  heldQty(sym: string) { return this.positions.get(sym)?.qty ?? 0; }
  private openSellQty(sym: string) {
    return this.orders.filter((o) => o.symbol === sym && o.side === 'sell' && ['accepted', 'new', 'partially_filled', 'pending_cancel'].includes(o.status))
      .reduce((a, o) => a + (o.qty - o.filledQty), 0);
  }

  // ---- matching engine: run lazily before every read/write
  private process() {
    if (this.latencyMs) this.world.advance(this.latencyMs);
    for (const o of this.orders) if (o.status === 'pending_cancel') o.status = 'canceled';
    if (!this.world.isOpen()) return;
    for (const o of this.orders) {
      if (!['accepted', 'new', 'partially_filled'].includes(o.status)) continue;
      if (this.world.halted.has(o.symbol)) continue;
      const px = this.px(o.symbol);
      const remaining = o.qty - o.filledQty;
      if (remaining <= 0) continue;
      if (o.type === 'market') {
        if (this.holdRemainder && o.filledQty > 0) continue;
        let q = remaining;
        if (this.partialFillFraction && o.filledQty === 0 && remaining > 1) q = Math.max(1, Math.floor(remaining * this.partialFillFraction));
        this.fill(o, q, px);
      } else if (o.type === 'stop' && o.side === 'sell' && px <= (o.stopPrice ?? 0)) {
        this.fill(o, Math.min(remaining, Math.max(0, this.heldQty(o.symbol))), px); // gap-aware: fills at the current (lower) price
      }
    }
  }
  private fill(o: BrokerOrder & { parentId?: string }, qty: number, px: number) {
    if (qty <= 0) { o.status = 'canceled'; return; }
    const prevCost = (o.filledAvgPrice ?? 0) * o.filledQty;
    o.filledQty += qty;
    o.filledAvgPrice = (prevCost + qty * px) / o.filledQty;
    o.filledAt = this.world.now().toISOString();
    o.status = o.filledQty >= o.qty ? 'filled' : 'partially_filled';
    const pos = this.positions.get(o.symbol) ?? { qty: 0, cost: 0 };
    if (o.side === 'buy') { this.cash -= qty * px; pos.qty += qty; pos.cost += qty * px; }
    else { this.cash += qty * px; pos.qty -= qty; pos.cost -= qty * (pos.qty + qty ? pos.cost / (pos.qty + qty) : px); }
    if (pos.qty === 0) this.positions.delete(o.symbol); else this.positions.set(o.symbol, pos);
    for (const leg of this.orders.filter((x) => x.parentId === o.id)) {
      if (leg.status === 'held' || leg.status === 'accepted') { leg.status = 'accepted'; leg.qty = o.filledQty; }
    }
  }

  // ---- Broker interface
  async getAccount(): Promise<Account> {
    this.checkFault('getAccount', 'before'); this.process();
    const eq = this.equity();
    const longValue = [...this.positions].reduce((a, [s, p]) => a + Math.abs(p.qty) * this.px(s), 0);
    return { accountNumber: this.accountNumber, equity: eq, cash: this.cash, buyingPower: Math.max(0, eq * 4 - longValue), lastEquity: this.lastEquity };
  }
  async getPositions(): Promise<BrokerPosition[]> {
    this.checkFault('getPositions', 'before'); this.process();
    return [...this.positions].map(([symbol, p]) => ({ symbol, qty: p.qty, avgEntryPrice: p.cost / p.qty, currentPrice: this.px(symbol), marketValue: p.qty * this.px(symbol) }));
  }
  async listOrders(q: { status: 'open' | 'all'; sinceIso?: Iso; limit?: number }): Promise<BrokerOrder[]> {
    this.checkFault('listOrders', 'before'); this.process();
    let list = this.orders.filter((o) => o.status !== 'held' || q.status === 'all');
    if (q.status === 'open') list = list.filter((o) => !isTerminal(o.status));
    if (q.sinceIso) list = list.filter((o) => o.submittedAt >= q.sinceIso!);
    return structuredClone(list);
  }
  async getOrderByClientId(id: string): Promise<BrokerOrder | null> {
    this.checkFault('getOrderByClientId', 'before'); this.process();
    const o = this.orders.find((x) => x.clientOrderId === id);
    return o ? structuredClone(o) : null;
  }
  async submitOrder(req: OrderRequest): Promise<BrokerOrder> {
    this.checkFault('submitOrder', 'before');
    this.submitted.push(structuredClone(req));
    this.process();
    if (this.orders.some((o) => o.clientOrderId === req.clientOrderId)) throw new BrokerError('duplicate', `client_order_id must be unique: ${req.clientOrderId}`);
    if (this.rejectNext) { const m = this.rejectNext; this.rejectNext = null; throw new BrokerError('rejected', m); }
    if (!Number.isInteger(req.qty) || req.qty <= 0) throw new BrokerError('rejected', 'qty must be a positive integer');
    if (this.world.halted.has(req.symbol) && this.haltRejects && req.type === 'market') throw new BrokerError('halted', `trading halted for ${req.symbol}`);
    if (req.side === 'sell') {
      const held = this.heldQty(req.symbol);
      const avail = held - this.openSellQty(req.symbol);
      if (held > 0 && req.qty > avail) throw new BrokerError('insufficient', `insufficient qty available for order (requested: ${req.qty}, available: ${Math.max(0, avail)})`);
      // held <= 0: Alpaca margin accounts happily open a SHORT. The fake does too: the system under test must never ask for it.
    } else {
      const eq = this.equity();
      const longValue = [...this.positions].reduce((a, [s, p]) => a + Math.abs(p.qty) * this.px(s), 0);
      if (req.qty * this.px(req.symbol) > Math.max(0, eq * 4 - longValue)) throw new BrokerError('insufficient', 'insufficient buying power');
    }
    const id = `ord-${++this.seq}`;
    const now = this.world.now().toISOString();
    const order: BrokerOrder & { parentId?: string } = {
      id, clientOrderId: req.clientOrderId, symbol: req.symbol, side: req.side, type: req.type, qty: req.qty, filledQty: 0,
      filledAvgPrice: null, status: 'accepted', stopPrice: req.stopPrice ?? null, submittedAt: now, filledAt: null,
    };
    this.orders.push(order);
    if (req.stopLoss) {
      this.orders.push({
        id: `ord-${++this.seq}`, clientOrderId: `leg-${randomUUID()}`, symbol: req.symbol, side: 'sell', type: 'stop', qty: req.qty, filledQty: 0,
        filledAvgPrice: null, status: 'held', stopPrice: req.stopLoss.stopPrice, submittedAt: now, filledAt: null, parentId: id,
      });
    }
    this.process();
    this.onSubmitted?.();
    this.checkFaultAfterApply('submitOrder');
    return structuredClone(this.view(order));
  }
  private checkFaultAfterApply(method: string) { this.checkFault(method, 'after'); }
  private view(o: BrokerOrder & { parentId?: string }): BrokerOrder {
    const legs = this.orders.filter((x) => x.parentId === o.id);
    return legs.length ? { ...o, legs: structuredClone(legs) } : { ...o };
  }
  async cancelOrder(orderId: string): Promise<void> {
    this.checkFault('cancelOrder', 'before');
    this.beforeCancel?.();
    this.process();
    const o = this.orders.find((x) => x.id === orderId);
    if (!o) throw new BrokerError('rejected', 'order not found');
    if (isTerminal(o.status)) throw new BrokerError('rejected', 'order not cancelable');
    o.status = this.cancelLatency ? 'pending_cancel' : 'canceled';
  }
  async getClock(): Promise<MarketClock> {
    this.checkFault('getClock', 'before');
    const now = this.world.now();
    const today = etDate(now);
    let nextOpen = '', nextClose = '';
    for (let d = today, i = 0; i < 10; d = addDays(d, 1), i++) {
      const s = this.world.session(d);
      if (!s) continue;
      if (!nextOpen && new Date(s.open) > now) nextOpen = s.open;
      if (!nextClose && new Date(s.close) > now) nextClose = s.close;
      if (nextOpen && nextClose) break;
    }
    return { isOpen: this.world.isOpen(), now: now.toISOString(), nextOpen, nextClose };
  }
  async getCalendar(start: DateStr, end: DateStr): Promise<CalendarDay[]> { this.checkFault('getCalendar', 'before'); return this.world.calendar(start, end); }
  async getAsset(symbol: string): Promise<AssetInfo | null> {
    this.checkFault('getAsset', 'before');
    return this.assets.get(symbol) ?? { symbol, name: `${symbol} Corporation`, tradable: true, assetClass: 'us_equity', exchange: 'NASDAQ' };
  }
  async getSnapshot(symbol: string): Promise<Snapshot | null> {
    this.checkFault('getSnapshot', 'before');
    const p = this.world.prices.get(symbol);
    return p ? { symbol, price: p.price, prevClose: p.prevClose, avgDailyVolume: p.avgVol } : null;
  }
}

// ---------------------------------------------------------------- model
export type ModelHandler = (req: ModelRequest, callNo: number) => string | Promise<string>;
export class FakeModel implements ModelClient {
  calls: ModelRequest[] = [];
  costPerCall = 0.0004;
  failure: ModelError | null = null;
  handler: ModelHandler;
  constructor(handler?: ModelHandler) {
    this.handler = handler ?? ((req) => {
      const d = JSON.parse(req.user);
      if (req.purpose === 'rulecheck') return JSON.stringify({ violates: false, which: null, why: 'ok' });
      if (req.purpose === 'email') return JSON.stringify({ classification: 'noise', changes: [], ambiguous: null, summary: 'nothing to do' });
      const c = d.candidate;
      return JSON.stringify({ action: 'buy', ticker: c.ticker, confidence: 0.8, sector: 'technology', reason: `Positive company-specific news: ${c.headline}`.slice(0, 280), rumour: false, correction: false });
    });
  }
  async complete(req: ModelRequest): Promise<ModelResponse> {
    this.calls.push(req);
    if (this.failure) throw this.failure;
    const text = await this.handler(req, this.calls.length);
    return { text, model: 'fake/model', inputTokens: 500, outputTokens: 80, costUsd: this.costPerCall };
  }
}

// ---------------------------------------------------------------- feeds / links
export class FakeFeed implements NewsFeed {
  items: NewsItem[] = [];
  failing = false;
  constructor(public name = 'alpaca', public kind: 'company' | 'macro' = 'company') {}
  async fetch(): Promise<NewsItem[]> {
    if (this.failing) throw new FeedError(`${this.name} feed down`);
    return structuredClone(this.items);
  }
}
export class FakeLinks implements LinkChecker {
  broken = new Set<string>();
  checked: string[] = [];
  async opens(url: string) { this.checked.push(url); return !this.broken.has(url); }
}

// ---------------------------------------------------------------- mail
export class FakeMailbox implements Mailbox {
  pending: RawMail[] = [];
  sent: OutMail[] = [];
  failSends = 0;
  /** Called at the start of each fetchNew; tests use it to deliver mail mid-cycle. */
  onFetch: (() => void) | null = null;
  fetchCount = 0;
  down = false;
  deliver(m: RawMail) { this.pending.push(m); }
  async fetchNew(): Promise<RawMail[]> {
    if (this.down) throw new Error('imap down');
    this.fetchCount++;
    this.onFetch?.();
    const out = this.pending; this.pending = []; return structuredClone(out);
  }
  async send(mail: OutMail) {
    if (this.failSends > 0) { this.failSends--; throw new Error('smtp send failed'); }
    this.sent.push(structuredClone(mail));
  }
  async wasSent(messageId: string) { return this.sent.some((m) => m.messageId === messageId); }
  to(addr: string) { return this.sent.filter((m) => m.to === addr); }
}

// ---------------------------------------------------------------- store
export class MemoryStore implements Store {
  tables = new Map<TableName, Map<string, unknown>>();
  locks = new Map<string, { owner: string; until: number }>();
  private tbl(t: TableName) { let m = this.tables.get(t); if (!m) { m = new Map(); this.tables.set(t, m); } return m; }
  private key<T extends TableName>(t: T, row: TableMap[T]) { return String((row as unknown as Record<string, unknown>)[UNIQUE_KEY[t]]); }
  private matches(row: unknown, where?: object) { return !where || Object.entries(where).every(([k, v]) => JSON.stringify((row as Record<string, unknown>)[k]) === JSON.stringify(v)); }
  async insert<T extends TableName>(t: T, row: TableMap[T]) {
    const m = this.tbl(t); const k = this.key(t, row);
    if (m.has(k)) return { inserted: false, row: structuredClone(m.get(k)) as TableMap[T] };
    m.set(k, structuredClone(row));
    return { inserted: true, row: structuredClone(row) };
  }
  async upsert<T extends TableName>(t: T, row: TableMap[T]) { this.tbl(t).set(this.key(t, row), structuredClone(row)); }
  async update<T extends TableName>(t: T, where: Partial<TableMap[T]>, patch: Partial<TableMap[T]>) {
    let n = 0;
    for (const [k, r] of this.tbl(t)) if (this.matches(r, where)) { this.tbl(t).set(k, { ...(r as object), ...structuredClone(patch) }); n++; }
    return n;
  }
  async select<T extends TableName>(t: T, opts: SelectOpts<T> = {}) {
    let rows = [...this.tbl(t).values()].filter((r) => this.matches(r, opts.where)) as TableMap[T][];
    if (opts.orderBy) {
      const [col, dir] = opts.orderBy;
      rows.sort((a, b) => { const x = (a as Record<string, any>)[col], y = (b as Record<string, any>)[col]; return (x > y ? 1 : x < y ? -1 : 0) * (dir === 'asc' ? 1 : -1); });
    }
    if (opts.limit) rows = rows.slice(0, opts.limit);
    return structuredClone(rows);
  }
  async get<T extends TableName>(t: T, where: Partial<TableMap[T]>) { return (await this.select(t, { where, limit: 1 }))[0] ?? null; }
  async tryLock(name: string, owner: string, ttlMs: number, nowMs: number) {
    const cur = this.locks.get(name);
    if (cur && cur.until > nowMs && cur.owner !== owner) return false;
    this.locks.set(name, { owner, until: nowMs + ttlMs });
    return true;
  }
  async unlock(name: string, owner: string) { if (this.locks.get(name)?.owner === owner) this.locks.delete(name); }
}

/** Wraps a store and throws on the Nth matching call. Used for crash-point tests. */
export class FaultStore implements Store {
  private rules: { table: TableName; op: string; nth: number; seen: number; match?: (row: any) => boolean }[] = [];
  dead = false;
  constructor(public inner: Store) {}
  crashOn(table: TableName, op: 'insert' | 'update' | 'upsert', nth = 1, match?: (row: any) => boolean) { this.rules.push({ table, op, nth, seen: 0, match }); }
  private hit(table: TableName, op: string, payload: unknown) {
    if (this.dead) throw new Error('database unreachable (simulated)');
    for (const r of this.rules) {
      if (r.table !== table || r.op !== op) continue;
      if (r.match && !r.match(payload)) continue;
      r.seen++;
      if (r.seen === r.nth) throw new Error(`simulated crash at ${op} ${table}`);
    }
  }
  async insert<T extends TableName>(t: T, row: TableMap[T]) { this.hit(t, 'insert', row); return this.inner.insert(t, row); }
  async upsert<T extends TableName>(t: T, row: TableMap[T]) { this.hit(t, 'upsert', row); return this.inner.upsert(t, row); }
  async update<T extends TableName>(t: T, where: Partial<TableMap[T]>, patch: Partial<TableMap[T]>) { this.hit(t, 'update', patch); return this.inner.update(t, where, patch); }
  async select<T extends TableName>(t: T, o?: SelectOpts<T>) { if (this.dead) throw new Error('database unreachable (simulated)'); return this.inner.select(t, o); }
  async get<T extends TableName>(t: T, w: Partial<TableMap[T]>) { if (this.dead) throw new Error('database unreachable (simulated)'); return this.inner.get(t, w); }
  async tryLock(n: string, o: string, ttl: number, now: number) { if (this.dead) throw new Error('database unreachable (simulated)'); return this.inner.tryLock(n, o, ttl, now); }
  async unlock(n: string, o: string) { if (this.dead) throw new Error('database unreachable (simulated)'); return this.inner.unlock(n, o); }
}

// ---------------------------------------------------------------- helpers
// Placeholder addresses: the real ones live only in environment variables, never in git.
export const PILOT = 'squad_1@pilot.example.test';
export const OWNER = 'owner@example.test';
export const OURS = 'anchorline.bot@example.test';
export function testEnv(over: Partial<RuntimeEnv> = {}): RuntimeEnv {
  return { testMode: false, ordersEnabled: true, ownerEmail: OWNER, pilotAddress: PILOT, backupSenders: [], reportTo: PILOT, ourAddress: OURS, modelId: 'fake/model', tickBudgetMs: 50_000, tickLockTtlMs: 120_000, ...over };
}
