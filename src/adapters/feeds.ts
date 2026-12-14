import { XMLParser } from 'fast-xml-parser';
import type { NewsFeed } from '../core/interfaces';
import { FeedError, type NewsItem } from '../core/types';
import { httpJson } from './http';

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
const arr = <T>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const iso = (s: string | undefined, fallback: Date): string => { const d = s ? new Date(s) : null; return d && !isNaN(d.getTime()) ? d.toISOString() : fallback.toISOString(); };

/** Company news from Alpaca's news API (needs the same paper key). */
export class AlpacaNewsFeed implements NewsFeed {
  readonly name = 'alpaca';
  readonly kind = 'company' as const;
  constructor(private keyId: string, private secret: string, private lookbackHours = 24) {}
  async fetch(now: Date): Promise<NewsItem[]> {
    const start = new Date(now.getTime() - this.lookbackHours * 3600_000).toISOString();
    const out: NewsItem[] = [];
    let page: string | null = null;
    for (let i = 0; i < 3; i++) {
      const q = new URLSearchParams({ start, limit: '50', sort: 'desc', include_content: 'false' });
      if (page) q.set('page_token', page);
      const r = await httpJson(`https://data.alpaca.markets/v1beta1/news?${q}`, { headers: { 'APCA-API-KEY-ID': this.keyId, 'APCA-API-SECRET-KEY': this.secret } });
      if (r.status !== 200) throw new FeedError(`Alpaca news HTTP ${r.status}`);
      const b = r.body as { news?: Record<string, unknown>[]; next_page_token?: string | null };
      for (const n of b.news ?? []) {
        const src = String(n.source ?? 'unknown');
        const author = String(n.author ?? '').trim();
        out.push({
          id: `alpaca:${n.id}`, provider: 'alpaca', sourceKey: `alpaca:${src}${author ? '/' + author : ''}`, sourceName: author ? `${src} (${author})` : src,
          url: String(n.url ?? ''), headline: String(n.headline ?? ''), summary: String(n.summary ?? ''),
          publishedAt: iso(String(n.created_at), now), fetchedAt: now.toISOString(),
          symbols: arr(n.symbols as string[] | undefined).map(String).filter((s) => /^[A-Z]{1,5}$/.test(s)), kind: 'company',
        });
      }
      page = b.next_page_token ?? null;
      if (!page) break;
    }
    return out;
  }
}

/** SEC EDGAR current 8-K filings. SEC requires a contact in the User-Agent; the address comes from SEC_CONTACT_EMAIL and goes to sec.gov only. */
export class SecEdgarFeed implements NewsFeed {
  readonly name = 'sec-8k';
  readonly kind = 'company' as const;
  private tickers: Map<number, string> | null = null;
  constructor(private userAgent: string) {}
  private async cikMap(): Promise<Map<number, string>> {
    if (this.tickers) return this.tickers;
    const r = await httpJson('https://www.sec.gov/files/company_tickers.json', { headers: { 'user-agent': this.userAgent } });
    if (r.status !== 200) throw new FeedError(`SEC tickers HTTP ${r.status}`);
    const m = new Map<number, string>();
    for (const v of Object.values(r.body as Record<string, { cik_str: number; ticker: string }>)) m.set(Number(v.cik_str), v.ticker);
    return (this.tickers = m);
  }
  async fetch(now: Date): Promise<NewsItem[]> {
    const r = await httpJson('https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&count=40&output=atom', { headers: { 'user-agent': this.userAgent } });
    if (r.status !== 200) throw new FeedError(`SEC EDGAR HTTP ${r.status}`);
    const map = await this.cikMap();
    const doc = xml.parse(r.text) as { feed?: { entry?: unknown } };
    const out: NewsItem[] = [];
    for (const e of arr(doc.feed?.entry as Record<string, unknown> | Record<string, unknown>[] | undefined)) {
      const title = String(e.title ?? '');
      const link = String((e.link as { '@_href'?: string } | undefined)?.['@_href'] ?? '');
      const cik = Number(title.match(/\((\d{7,10})\)/)?.[1]);
      const sym = map.get(cik);
      if (!sym || !link) continue;
      out.push({
        id: `sec:${String(e.id ?? link)}`, provider: 'sec', sourceKey: 'sec:8-K', sourceName: 'SEC EDGAR 8-K', url: link, headline: title.replace(/\s*\(\d{7,10}\)\s*\(Filer\)/, ''),
        summary: String(e.summary ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500),
        publishedAt: iso(String(e.updated), now), fetchedAt: now.toISOString(), symbols: [sym], kind: 'company',
      });
    }
    return out;
  }
}

/** Government macro releases: context only, can never justify a purchase. A failure only warns. */
export class RssMacroFeed implements NewsFeed {
  readonly kind = 'macro' as const;
  constructor(readonly name: string, private provider: 'fed' | 'bls' | 'bea', private url: string, private userAgent: string) {}
  async fetch(now: Date): Promise<NewsItem[]> {
    const r = await httpJson(this.url, { headers: { 'user-agent': this.userAgent } });
    if (r.status !== 200) throw new FeedError(`${this.name} HTTP ${r.status}`);
    const doc = xml.parse(r.text) as { rss?: { channel?: { item?: unknown } }; feed?: { entry?: unknown } };
    const items = arr((doc.rss?.channel?.item ?? doc.feed?.entry) as Record<string, unknown> | Record<string, unknown>[] | undefined);
    return items.slice(0, 20).map((i) => {
      const link = typeof i.link === 'string' ? i.link : String((i.link as { '@_href'?: string } | undefined)?.['@_href'] ?? i.guid ?? '');
      return {
        id: `${this.provider}:${String(i.guid ?? link)}`, provider: this.provider, sourceKey: `${this.provider}:feed`, sourceName: this.name, url: link,
        headline: String(i.title ?? ''), summary: String(i.description ?? i.summary ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500),
        publishedAt: iso(String(i.pubDate ?? i.updated ?? ''), now), fetchedAt: now.toISOString(), symbols: [], kind: 'macro' as const,
      };
    });
  }
}
