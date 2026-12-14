// Read-only live checks. Places no orders, sends no email, writes nothing. Prints no secrets or addresses.
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { createClient } from '@supabase/supabase-js';
import { AlpacaBroker } from '../src/adapters/alpaca';
import { OpenRouterModel } from '../src/adapters/openrouter';
import { assertPaperAccount } from '../src/core/guards';
import { UNIQUE_KEY } from '../src/core/schema';

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`missing ${k}`); return v; };
let bad = 0;
async function check(name: string, fn: () => Promise<string>) {
  try { console.log(`OK   ${name}: ${await fn()}`); } catch (e) { bad++; console.log(`FAIL ${name}: ${String((e as Error).message).slice(0, 200)}`); }
}

const broker = new AlpacaBroker(process.env.ALPACA_BASE_URL ?? 'https://paper-api.alpaca.markets', need('ALPACA_KEY_ID'), need('ALPACA_SECRET_KEY'));
await check('alpaca account is a paper account', async () => { const a = await broker.getAccount(); assertPaperAccount(a.accountNumber); return `account ${a.accountNumber.slice(0, 2)}…, equity $${a.equity}, cash $${a.cash}, buying power $${a.buyingPower}`; });
await check('alpaca positions and open orders', async () => { const p = await broker.getPositions(); const o = await broker.listOrders({ status: 'open' }); return `${p.length} positions, ${o.length} open orders${p.length || o.length ? '  <- NOT EMPTY' : ''}`; });
await check('alpaca clock', async () => { const c = await broker.getClock(); return `${c.isOpen ? 'OPEN' : 'closed'}, next open ${c.nextOpen}, next close ${c.nextClose}`; });
await check('alpaca calendar (18 Dec, 24 Dec early close, 31 Dec)', async () => {
  const cal = await broker.getCalendar('2026-12-14', '2026-12-31');
  const f = (d: string) => cal.find((x) => x.date === d);
  return ['2026-12-18', '2026-12-24', '2026-12-25', '2026-12-31'].map((d) => `${d}: ${f(d) ? `closes ${f(d)!.close.slice(11, 16)}Z` : 'closed'}`).join('; ');
});
await check('alpaca asset + snapshot (AAPL)', async () => { const a = await broker.getAsset('AAPL'); const s = await broker.getSnapshot('AAPL'); return `${a?.name}; price ${s?.price}, prevClose ${s?.prevClose}, avg volume ${Math.round(s?.avgDailyVolume ?? 0)}`; });

await check('supabase: every table and the lock function exist', async () => {
  const db = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
  const missing: string[] = [];
  for (const t of Object.keys(UNIQUE_KEY)) { const { error } = await db.from(`anchorline_${t}`).select('*').limit(1); if (error) missing.push(t); }
  if (missing.length) throw new Error(`${missing.length} of ${Object.keys(UNIQUE_KEY).length} tables missing (${missing.slice(0, 3).join(', ')}...): apply supabase/migrations/001_anchorline.sql`);
  const l = await db.rpc('anchorline_try_lock', { p_name: 'live-check', p_owner: 'live-check', p_ttl_ms: 1000, p_now_ms: Date.now() });
  if (l.error) throw new Error(`lock function: ${l.error.message}`);
  await db.rpc('anchorline_unlock', { p_name: 'live-check', p_owner: 'live-check' });
  return `all ${Object.keys(UNIQUE_KEY).length} tables and the lock function work`;
});
await check('supabase anon key cannot read (RLS)', async () => {
  const anon = process.env.SUPABASE_ANON_KEY;
  if (!anon) return 'skipped (no SUPABASE_ANON_KEY set; optional)';
  const db = createClient(need('SUPABASE_URL'), anon, { auth: { persistSession: false } });
  const { data } = await db.from('anchorline_kv').select('*').limit(1);
  if (data && data.length) throw new Error('anon key can read rows!');
  return 'anon key reads nothing';
});

await check('openrouter model answers in JSON', async () => {
  const m = new OpenRouterModel(need('OPENROUTER_API_KEY'), process.env.OPENROUTER_MODEL ?? 'google/gemini-2.5-flash');
  const r = await m.complete({ purpose: 'rulecheck', system: 'Reply with JSON only.', user: 'Return {"ok": true}' });
  return `${r.model}, ${r.inputTokens}+${r.outputTokens} tokens, cost $${r.costUsd}, reply ${r.text.replace(/\s+/g, ' ').slice(0, 60)}`;
});

await check('gmail imap login (reads nothing)', async () => {
  const c = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user: need('GMAIL_USER'), pass: need('GMAIL_APP_PASSWORD') }, logger: false });
  await c.connect();
  try {
    const names = (await c.list()).map((m) => m.path);
    const need2 = ['INBOX', '[Gmail]/Spam', '[Gmail]/Sent Mail'];
    const missing = need2.filter((n) => !names.includes(n));
    return missing.length ? `logged in, but folders missing: ${missing.join(', ')}` : 'logged in; INBOX, Spam and Sent Mail folders found';
  } finally { await c.logout().catch(() => undefined); }
});
await check('gmail smtp login (sends nothing)', async () => {
  const t = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: need('GMAIL_USER'), pass: need('GMAIL_APP_PASSWORD') } });
  await t.verify();
  return 'smtp login accepted';
});

console.log(bad ? `\n${bad} check(s) failed` : '\nall live checks passed');
process.exit(bad ? 1 : 0);
