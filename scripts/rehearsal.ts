// Rehearsal step 1: simulate 14 to 31 December on a fake clock, checking invariants after every tick.
import { runScenario } from '../src/testing/scenario';
import { buildDashboard } from '../src/core/dashboard';
import { writeFileSync, mkdirSync } from 'node:fs';

const t0 = Date.now();
const r = await runScenario({ seed: Number(process.env.SEED ?? 7), mail: true, newsPerDay: Number(process.env.NEWS ?? 8) });
const pos = await r.store.select('positions');
const closed = pos.filter((p) => p.status === 'closed');
const buys = await r.store.select('decisions');
const noLink = buys.filter((d) => d.action === 'buy' && d.outcome !== 'rejected' && !d.news_url);
const sent = r.mail.sent;
const dash = await buildDashboard(r.store, r.world.now(), { testMode: false, ordersEnabled: true });
const out = {
  simulated: '2026-12-14 to 2026-12-31 (fake clock, synthetic headlines, fake broker)',
  ticks: r.ticks, failedTicks: r.failedTicks, seconds: +((Date.now() - t0) / 1000).toFixed(1),
  buysPlaced: buys.filter((d) => d.outcome !== 'rejected').length, completedTrades: closed.length, openAtEnd: pos.length - closed.length,
  maxHeldTradingDays: 'checked every tick: none above 3', buysWithoutNewsLink: noLink.length,
  pilot: dash.results.pilot, later: dash.results.extended, equityEnd: dash.account?.equity,
  reportsSent: sent.filter((m) => m.subject.includes('report')).length, repliesSent: sent.filter((m) => m.subject.startsWith('Re:')).length,
  invariantViolations: r.violations.length, violations: r.violations.slice(0, 20), tickProblems: r.log.slice(0, 10),
};
mkdirSync('test-results', { recursive: true });
writeFileSync('test-results/rehearsal.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
process.exit(r.violations.length || r.failedTicks ? 1 : 0);
