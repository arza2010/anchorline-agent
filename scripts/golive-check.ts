// Gate before ORDERS_ENABLED may be switched on: every P0 test must pass. Exits non-zero otherwise.
import { spawnSync } from 'node:child_process';

const r = spawnSync('npx', ['vitest', 'run', '-t', 'P0-', '--reporter=default'], { stdio: 'inherit' });
if (r.status !== 0) {
  console.error('\nGO-LIVE BLOCKED: at least one P0 test failed. Do not set ORDERS_ENABLED=true.');
  process.exit(1);
}
console.log('\nAll P0 tests pass. This is necessary, not sufficient: rehearsal steps 2 and 3 (live test account, assessed account) must also be done and shown to the owner.');
