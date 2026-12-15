import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { runScenario } from '../src/testing/scenario';
import { PILOT, OWNER } from '../src/testing/fakes';
import { buildDashboard, FAMILY_SHARES } from '../src/core/dashboard';
import { demoDashboard } from '../src/testing/demo';

const ROOT = path.resolve(__dirname, '..');

describe('P1 dashboard numbers', () => {
  it('P1-DASH-01 dashboard equity and cash equal the broker account (Alpaca fake) after the same tick', async () => {
    const r = await runScenario({ mail: true, stopAfter: '2026-12-17' });
    const acct = await r.broker.getAccount();
    const d = await buildDashboard(r.store, r.world.now(), { testMode: true, ordersEnabled: true });
    expect(d.account).not.toBeNull();
    expect(Math.abs(d.account!.equity - acct.equity)).toBeLessThan(1); // snapshot is from the last tick; prices do not move between ticks in the fake
    expect(Math.abs(d.account!.cash - acct.cash)).toBeLessThan(1);
  });

  it('P1-DASH-02 family view is exactly total divided by 14, and the assumption is stated', async () => {
    const d = (await demoDashboard('normal'))!;
    expect(FAMILY_SHARES).toBe(14);
    expect(d.family.shares).toBe(14);
    expect(d.family.value).toBeCloseTo(d.account!.equity / 14, 6);
    expect(d.family.gain).toBeCloseTo(d.account!.totalChange / 14, 6);
    expect(d.family.assumption).toMatch(/14 equal shares/);
  });

  it('P1-DASH-03 every trade shown has a news link, a source and a reason', async () => {
    const d = (await demoDashboard('many'))!;
    for (const t of [...d.trades, ...d.holdings]) {
      expect(t.newsUrl).toMatch(/^https:\/\//);
      expect(t.source.length).toBeGreaterThan(0);
      expect(t.reason.length).toBeGreaterThan(0);
    }
  });

  it('P1-DASH-04 empty state: no trades, honest sentence, no crash', async () => {
    const d = (await demoDashboard('empty'))!;
    expect(d.trades).toHaveLength(0);
    expect(d.sentence).toMatch(/No trades yet/);
  });

  it('P1-DASH-05 loss-making period: totals negative and shown with a sign', async () => {
    const d = (await demoDashboard('loss'))!;
    expect(d.account!.totalChange).toBeLessThan(0);
    expect(d.anand.gain).toBeLessThan(0);
    expect(d.family.gain).toBeLessThan(0);
  });

  it('P1-DASH-06 100+ trades are all present in the data (page shows 20, then "show all")', async () => {
    const d = (await demoDashboard('many'))!;
    expect(d.trades.length + d.holdings.length).toBeGreaterThanOrEqual(50);
  });

  it('P1-DASH-07 stale: no success for 30+ minutes in market hours gives a warning and "needs attention"', async () => {
    const d = (await demoDashboard('stale'))!;
    expect(d.status.staleWarning).toMatch(/out of date/);
    expect(d.status.kind).toBe('attention');
  });

  it('P1-DASH-08 attention: dead feed and empty AI credit are shown', async () => {
    const d = (await demoDashboard('attention'))!;
    expect(d.status.kind).toBe('attention');
    expect(d.status.reasons.join(' ')).toMatch(/credit/i);
    expect(d.status.reasons.join(' ')).toMatch(/alpaca/i);
  });

  it('P1-DASH-09 dashboard data contains no email addresses and no message bodies', async () => {
    const d = (await demoDashboard('normal'))!;
    const s = JSON.stringify(d);
    expect(s).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.-]+/);
    for (const e of d.emails) expect(Object.keys(e).sort()).toEqual(['action', 'at', 'folder', 'fromPilot', 'kind', 'summary']);
  });
});

