// Live check of every news feed. Run by hand: npm run feeds:check. Needs network.
// Optional env: ALPACA_KEY_ID, ALPACA_SECRET_KEY (Alpaca news), SEC_CONTACT_EMAIL (EDGAR; sent only to sec.gov as the User-Agent contact).
import { AlpacaNewsFeed, RssMacroFeed, SecEdgarFeed } from '../src/adapters/feeds';
import type { NewsFeed } from '../src/core/interfaces';

const feeds: NewsFeed[] = [];
if (process.env.ALPACA_KEY_ID && process.env.ALPACA_SECRET_KEY) feeds.push(new AlpacaNewsFeed(process.env.ALPACA_KEY_ID, process.env.ALPACA_SECRET_KEY));
else console.log('SKIP alpaca: set ALPACA_KEY_ID and ALPACA_SECRET_KEY');
if (process.env.SEC_CONTACT_EMAIL) feeds.push(new SecEdgarFeed(`Anchorline paper research ${process.env.SEC_CONTACT_EMAIL}`));
else console.log('SKIP sec-8k: set SEC_CONTACT_EMAIL (SEC requires a contact in the User-Agent)');
const ua = 'anchorline-paper-agent/0.1';
feeds.push(
  new RssMacroFeed('fed-press', 'fed', process.env.FED_FEED_URL ?? 'https://www.federalreserve.gov/feeds/press_all.xml', ua),
  new RssMacroFeed('bls-latest', 'bls', process.env.BLS_FEED_URL ?? 'https://www.bls.gov/feed/bls_latest.rss', ua),
);
let bad = 0;
for (const f of feeds) {
  try {
    const items = await f.fetch(new Date());
    console.log(`${items.length ? 'OK  ' : 'EMPTY'} ${f.name} (${f.kind}): ${items.length} items${items[0] ? `; newest: "${items[0].headline.slice(0, 70)}" ${items[0].url}` : ''}`);
    if (!items.length) bad++;
  } catch (e) { bad++; console.log(`FAIL ${f.name}: ${(e as Error).message}`); }
}
process.exit(bad ? 1 : 0);
