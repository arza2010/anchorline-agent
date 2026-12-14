import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { SelectOpts, Store } from '../core/interfaces';
import { UNIQUE_KEY, type TableMap, type TableName } from '../core/schema';

const TABLE = (t: TableName) => `anchorline_${t}`;

/** Server-only. Uses the service role key; every table has RLS on with no policies, so the public anon key can read nothing. */
export class SupabaseStore implements Store {
  private db: SupabaseClient;
  constructor(url: string, serviceRoleKey: string) {
    this.db = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async insert<T extends TableName>(t: T, row: TableMap[T]) {
    const key = UNIQUE_KEY[t];
    const { data, error } = await this.db.from(TABLE(t)).upsert(row as never, { onConflict: key, ignoreDuplicates: true }).select();
    if (error) throw new Error(`insert ${t}: ${error.message}`);
    if (data && data.length) return { inserted: true, row: data[0] as TableMap[T] };
    const existing = await this.get(t, { [key]: (row as unknown as Record<string, unknown>)[key] } as Partial<TableMap[T]>);
    if (!existing) throw new Error(`insert ${t}: conflict but row not found`);
    return { inserted: false, row: existing };
  }
  async upsert<T extends TableName>(t: T, row: TableMap[T]) {
    const { error } = await this.db.from(TABLE(t)).upsert(row as never, { onConflict: UNIQUE_KEY[t] });
    if (error) throw new Error(`upsert ${t}: ${error.message}`);
  }
  async update<T extends TableName>(t: T, where: Partial<TableMap[T]>, patch: Partial<TableMap[T]>) {
    let q = this.db.from(TABLE(t)).update(patch as never);
    for (const [k, v] of Object.entries(where)) q = q.eq(k, v as never);
    const { data, error } = await q.select();
    if (error) throw new Error(`update ${t}: ${error.message}`);
    return data?.length ?? 0;
  }
  async select<T extends TableName>(t: T, opts: SelectOpts<T> = {}) {
    let q = this.db.from(TABLE(t)).select('*');
    for (const [k, v] of Object.entries(opts.where ?? {})) q = q.eq(k, v as never);
    if (opts.orderBy) q = q.order(opts.orderBy[0], { ascending: opts.orderBy[1] === 'asc' });
    q = q.limit(opts.limit ?? 5000);
    const { data, error } = await q;
    if (error) throw new Error(`select ${t}: ${error.message}`);
    return (data ?? []) as TableMap[T][];
  }
  async get<T extends TableName>(t: T, where: Partial<TableMap[T]>) { return (await this.select(t, { where, limit: 1 }))[0] ?? null; }
  async tryLock(name: string, owner: string, ttlMs: number, nowMs: number) {
    const { data, error } = await this.db.rpc('anchorline_try_lock', { p_name: name, p_owner: owner, p_ttl_ms: ttlMs, p_now_ms: nowMs });
    if (error) throw new Error(`lock: ${error.message}`);
    return data === true;
  }
  async unlock(name: string, owner: string) {
    const { error } = await this.db.rpc('anchorline_unlock', { p_name: name, p_owner: owner });
    if (error) throw new Error(`unlock: ${error.message}`);
  }
}