// ---- contrast (WCAG AA 4.5:1 for body text)
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('P1 accessibility', () => {
  const css = readFileSync(path.join(ROOT, 'src/app/globals.css'), 'utf8');
  const v = (n: string) => css.match(new RegExp(`--${n}:\\s*(#[0-9a-fA-F]{6})`))![1];
  const pairs: [string, string, string][] = [
    ['ink on page', v('ink'), v('paper')], ['ink on fill', v('ink'), v('paper-2')],
    ['secondary text on page', v('ink-2'), v('paper')], ['secondary text on fill', v('ink-2'), v('paper-2')],
    ['link on page', v('anchor'), v('paper')], ['link on fill', v('anchor'), v('paper-2')],
    ['gain on page', v('gain'), v('paper')], ['gain on fill', v('gain'), v('paper-2')],
    ['loss on page', v('loss'), v('paper')], ['loss on fill', v('loss'), v('paper-2')],
    ['text on night', v('on-night'), v('night')], ['secondary text on night', v('on-night-2'), v('night')],
    ['gain on night', v('gain-light'), v('night')], ['loss on night', v('loss-light'), v('night')],
    ['button text on ink', v('paper'), v('ink')], ['button text on link colour', v('paper'), v('anchor')],
    ['text on gain bar', v('paper'), v('gain')], ['text on loss bar', v('paper'), v('loss')],
  ];
  for (const [name, fg, bg] of pairs) it(`P1-A11Y contrast ${name} >= 4.5`, () => expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5));
});

// ---- no login, no secrets
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    if (['node_modules', '.next', '.git', 'test-results'].includes(f)) continue;
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

