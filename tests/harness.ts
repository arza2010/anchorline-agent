import { FakeBroker, FakeFeed, FakeLinks, FakeMailbox, FakeModel, FakeWorld, MemoryStore, OURS, OWNER, PILOT, testEnv } from '../src/testing/fakes';
import type { Deps, RawMail, RuntimeEnv } from '../src/core/interfaces';
import type { NewsItem } from '../src/core/types';
import { runTick, type TickResult } from '../src/core/tick';
import { etWallToInstant } from '../src/core/time';

export { PILOT, OWNER, OURS };
export const MON = '2026-12-14';

export interface Sys {
  world: FakeWorld; broker: FakeBroker; model: FakeModel; feed: FakeFeed; links: FakeLinks; mail: FakeMailbox; store: MemoryStore; deps: Deps;
  tick(): Promise<TickResult>;
  /** Jump to HH:MM Eastern on a date, then tick. */
  tickAtET(date: string, hhmm: string): Promise<TickResult>;
  at(date: string, hhmm: string): void;
  news(o: Partial<NewsItem> & { ticker: string; headline: string }): NewsItem;
  position(symbol: string): ReturnType<MemoryStore['select']>;
}

export function makeSystem(opts: { env?: Partial<RuntimeEnv>; cash?: number; tickers?: string[]; start?: string } = {}): Sys {
  const world = new FakeWorld(opts.start ?? `${MON}T15:00:00Z`); // 10:00 ET, 30 min after the open
  const broker = new FakeBroker(world, opts.cash ?? 100_000);
  const model = new FakeModel();
  const feed = new FakeFeed('alpaca', 'company');
  const links = new FakeLinks();
  const mail = new FakeMailbox();
  const store = new MemoryStore();
  world.setPrice('SPY', 500);
  for (const t of opts.tickers ?? ['AAA', 'BBB', 'CCC', 'DDD', 'EEE']) world.setPrice(t, 50, { prevClose: 50 });
  const deps: Deps = { clock: world, broker, model, feeds: [feed], links, mail, store, env: testEnv(opts.env) };
  const sys: Sys = {
    world, broker, model, feed, links, mail, store, deps,
    tick: () => runTick(deps),
    at(date, hhmm) { world.set(etWallToInstant(date, hhmm).toISOString()); },
    async tickAtET(date, hhmm) { sys.at(date, hhmm); return runTick(deps); },
    news(o) {
      const now = world.now();
      const it: NewsItem = {
        id: o.id ?? `alpaca:${o.ticker}-${Math.abs(hash(o.headline))}`, provider: 'alpaca', sourceKey: 'alpaca:benzinga', sourceName: 'Benzinga',
        url: o.url ?? `https://news.example.test/${o.ticker}/${Math.abs(hash(o.headline))}`, headline: o.headline, summary: o.summary ?? `${o.ticker} Corporation said so.`,
        publishedAt: o.publishedAt ?? new Date(now.getTime() - 60 * 60_000).toISOString(), fetchedAt: now.toISOString(), symbols: o.symbols ?? [o.ticker], kind: o.kind ?? 'company',
      };
      return it;
    },
    position(symbol) { return store.select('positions', { where: { symbol } as never }); },
  };
  return sys;
}
function hash(s: string) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return h; }

export const buyOrders = (s: Sys) => s.broker.orders.filter((o) => o.side === 'buy');
export const sellSubmits = (s: Sys) => s.broker.submitted.filter((o) => o.side === 'sell' && o.type === 'market');

/** A realistic Gmail-stamped authenticated message from the pilot address. */
export function pilotMail(text: string, o: Partial<RawMail> & { id?: string; auth?: 'pass' | 'none' | 'dmarcfail' | 'wrongdomain' | 'notfirst' | 'foreignserver' } = {}): RawMail {
  const domain = PILOT.split('@')[1];
  const pass = `mx.google.com; dkim=pass header.i=@${domain} header.s=google header.b=abc123; spf=pass (google.com: domain of ${PILOT} designates 209.85.220.41 as permitted sender) smtp.mailfrom=${PILOT}; dmarc=pass (p=NONE sp=NONE dis=NONE) header.from=${domain}`;
  const ar: string[] = [];
  switch (o.auth ?? 'pass') {
    case 'pass': ar.push(pass); break;
    case 'dmarcfail': ar.push(pass.replace('dmarc=pass', 'dmarc=fail')); break;
    case 'wrongdomain': ar.push(pass.replace(`header.i=@${domain}`, 'header.i=@evil.test')); break;
    case 'notfirst': ar.push('mx.example.org; dkim=none', pass); break;
    case 'foreignserver': ar.push(`evil.test; dkim=pass header.i=@${domain}; dmarc=pass header.from=${domain}`); break;
    case 'none': break;
  }
  const id = o.id ?? `<m-${Math.random().toString(36).slice(2)}@mail.example.test>`;
  return {
    messageId: id, folder: 'INBOX', fromName: 'Squad One', fromAddress: PILOT, headers: { 'authentication-results': ar, from: [`Squad One <${PILOT}>`] },
    subject: 'Anchorline rules', date: new Date().toISOString(), text, html: null, attachments: [], inReplyTo: null, ...o,
  };
}
export function strangerMail(text: string, from: string, o: Partial<RawMail> = {}): RawMail {
  return { messageId: `<s-${Math.random().toString(36).slice(2)}@x.test>`, folder: 'INBOX', fromName: 'Someone', fromAddress: from, headers: { 'authentication-results': ['mx.google.com; dkim=pass header.i=@x.test; dmarc=pass header.from=x.test'], from: [from] }, subject: 'Anchorline pilot rule change', date: new Date().toISOString(), text, html: null, attachments: [], inReplyTo: null, ...o };
}
