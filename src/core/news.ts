import type { Ctx } from './ctx';
import type { NewsRow } from './schema';
import { newsAgeHours } from './limits';
import { ist } from './time';

export interface IngestReport { feeds: Record<string, { ok: boolean; items: number; error?: string }>; added: number }

/** Pulls every feed independently. One failing feed never stops the others; a failing COMPANY feed blocks buying this tick. */
export async function ingestNews(ctx: Ctx): Promise<IngestReport> {
  const { deps, now } = ctx;
  const nowIso = now.toISOString();
  const report: IngestReport = { feeds: {}, added: 0 };
  // One query for ids we already have, instead of one database round trip per item per tick.
  const known = new Set((await deps.store.select('news_items', { orderBy: ['created_at', 'desc'], limit: 1500 })).map((r) => r.id));
  for (const feed of deps.feeds) {
    const prev = await deps.store.get('feed_status', { feed: feed.name });
    try {
      const items = await feed.fetch(now);
      report.feeds[feed.name] = { ok: true, items: items.length };
      await deps.store.upsert('feed_status', { feed: feed.name, ok: true, last_ok_at: nowIso, last_error: null, last_checked_at: nowIso, items_last: items.length });
      const fresh: NewsRow[] = [];
      for (const it of items) {
        if (known.has(it.id)) continue;
        known.add(it.id);
        const macro = it.kind === 'macro';
        const tooOld = newsAgeHours(it.publishedAt, now) > ctx.settings.maxNewsAgeHours;
        const noTicker = !macro && it.symbols.length === 0;
        const row: NewsRow = {
          id: it.id, provider: it.provider, source_key: it.sourceKey, source_name: it.sourceName, url: it.url, headline: it.headline, summary: it.summary,
          published_at: it.publishedAt, fetched_at: it.fetchedAt, symbols: it.symbols, kind: it.kind,
          status: macro ? 'considered' : tooOld || noTicker ? 'skipped' : 'new',
          skip_reason: macro ? 'economic news: context only, cannot justify a stock purchase' : tooOld ? `older than ${ctx.settings.maxNewsAgeHours} hours` : noTicker ? 'not tied to a listed company' : null,
          created_at: nowIso,
        };
        fresh.push(row);
      }
      // Insert in parallel batches: one round trip per row made a busy tick take over a minute.
      for (let i = 0; i < fresh.length; i += 10) {
        const rs = await Promise.all(fresh.slice(i, i + 10).map((row) => deps.store.insert('news_items', row)));
        report.added += rs.filter((r) => r.inserted).length;
      }
    } catch (e) {
      const msg = (e as Error).message.slice(0, 200);
      report.feeds[feed.name] = { ok: false, items: 0, error: msg };
      await deps.store.upsert('feed_status', { feed: feed.name, ok: false, last_ok_at: prev?.last_ok_at ?? null, last_error: msg, last_checked_at: nowIso, items_last: 0 });
      if (feed.kind === 'company') ctx.buysBlocked.add(`news feed "${feed.name}" is down`);
      ctx.errors.push(`feed ${feed.name}: ${msg}`);
    }
  }
  void ist;
  return report;
}
