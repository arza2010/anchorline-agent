// One real tick against live services, with orders OFF and mail routed to the owner. Refuses to run otherwise.
import { runTick } from '../src/core/tick';
import { buildDeps } from '../src/server/deps';

if (process.env.ORDERS_ENABLED === 'true' || process.env.TEST_MODE === 'false') {
  console.error('Refusing: dry-tick needs ORDERS_ENABLED not "true" and TEST_MODE not "false".');
  process.exit(2);
}
const deps = buildDeps();
if (deps.env.ordersEnabled || !deps.env.testMode) { console.error('Refusing: env resolved to live settings.'); process.exit(2); }
const res = await runTick(deps);
console.log(JSON.stringify({ ok: res.ok, skipped: res.skipped, refused: res.refused, durationMs: res.durationMs, errors: res.errors, steps: res.steps }, null, 2));
const sent = await deps.store.select('outbox');
console.log(`outbox rows: ${sent.length}`, sent.map((o) => `${o.status}:${o.subject}`.slice(0, 80)));
const decisions = await deps.store.select('decisions');
console.log(`decisions: ${decisions.length}`);
for (const d of decisions.slice(0, 8)) console.log(` - ${d.ticker} ${d.action} conf=${d.confidence} ${d.outcome ?? ''} :: ${d.reason?.slice(0, 90)}`);
process.exit(res.ok ? 0 : 1);
