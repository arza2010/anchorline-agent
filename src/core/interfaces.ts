import type { Account, AssetInfo, BrokerOrder, BrokerPosition, CalendarDay, DateStr, Iso, MarketClock, NewsItem, OrderRequest, Snapshot } from './types';
import type { TableMap, TableName } from './schema';

export interface Clock {
  now(): Date;
  sleep(ms: number): Promise<void>;
}

export interface Broker {
  readonly baseUrl: string;
  getAccount(): Promise<Account>;
  getPositions(): Promise<BrokerPosition[]>;
  listOrders(q: { status: 'open' | 'all'; sinceIso?: Iso; limit?: number }): Promise<BrokerOrder[]>;
  getOrderByClientId(clientOrderId: string): Promise<BrokerOrder | null>;
  submitOrder(req: OrderRequest): Promise<BrokerOrder>;
  cancelOrder(orderId: string): Promise<void>;
  getClock(): Promise<MarketClock>;
  getCalendar(start: DateStr, end: DateStr): Promise<CalendarDay[]>;
  getAsset(symbol: string): Promise<AssetInfo | null>;
  getSnapshot(symbol: string): Promise<Snapshot | null>;
}

export interface ModelRequest { purpose: 'decision' | 'email' | 'rulecheck'; system: string; user: string }
export interface ModelResponse { text: string; model: string; inputTokens: number; outputTokens: number; costUsd: number }
export interface ModelClient {
  /** Must return JSON text. Throws ModelError. */
  complete(req: ModelRequest): Promise<ModelResponse>;
}

export interface NewsFeed {
  readonly name: string; // feed id shown on the dashboard
  /** Company-news feeds block buying when down; macro feeds only warn. */
  readonly kind: 'company' | 'macro';
  fetch(now: Date): Promise<NewsItem[]>;
}
export interface LinkChecker { opens(url: string): Promise<boolean> }

export interface RawMail {
  messageId: string;
  folder: 'INBOX' | 'SPAM';
  fromName: string;
  fromAddress: string;
  /** lower-cased header name -> every value, in order of appearance (top first). */
  headers: Record<string, string[]>;
  subject: string;
  date: Iso;
  text: string | null;
  html: string | null;
  attachments: { filename: string; contentType: string; size: number }[];
  inReplyTo: string | null;
}
export interface OutMail { messageId: string; to: string; subject: string; text: string; html?: string; inReplyTo?: string | null }
export interface Mailbox {
  /** Candidate mail since the last call. Implementations should pre-filter server-side; the pipeline filters again. */
  fetchNew(): Promise<RawMail[]>;
  send(mail: OutMail): Promise<void>;
  wasSent(messageId: string): Promise<boolean>;
}

export interface SelectOpts<T extends TableName> { where?: Partial<TableMap[T]>; orderBy?: [keyof TableMap[T] & string, 'asc' | 'desc']; limit?: number }
export interface Store {
  /** Insert; if the unique key already exists nothing changes and {inserted:false,row:existing} is returned. */
  insert<T extends TableName>(t: T, row: TableMap[T]): Promise<{ inserted: boolean; row: TableMap[T] }>;
  upsert<T extends TableName>(t: T, row: TableMap[T]): Promise<void>;
  update<T extends TableName>(t: T, where: Partial<TableMap[T]>, patch: Partial<TableMap[T]>): Promise<number>;
  select<T extends TableName>(t: T, opts?: SelectOpts<T>): Promise<TableMap[T][]>;
  get<T extends TableName>(t: T, where: Partial<TableMap[T]>): Promise<TableMap[T] | null>;
  /** Atomic: true if this owner now holds the lock (free, expired, or already its own). */
  tryLock(name: string, owner: string, ttlMs: number, nowMs: number): Promise<boolean>;
  unlock(name: string, owner: string): Promise<void>;
}

export interface Deps {
  clock: Clock;
  broker: Broker;
  model: ModelClient;
  feeds: NewsFeed[];
  links: LinkChecker;
  mail: Mailbox;
  store: Store;
  env: RuntimeEnv;
}
export interface RuntimeEnv {
  testMode: boolean;
  ordersEnabled: boolean;
  ownerEmail: string;
  pilotAddress: string; // the address allowed to change rules (squad_1)
  /** Extra addresses the owner has authorised to do exactly what the pilot address can, so the system can always be tested from the back end. Same checks apply. */
  backupSenders: string[];
  reportTo: string; // squad_1; used only when testMode is false
  ourAddress: string; // the Gmail account we send from
  modelId: string;
  tickBudgetMs: number;
  tickLockTtlMs: number;
}
