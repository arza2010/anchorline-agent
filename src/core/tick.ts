import { randomUUID } from 'node:crypto';
import type { Deps } from './interfaces';
import { Deadline, type Ctx } from './ctx';
import { loadSettings } from './settingsStore';
import { RefusedToRun, assertPaperAccount, assertPaperBroker } from './guards';
import { TradingCalendar, addDays, etDate } from './time';
import { fetchBrokerState, reconcile, type BrokerState, type ReconcileResult } from './reconcile';
import { ensureStops, runExits } from './exits';
import { processInbox } from './inbox';
import { ingestNews } from './news';
import { checkInvariants } from './invariants';
import { runBuys } from './buyer';
import { queueDueReports } from './report';
import { flushOutbox } from './outbox';
import { raiseAlert } from './alerts';
import { emergencyExits } from './emergency';
import type { MarketClock } from './types';
import { MARKS_PER_SYMBOL, type Marks } from './marks';

export interface TickResult { ok: boolean; skipped?: 'locked'; refused?: string; steps: Record<string, unknown>; errors: string[]; durationMs: number }

let lastEmergencyAt = 0;
/** Test hook: the rate limit is process-wide state. */
export const __resetEmergency = () => { lastEmergencyAt = 0; };

/**
 * One safe-to-repeat unit of work. Order matters: money first (reconcile, due exits, stops), then mail, news, checks, buys, then paperwork.
 * Every step is isolated: one failing never stops the others, except where later steps would act on unknown state.
 */
