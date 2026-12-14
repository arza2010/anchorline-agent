// Clears pilot-test rows from the database. Prints counts first; deletes only when run with --yes.
// Keeps the first settings version (the defaults) so the system still has rules to run on.
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.'); process.exit(2); }
const db = createClient(url, key, { auth: { persistSession: false } });
const yes = process.argv.includes('--yes');

// [table, primary key column]. settings_versions is handled on its own below.
const TABLES: [string, string][] = [
  ['news_items', 'id'], ['decisions', 'id'], ['orders', 'client_order_id'], ['positions', 'id'], ['trust_log', 'id'], ['trust', 'source_key'],
  ['emails', 'message_id'], ['outbox', 'id'], ['reports', 'key'], ['tick_runs', 'id'], ['equity_snapshots', 'id'], ['model_costs', 'id'],
  ['feed_status', 'feed'], ['alerts', 'key'], ['kv', 'key'], ['locks', 'name'],
];
async function count(t: string) { const r = await db.from(`anchorline_${t}`).select('*', { count: 'exact', head: true }); if (r.error) throw new Error(`${t}: ${r.error.message}`); return r.count ?? 0; }

console.log(yes ? 'DELETING' : 'Dry run (nothing deleted). Pass --yes to delete.');
for (const [t, pk] of TABLES) {
  const n = await count(t);
  if (yes && n > 0) { const r = await db.from(`anchorline_${t}`).delete().not(pk, 'is', null); if (r.error) throw new Error(`${t}: ${r.error.message}`); }
  console.log(`${t.padEnd(18)} ${n}${yes ? ` -> ${await count(t)}` : ''}`);
}
const sv = await db.from('anchorline_settings_versions').select('version,source,summary').order('version');
if (sv.error) throw new Error(sv.error.message);
console.log('settings_versions:', sv.data!.map((v) => `v${v.version} ${v.source}`).join(', '));
if (yes) {
  const r = await db.from('anchorline_settings_versions').delete().gt('version', 1);
  if (r.error) throw new Error(r.error.message);
  console.log('settings_versions after:', (await count('settings_versions')));
}