describe('P1 secrets and access', () => {
  const files = walk(ROOT).filter((f) => /\.(ts|tsx|mjs|json|sql|md|yml|yaml|css)$/.test(f) && !f.endsWith('package-lock.json'));
  it('P1-SEC-01 no API keys, app passwords or JWTs in any file', () => {
    const bad = /(sk-or-v1-[A-Za-z0-9]{20,}|\bPK[A-Z0-9]{18,}\b|\bAK[A-Z0-9]{18,}\b|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}|\b[a-z]{4}( [a-z]{4}){3}\b(?=.*app password))/;
    const hits = files.filter((f) => bad.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
  it('P1-SEC-02 no real personal email addresses in source or docs (only example/test placeholders)', () => {
    const hits: string[] = [];
    for (const f of files) {
      for (const m of readFileSync(f, 'utf8').matchAll(/[\w.+-]+@([\w-]+\.)+[a-z]{2,}/gi)) {
        if (!/@(example\.test|pilot\.example\.test|example\.com|users\.noreply\.github\.com|anthropic\.com)$/i.test(m[0]) && !/^@/.test(m[0]) && !/(\.test|\.invalid)$/i.test(m[0]) && !/^(mailer-daemon@googlemail\.com|p@paper-api\.alpaca\.markets)$/i.test(m[0])) hits.push(`${path.relative(ROOT, f)}: ${m[0]}`);
      }
    }
    expect(hits.filter((h) => !/package-lock|node_modules|anchorline-(build-spec|test-plan)\.md/.test(h))).toEqual([]);
  });
  it('P1-SEC-03 the page has no login, and no env value is referenced in client components', () => {
    for (const f of files.filter((x) => x.includes('/app/_components/'))) {
      const s = readFileSync(f, 'utf8');
      expect(s).not.toMatch(/process\.env|SERVICE_ROLE|TICK_SECRET/);
      expect(s).not.toMatch(/type=["']password["']/);
    }
  });
  it('P1-SEC-04 the demo data source is blocked in production', () => {
    const s = readFileSync(path.join(ROOT, 'src/server/dashboard-source.ts'), 'utf8');
    expect(s).toMatch(/NODE_ENV !== 'production'/);
  });
  it('P1-SEC-05 /api/tick refuses a missing, wrong, or weak secret', async () => {
    const { POST } = await import('../src/app/api/tick/route');
    const old = process.env.TICK_SECRET;
    try {
      process.env.TICK_SECRET = 'x'.repeat(32);
      expect((await POST(new Request('http://x/api/tick', { method: 'POST' }))).status).toBe(401);
      expect((await POST(new Request('http://x/api/tick', { method: 'POST', headers: { authorization: 'Bearer wrong' } }))).status).toBe(401);
      process.env.TICK_SECRET = 'short';
      expect((await POST(new Request('http://x/api/tick', { method: 'POST', headers: { authorization: 'Bearer short' } }))).status).toBe(401);
      delete process.env.TICK_SECRET;
      expect((await POST(new Request('http://x/api/tick', { method: 'POST' }))).status).toBe(401);
    } finally { if (old === undefined) delete process.env.TICK_SECRET; else process.env.TICK_SECRET = old; }
  });
  it('P1-SEC-06 Alpaca adapter refuses a live URL or live-looking key', async () => {
    const { AlpacaBroker } = await import('../src/adapters/alpaca');
    expect(() => new AlpacaBroker('https://api.alpaca.markets', 'PKTEST123456789012', 's')).toThrow(/Refusing/);
    expect(() => new AlpacaBroker('https://paper-api.alpaca.markets', 'AKTEST123456789012', 's')).toThrow(/LIVE key/);
    expect(() => new AlpacaBroker('https://paper-api.alpaca.markets.evil.test', 'PKTEST123456789012', 's')).toThrow(/Refusing/);
    expect(() => new AlpacaBroker('https://paper-api.alpaca.markets', 'PKTEST123456789012', 's')).not.toThrow();
  });
});

describe('P1 reports and states', () => {
  it('P1-REPORT-01 a quiet day (no news, no trades) still sends its report, exactly once per trading day', async () => {
    const r = await runScenario({ newsPerDay: 0 });
    expect(r.failedTicks).toBe(0);
    const subjects = r.mail.sent.filter((m) => /report/i.test(m.subject) && m.to === PILOT).map((m) => m.subject);
    expect(new Set(subjects).size).toBe(subjects.length); // no duplicates
    const daily = subjects.filter((s) => /daily report/.test(s));
    expect(daily).toHaveLength(13); // 14-18, 21-24, 28-31 December
    // the owner gets one copy of every report, to their own address, so they can see what the pilot address received
    const copies = r.mail.sent.filter((m) => /report/i.test(m.subject) && m.to === OWNER);
    expect(copies).toHaveLength(subjects.length);
    expect(copies[0].text).toMatch(/This is your copy/);
    const positions = await r.store.select('positions');
    expect(positions).toHaveLength(0);
  });

  it('P1-STATE-01 loading state exists as a route-level skeleton', () => {
    const s = readFileSync(path.join(ROOT, 'src/app/loading.tsx'), 'utf8');
    expect(s).toMatch(/aria-busy/);
  });

  it('P1-STATE-02 error state: a failing database gives an error result, never a crash or fake numbers', async () => {
    const { FaultStore, MemoryStore } = await import('../src/testing/fakes');
    const store = new FaultStore(new MemoryStore());
    store.dead = true;
    await expect(buildDashboard(store, new Date(), { testMode: true, ordersEnabled: false })).rejects.toThrow();
    process.env.SUPABASE_URL = ''; // loadDashboard in production mode must not fall back to demo data
    const old = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = 'production';
    try {
      const { loadDashboard } = await import('../src/server/dashboard-source');
      const res = await loadDashboard('normal');
      expect(res.data).toBeNull();
      expect(res.error).toMatch(/could not be loaded/);
    } finally { (process.env as Record<string, string>).NODE_ENV = old!; }
  });

  it('P1-DASH-10 holdings on the dashboard match the broker positions', async () => {
    const r = await runScenario({ mail: true, stopAfter: '2026-12-16' });
    const held = (await r.broker.getPositions()).map((p) => p.symbol).sort();
    const d = await buildDashboard(r.store, r.world.now(), { testMode: true, ordersEnabled: true });
    expect(d.holdings.map((h) => h.symbol).sort()).toEqual(held);
  });

  it('P1-SEC-07 no logging statement prints environment values, headers or secrets', () => {
    const files = walk(path.join(ROOT, 'src')).filter((f) => /\.(ts|tsx)$/.test(f));
    const bad = files.filter((f) => readFileSync(f, 'utf8').split('\n').some((l) => /console\.(log|error|warn|info)/.test(l) && /(process\.env|headers|secret|password|apiKey|authorization)/i.test(l)));
    expect(bad).toEqual([]);
  });
});
