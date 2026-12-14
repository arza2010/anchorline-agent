-- Anchorline Capital: all state lives here. Nothing important is kept in memory or local files.
-- Row-level security is ON for every table and there are NO policies: the public (anon/authenticated) keys can read or write nothing.
-- Only the server, using the service role key (which bypasses RLS), touches these tables. The dashboard reads through the server.

create table if not exists anchorline_settings_versions (id text primary key, version int not null unique, settings jsonb not null, source text not null, email_message_id text, original_text text, summary text not null, created_at timestamptz not null);
create table if not exists anchorline_news_items (id text primary key, provider text not null, source_key text not null, source_name text not null, url text not null, headline text not null, summary text not null, published_at timestamptz not null, fetched_at timestamptz not null, symbols jsonb not null default '[]', kind text not null, status text not null, skip_reason text, created_at timestamptz not null);
create index if not exists anchorline_news_status on anchorline_news_items (status, published_at desc);
create table if not exists anchorline_decisions (id text primary key, event_key text not null unique, news_id text not null, ticker text not null, action text not null, reason text not null, confidence double precision not null, sector text not null, news_url text not null, news_source_key text not null, news_source_name text not null, news_published_at timestamptz not null, outcome text not null, detail text, created_at timestamptz not null);
create table if not exists anchorline_orders (client_order_id text primary key, broker_order_id text, position_id text, symbol text not null, side text not null, kind text not null, qty double precision not null, status text not null, filled_qty double precision not null default 0, filled_avg_price double precision, stop_price double precision, last_error text, created_at timestamptz not null, updated_at timestamptz not null, exit_reason text);
create index if not exists anchorline_orders_symbol on anchorline_orders (symbol, created_at desc);
create table if not exists anchorline_positions (id text primary key, symbol text not null, status text not null, qty double precision not null, entry_qty double precision not null, entry_price double precision not null, entry_at timestamptz not null, entry_date date not null, sell_by date not null, sector text not null, decision_id text not null, event_key text not null, news_id text not null, news_url text not null, news_source_key text not null, news_source_name text not null, news_headline text not null, news_published_at timestamptz not null, reason text not null, spy_entry double precision, exit_price double precision, exit_at timestamptz, exit_reason text, trim_pnl double precision not null default 0, realized_pnl double precision, return_pct double precision, spy_return_pct double precision, period text);
create index if not exists anchorline_positions_status on anchorline_positions (status, entry_at desc);
create table if not exists anchorline_trust (source_key text primary key, score double precision not null, trades int not null, updated_at timestamptz not null);
create table if not exists anchorline_trust_log (id text primary key, source_key text not null, old_score double precision not null, new_score double precision not null, position_id text not null, trade_return_pct double precision not null, spy_return_pct double precision not null, reason text not null, at timestamptz not null);
create table if not exists anchorline_emails (message_id text primary key, folder text not null, received_at timestamptz not null, from_domain text not null, from_kind text not null, auth_ok boolean not null, classification text not null, summary text not null, action_taken text not null, body_text text not null, settings_version int, reply_outbox_id text, processed_at timestamptz not null);
create table if not exists anchorline_outbox (id text primary key, kind text not null, to_addr text not null, subject text not null, body text not null, status text not null, attempts int not null default 0, last_error text, message_id text not null, in_reply_to text, created_at timestamptz not null, sent_at timestamptz);
create table if not exists anchorline_reports (key text primary key, kind text not null, for_date date not null, outbox_id text not null, created_at timestamptz not null);
create table if not exists anchorline_tick_runs (id text primary key, started_at timestamptz not null, finished_at timestamptz, ok boolean not null, market_open boolean not null, steps jsonb not null default '{}', errors jsonb not null default '[]', duration_ms int not null);
create index if not exists anchorline_tick_started on anchorline_tick_runs (started_at desc);
create table if not exists anchorline_equity_snapshots (id text primary key, at timestamptz not null, equity double precision not null, cash double precision not null, spy_price double precision, positions_value double precision not null);
create table if not exists anchorline_model_costs (id text primary key, at timestamptz not null, day date not null, purpose text not null, model text not null, input_tokens int not null, output_tokens int not null, cost_usd double precision not null, ok boolean not null);
create table if not exists anchorline_feed_status (feed text primary key, ok boolean not null, last_ok_at timestamptz, last_error text, last_checked_at timestamptz not null, items_last int not null);
create table if not exists anchorline_alerts (key text primary key, kind text not null, message text not null, created_at timestamptz not null, emailed boolean not null default false);
create table if not exists anchorline_kv (key text primary key, value jsonb);
create table if not exists anchorline_locks (name text primary key, owner text not null, until_ms bigint not null);

-- RLS on, no policies: deny everything to anon and authenticated.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'anchorline\_%' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Atomic tick lock: true if this owner now holds it (free, expired, or already its own).
create or replace function anchorline_try_lock(p_name text, p_owner text, p_ttl_ms bigint, p_now_ms bigint) returns boolean
language plpgsql security definer set search_path = public as $$
declare got int;
begin
  insert into anchorline_locks (name, owner, until_ms) values (p_name, p_owner, p_now_ms + p_ttl_ms)
  on conflict (name) do update set owner = excluded.owner, until_ms = excluded.until_ms
    where anchorline_locks.until_ms <= p_now_ms or anchorline_locks.owner = p_owner;
  get diagnostics got = row_count;
  return got > 0;
end $$;
create or replace function anchorline_unlock(p_name text, p_owner text) returns void
language sql security definer set search_path = public as $$ delete from anchorline_locks where name = p_name and owner = p_owner $$;
revoke all on function anchorline_try_lock(text, text, bigint, bigint) from public, anon, authenticated;
revoke all on function anchorline_unlock(text, text) from public, anon, authenticated;