export async function runTick(deps: Deps): Promise<TickResult> {
  const t0 = deps.clock.now();
  const owner = randomUUID();
  try {
    if (!(await deps.store.tryLock('tick', owner, deps.env.tickLockTtlMs, t0.getTime()))) return { ok: true, skipped: 'locked', steps: {}, errors: [], durationMs: 0 };
  } catch (e) { return databaseDown(deps, t0, e as Error); }
  const steps: Record<string, unknown> = {};
  const errors: string[] = [];
  let fatal = false;
  let ctx: Ctx | null = null;
  try {
    const { settings } = await loadSettings(deps.store, t0.toISOString());
    const deadline = new Deadline(deps.clock, deps.env.tickBudgetMs);
    ctx = { deps, now: t0, cal: new TradingCalendar([]), settings, market: { isOpen: false, now: t0.toISOString(), nextOpen: '', nextClose: '' } as MarketClock, deadline, steps, errors, notes: [], buysBlocked: new Set() };
    const c = ctx;
    const step = async <T>(name: string, fn: () => Promise<T>, fatalOnError = false): Promise<T | undefined> => {
      try { const r = await fn(); steps[name] = r ?? 'done'; return r; }
      catch (e) { const msg = `${name}: ${(e as Error).message}`.slice(0, 240); errors.push(msg); steps[name] = { error: msg }; if (fatalOnError) fatal = true; return undefined; }
    };

    // 0. hard limit 1: paper only. Refuse everything, including trading, if this fails.
    try { assertPaperBroker(deps.broker.baseUrl); } catch (e) {
      const msg = (e as Error).message;
      await raiseAlert(deps, `refused-${etDate(t0)}`, 'refused to run', msg);
      await flushOutbox(c);
      return { ok: false, refused: msg, steps, errors: [msg], durationMs: deps.clock.now().getTime() - t0.getTime() };
    }

    // 1. clock + calendar from the broker (never hard-coded)
    await step('clock', async () => {
      c.market = await deps.broker.getClock();
      const from = [addDays(etDate(t0), -14), addDays(c.settings.pilotEndDate, -10), addDays(c.settings.endDate, -10)].sort()[0];
      const to = addDays([c.settings.endDate, c.settings.pilotEndDate].sort().pop()!, 14);
      c.cal = new TradingCalendar(await deps.broker.getCalendar(from, to));
      return { isOpen: c.market.isOpen };
    }, true);

    // 2. broker state + reconcile (money truth)
    let bs: BrokerState | undefined;
    let rec: ReconcileResult | undefined;
    if (!fatal) {
      bs = await step('broker', async () => {
        const s = await fetchBrokerState(c);
        assertPaperAccount(s.account.accountNumber);
        return s;
      }, true);
      if (bs) { steps.broker = { equity: bs.account.equity, cash: bs.account.cash, positions: bs.positions.length, openOrders: bs.open.length }; }
    }
    if (bs) rec = await step('reconcile', () => reconcile(c, bs!), true);
    if (fatal) await alertBrokerTrouble(c);

    // 3. due exits and stops first: a late tick must catch up before anything else
    const runDue = async () => {
      if (!bs || fatal || !c.market.isOpen) return;
      const r = await step('exits', async () => { const x = await runExits(c, bs!); bs = x.bs; return x.report; });
      if (r && (r.attempted.length || r.alreadyFlat.length)) { rec = await step('reconcile2', () => reconcile(c, bs!)) ?? rec; }
      await step('stops', () => ensureStops(c, bs!));
    };
    await runDue();

    // 4. mail (also outside market hours). A new rule applies from here on.
    if (!deadline.expired(15_000)) {
      const before = JSON.stringify(c.settings);
      await step('inbox', () => processInbox(c));
      c.settings = (await loadSettings(deps.store, t0.toISOString())).settings;
      if (JSON.stringify(c.settings) !== before) await runDue();
    } else steps.inbox = 'skipped: out of time';

    // 5. news
    const ing = await step('news', () => ingestNews(c));
    if (ing) for (const [name, f] of Object.entries(ing.feeds)) if (!f.ok && deps.feeds.find((x) => x.name === name)?.kind === 'company') await raiseAlert(deps, `feed-${name}-${etDate(t0)}`, 'news feed down', `Feed "${name}" failed: ${f.error}. No new buys while it is down.`);

    // 6. invariants: a breach stops new buys, exits keep running
    if (bs && !fatal) {
      const breaches = await step('invariants', () => checkInvariants(c, bs!, { unmanaged: rec?.unmanaged ?? [], shorts: rec?.shorts ?? [] }));
      for (const b of breaches ?? []) { c.buysBlocked.add(`invariant breach: ${b.message}`); await raiseAlert(deps, `breach-${b.key}-${etDate(t0)}`, 'rule breach', `${b.message} New buying is stopped until this is fixed; exits keep running.`); }
    }

    // 7. buys
    if (bs && !fatal && !deadline.expired(15_000)) {
      const refresh = async () => { if (deadline.expired(10_000)) return; await processInbox(c); c.settings = (await loadSettings(deps.store, t0.toISOString())).settings; };
      const br = await step('buys', () => runBuys(c, bs!, refresh));
      if (br?.modelDown) await raiseAlert(deps, `model-${br.modelDown.slice(0, 20).replace(/\W/g, '')}-${etDate(t0)}`, 'AI model problem', `${br.modelDown}. No new buys until it is fixed. Exits keep running.`);
    } else if (!fatal) steps.buys = { blocked: ['out of time this tick'] };

    // 8. snapshots for the dashboard
    if (bs && !fatal) await step('snapshot', async () => {
      const spy = (await deps.broker.getSnapshot('SPY').catch(() => null))?.price ?? null;
      const last = (await deps.store.select('equity_snapshots', { orderBy: ['at', 'desc'], limit: 1 }))[0];
      const posValue = bs!.positions.reduce((a, p) => a + p.marketValue, 0);
      if (c.market.isOpen || !last || t0.getTime() - new Date(last.at).getTime() > 3600_000) {
        await deps.store.insert('equity_snapshots', { id: `snap-${t0.toISOString().slice(0, 16)}`, at: t0.toISOString(), equity: bs!.account.equity, cash: bs!.account.cash, spy_price: spy, positions_value: posValue });
      }
      await deps.store.upsert('kv', { key: 'latest_account', value: { at: t0.toISOString(), equity: bs!.account.equity, cash: bs!.account.cash, lastEquity: bs!.account.lastEquity, positions: bs!.positions.map((p) => ({ symbol: p.symbol, qty: p.qty, price: p.currentPrice, value: p.marketValue })) } });
      // Price marks for the dashboard's trade replay. Display only: a failure here never affects trading.
      if (c.market.isOpen && bs!.positions.length) {
        try {
          const row = await deps.store.get('kv', { key: 'marks' });
          const marks = structuredClone((row?.value ?? {}) as Marks);
          const at = t0.toISOString();
          for (const p of bs!.positions) {
            if (!(p.currentPrice > 0)) continue;
            const arr = (marks[p.symbol] ??= []);
            if (arr.length && arr[arr.length - 1][0] >= at) continue;
            arr.push([at, +p.currentPrice.toFixed(4)]);
            if (arr.length > MARKS_PER_SYMBOL) arr.splice(1, 1);
          }
          await deps.store.upsert('kv', { key: 'marks', value: marks });
        } catch { /* display only */ }
      }
    });
    await deps.store.upsert('kv', { key: 'market_state', value: { isOpen: c.market.isOpen, at: t0.toISOString(), nextOpen: c.market.nextOpen || null, nextClose: c.market.nextClose || null } });
    if (!(await deps.store.get('kv', { key: 'started_on' }))) await deps.store.upsert('kv', { key: 'started_on', value: { ist: new Date(t0.getTime() + 330 * 60_000).toISOString().slice(0, 10), et: etDate(t0) } });

    // 9. reports and mail out
    if (c.cal.first) await step('reports', () => queueDueReports(c));
    await step('outbox', () => flushOutbox(c));
    return await finish(deps, owner, t0, steps, errors, !fatal);
  } catch (e) {
    const r = await databaseDown(deps, t0, e as Error);
    return { ...r, steps: { ...steps, ...r.steps }, errors: [...errors, ...r.errors] };
  } finally {
    await deps.store.unlock('tick', owner).catch(() => undefined);
  }
}

