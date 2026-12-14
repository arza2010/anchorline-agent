import type { DateStr, Iso } from './types';
import type { Settings } from './settings';

export interface SettingsVersionRow { id: string; version: number; settings: Settings; source: 'default' | 'email' | 'system'; email_message_id: string | null; original_text: string | null; summary: string; created_at: Iso }
export interface NewsRow {
  id: string; provider: string; source_key: string; source_name: string; url: string; headline: string; summary: string;
  published_at: Iso; fetched_at: Iso; symbols: string[]; kind: 'company' | 'macro';
  status: 'new' | 'skipped' | 'bought' | 'considered'; skip_reason: string | null; created_at: Iso;
}
export interface DecisionRow {
  id: string; event_key: string; news_id: string; ticker: string; action: 'buy' | 'skip'; reason: string; confidence: number; sector: string;
  news_url: string; news_source_key: string; news_source_name: string; news_published_at: Iso;
  outcome: 'intent' | 'sent' | 'filled' | 'rejected' | 'abandoned' | 'dry_run'; detail: string | null; created_at: Iso;
}
export interface OrderRow {
  client_order_id: string; broker_order_id: string | null; position_id: string | null; symbol: string; side: 'buy' | 'sell';
  kind: 'buy' | 'stop' | 'sell' | 'trim'; qty: number; status: string; filled_qty: number; filled_avg_price: number | null;
  stop_price: number | null; last_error: string | null; created_at: Iso; updated_at: Iso; exit_reason: string | null;
}
export interface PositionRow {
  id: string; symbol: string; status: 'open' | 'closed'; qty: number; entry_qty: number; entry_price: number; entry_at: Iso; entry_date: DateStr;
  sell_by: DateStr; sector: string; decision_id: string; event_key: string;
  news_id: string; news_url: string; news_source_key: string; news_source_name: string; news_headline: string; news_published_at: Iso; reason: string;
  spy_entry: number | null; exit_price: number | null; exit_at: Iso | null; exit_reason: string | null;
  trim_pnl: number; realized_pnl: number | null; return_pct: number | null; spy_return_pct: number | null; period: 'pilot' | 'extended' | null;
}
export interface TrustRow { source_key: string; score: number; trades: number; updated_at: Iso }
export interface TrustLogRow { id: string; source_key: string; old_score: number; new_score: number; position_id: string; trade_return_pct: number; spy_return_pct: number; reason: string; at: Iso }
export interface EmailRow {
  message_id: string; folder: string; received_at: Iso; from_domain: string; from_kind: 'pilot' | 'other'; auth_ok: boolean;
  classification: 'rule_change' | 'question' | 'noise' | 'suspicious' | 'unreadable'; summary: string; action_taken: string;
  body_text: string; settings_version: number | null; reply_outbox_id: string | null; processed_at: Iso;
}
export interface OutboxRow {
  id: string; kind: 'report' | 'reply' | 'alert'; to_addr: string; subject: string; body: string; status: 'pending' | 'sending' | 'sent';
  attempts: number; last_error: string | null; message_id: string; in_reply_to: string | null; created_at: Iso; sent_at: Iso | null;
}
export interface ReportRow { key: string; kind: 'daily' | 'close'; for_date: DateStr; outbox_id: string; created_at: Iso }
export interface TickRunRow { id: string; started_at: Iso; finished_at: Iso | null; ok: boolean; market_open: boolean; steps: Record<string, unknown>; errors: string[]; duration_ms: number }
export interface SnapshotRow { id: string; at: Iso; equity: number; cash: number; spy_price: number | null; positions_value: number }
export interface CostRow { id: string; at: Iso; day: DateStr; purpose: string; model: string; input_tokens: number; output_tokens: number; cost_usd: number; ok: boolean }
export interface FeedRow { feed: string; ok: boolean; last_ok_at: Iso | null; last_error: string | null; last_checked_at: Iso; items_last: number }
export interface AlertRow { key: string; kind: string; message: string; created_at: Iso; emailed: boolean }
export interface KvRow { key: string; value: unknown }

export interface TableMap {
  settings_versions: SettingsVersionRow; news_items: NewsRow; decisions: DecisionRow; orders: OrderRow; positions: PositionRow;
  trust: TrustRow; trust_log: TrustLogRow; emails: EmailRow; outbox: OutboxRow; reports: ReportRow; tick_runs: TickRunRow;
  equity_snapshots: SnapshotRow; model_costs: CostRow; feed_status: FeedRow; alerts: AlertRow; kv: KvRow;
}
export type TableName = keyof TableMap;

/** Primary / unique key column per table. Insert on an existing key is a no-op that returns the existing row. */
export const UNIQUE_KEY: { [T in TableName]: keyof TableMap[T] & string } = {
  settings_versions: 'version', news_items: 'id', decisions: 'event_key', orders: 'client_order_id', positions: 'id',
  trust: 'source_key', trust_log: 'id', emails: 'message_id', outbox: 'id', reports: 'key', tick_runs: 'id',
  equity_snapshots: 'id', model_costs: 'id', feed_status: 'feed', alerts: 'key', kv: 'key',
};
