import type { Deps, Store } from '../core/interfaces';
import { AlpacaBroker } from '../adapters/alpaca';
import { systemClock } from '../adapters/clock';
import { AlpacaNewsFeed, RssMacroFeed, SecEdgarFeed } from '../adapters/feeds';
import { GmailMailbox } from '../adapters/gmail';
import { HttpLinkChecker } from '../adapters/links';
import { OpenRouterModel } from '../adapters/openrouter';
import type { NewsFeed } from '../core/interfaces';
import { opt, required, runtimeEnv } from './config';
import { SupabaseStore } from './supabase-store';

let store: Store | null = null;
/** Database only: the dashboard needs nothing else. */
export function getStore(): Store {
  return (store ??= new SupabaseStore(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY')));
}

/** Full dependency set for a tick. Throws if any required setting is missing; the tick route turns that into an alert-less 500 (nothing trades). */
export function buildDeps(): Deps {
  const env = runtimeEnv();
  const s = getStore();
  const keyId = required('ALPACA_KEY_ID');
  const secret = required('ALPACA_SECRET_KEY');
  const generic = 'anchorline-paper-agent/0.1';
  const sec = opt('SEC_CONTACT_EMAIL');
  const feeds: NewsFeed[] = [new AlpacaNewsFeed(keyId, secret)];
  if (sec) feeds.push(new SecEdgarFeed(`Anchorline paper research ${sec}`));
  feeds.push(
    new RssMacroFeed('fed-press', 'fed', opt('FED_FEED_URL') ?? 'https://www.federalreserve.gov/feeds/press_all.xml', generic),
    new RssMacroFeed('bls-latest', 'bls', opt('BLS_FEED_URL') ?? 'https://www.bls.gov/feed/bls_latest.rss', generic),
  );
  const cursors = {
    async get(folder: string) { const r = await s.get('kv', { key: `imap_cursor:${folder}` }); return Number((r?.value as { uid?: number } | undefined)?.uid ?? 0); },
    async set(folder: string, uid: number) { await s.upsert('kv', { key: `imap_cursor:${folder}`, value: { uid } }); },
  };
  return {
    clock: systemClock,
    broker: new AlpacaBroker(opt('ALPACA_BASE_URL') ?? 'https://paper-api.alpaca.markets', keyId, secret),
    model: new OpenRouterModel(required('OPENROUTER_API_KEY'), env.modelId),
    feeds,
    links: new HttpLinkChecker(generic),
    mail: new GmailMailbox(required('GMAIL_USER'), required('GMAIL_APP_PASSWORD'), env.pilotAddress, cursors),
    store: s,
    env,
  };
}
