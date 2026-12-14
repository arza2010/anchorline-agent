import { randomUUID } from 'node:crypto';
import type { Store } from './interfaces';
import type { PositionRow, TrustRow } from './schema';

export const TRUST_START = 0.5;
export const TRUST_MIN = 0.1;
export const TRUST_MAX = 0.9;
const MAX_STEP = 0.03;

export async function getTrust(store: Store, key: string): Promise<TrustRow> {
  return (await store.get('trust', { source_key: key })) ?? { source_key: key, score: TRUST_START, trades: 0, updated_at: new Date(0).toISOString() };
}

/** Moves a source's trust a small step after a trade closes, based on return vs SPY over the same period. */
export function nextTrust(score: number, tradeReturnPct: number, spyReturnPct: number): { score: number; excess: number; reason: string } {
  const excess = tradeReturnPct - spyReturnPct;
  if (Math.abs(excess) < 0.25) return { score, excess, reason: `within 0.25 points of SPY (${excess.toFixed(2)}), no change` };
  const step = Math.max(-1, Math.min(1, excess / 5)) * MAX_STEP;
  const next = Math.min(TRUST_MAX, Math.max(TRUST_MIN, +(score + step).toFixed(4)));
  return { score: next, excess, reason: `${excess > 0 ? 'beat' : 'lagged'} SPY by ${Math.abs(excess).toFixed(2)} points` };
}

/** Called once, when a position transitions open -> closed. */
export async function recordTradeForTrust(store: Store, p: PositionRow, nowIso: string): Promise<void> {
  if (p.return_pct === null) return;
  const cur = await getTrust(store, p.news_source_key);
  if (p.spy_return_pct === null) {
    await store.insert('trust_log', { id: randomUUID(), source_key: p.news_source_key, old_score: cur.score, new_score: cur.score, position_id: p.id, trade_return_pct: p.return_pct, spy_return_pct: 0, reason: 'no SPY baseline for this trade, score unchanged', at: nowIso });
    await store.upsert('trust', { ...cur, trades: cur.trades + 1, updated_at: nowIso });
    return;
  }
  const n = nextTrust(cur.score, p.return_pct, p.spy_return_pct);
  await store.insert('trust_log', { id: randomUUID(), source_key: p.news_source_key, old_score: cur.score, new_score: n.score, position_id: p.id, trade_return_pct: p.return_pct, spy_return_pct: p.spy_return_pct, reason: n.reason, at: nowIso });
  await store.upsert('trust', { source_key: p.news_source_key, score: n.score, trades: cur.trades + 1, updated_at: nowIso });
}
