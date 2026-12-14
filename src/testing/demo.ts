// Dev-only demo data for screenshots and state checks. Never imported when NODE_ENV is production.
import { runScenario, type ScenarioOpts } from './scenario';
import { buildDashboard, type DashboardData } from '../core/dashboard';

const cache = new Map<string, DashboardData>();
export const DEMO_STATES = ['normal', 'empty', 'loss', 'many', 'stale', 'attention', 'slow'] as const;

export async function demoDashboard(state: string): Promise<DashboardData | null> {
  if (state === 'error') return null;
  const hit = cache.get(state);
  if (hit) return hit;
  const base: ScenarioOpts = { mail: true };
  const opts: Record<string, ScenarioOpts> = {
    normal: { ...base, stopAfter: '2026-12-17' },
    slow: { ...base, stopAfter: '2026-12-17' },
    empty: { newsPerDay: 0, stopAfter: '2026-12-14' },
    loss: { ...base, drift: -0.004, vol: 0.03, seed: 3, stopAfter: '2026-12-24' },
    many: { ...base, newsPerDay: 16, seed: 11 },
    stale: { ...base, stopAfter: '2026-12-16' },
    attention: { ...base, stopAfter: '2026-12-16' },
  };
  const r = await runScenario(opts[state] ?? opts.normal);
  let now = r.world.now();
  if (state === 'stale') {
    await r.store.upsert('kv', { key: 'market_state', value: { isOpen: true, at: now.toISOString() } });
    now = new Date(now.getTime() + 47 * 60_000);
  }
  if (state === 'attention') {
    await r.store.upsert('feed_status', { feed: 'alpaca', ok: false, last_ok_at: now.toISOString(), last_error: 'HTTP 503 from the news provider', last_checked_at: now.toISOString(), items_last: 0 });
    await r.store.upsert('kv', { key: 'model_status', value: { ok: false, kind: 'credits', message: 'credits', at: now.toISOString() } });
  }
  const d = await buildDashboard(r.store, now, { testMode: state !== 'many', ordersEnabled: true, demo: true });
  cache.set(state, d);
  return d;
}