async function alertBrokerTrouble(ctx: Ctx) {
  const d = ctx.deps; const t = ctx.now;
  await raiseAlert(d, `broker-trouble-${etDate(t)}-${t.toISOString().slice(11, 13)}`, 'broker or calendar unreachable', `The tick could not read the broker or its calendar: ${ctx.errors.slice(-2).join(' | ')}. No new buys; due exits will run as soon as the broker is reachable.`).catch(() => undefined);
}

async function finish(deps: Deps, owner: string, t0: Date, steps: Record<string, unknown>, errors: string[], ok: boolean): Promise<TickResult> {
  const t1 = deps.clock.now();
  const market = (await deps.store.get('kv', { key: 'market_state' }))?.value as { isOpen: boolean } | undefined;
  await deps.store.insert('tick_runs', { id: `tick-${t0.toISOString()}-${owner.slice(0, 6)}`, started_at: t0.toISOString(), finished_at: t1.toISOString(), ok, market_open: !!market?.isOpen, steps: JSON.parse(JSON.stringify(steps)), errors, duration_ms: t1.getTime() - t0.getTime() }).catch(() => undefined);
  return { ok, steps, errors, durationMs: t1.getTime() - t0.getTime() };
}

/** The tick could not even read its own state. Run broker-only exits, tell the owner directly, and report failure. */
async function databaseDown(deps: Deps, t0: Date, e: Error): Promise<TickResult> {
  const msg = `tick crashed: ${e.message}`.slice(0, 240);
  const steps: Record<string, unknown> = {};
  const errors = [msg];
  try { steps.emergencyExits = await emergencyExits(deps); }
  catch (x) { errors.push(`emergency exits: ${(x as Error).message.slice(0, 120)}`); }
  await emergency(deps, `${msg}\n\nBroker-only exits: ${JSON.stringify(steps.emergencyExits ?? 'could not run')}`);
  return { ok: false, steps, errors, durationMs: deps.clock.now().getTime() - t0.getTime() };
}

/** Database down: the outbox is unusable, so mail the owner directly, at most once per 30 minutes per process. */
async function emergency(deps: Deps, msg: string) {
  const now = deps.clock.now().getTime();
  if (now - lastEmergencyAt < 30 * 60_000) return;
  lastEmergencyAt = now;
  try { await deps.mail.send({ messageId: `<emergency-${now}@anchorline.local>`, to: deps.env.ownerEmail, subject: '[Anchorline] tick failed', text: `${msg}\n\nNo new buys were made on this tick.` }); } catch { /* the GitHub Actions health check is the backstop */ }
}

export { RefusedToRun };
