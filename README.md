# Anchorline Capital

An unattended, news-driven **paper** trading agent with a read-only dashboard. It never trades real money: the code refuses to start against anything except `https://paper-api.alpaca.markets` with a paper key (`PK...`) and a paper account number (`PA...`).

## Safe by default

- `ORDERS_ENABLED` is `false` unless set to exactly `true`. With it off, the whole pipeline runs and records decisions, but no order is sent to the broker.
- `TEST_MODE` is `true` unless set to exactly `false`. In test mode every email goes to the owner with a `[TEST]` prefix, never to the pilot address, and the dashboard shows a "Test mode" badge.
- Hard limits (7% per stock, 75% invested, -4% stop, -3% day-loss halt, 18 hour news age, and so on) are enforced in code. The model only returns a validated decision; it never sets size, stop, link or time. Emails can tighten limits, and can loosen position size (up to 9% per stock) and total invested (up to 90%); nothing else can go past its default, and the 10% per-stock rule never moves.

## Commands

| Command | What it does |
|---|---|
| `npm test` | Full test suite (83 tests, no network, no keys needed) |
| `npm run test:report` | Suite plus a PASS / FAIL / NOT RUN table for every row of the test plan |
| `npm run rehearsal` | Simulated 14 to 31 December with a fake clock and synthetic news |
| `npm run golive:check` | Runs the P0 tests; exits non-zero if any fails |
| `npm run feeds:check` | Live check of the news feeds (needs network; see `.env.example`) |
| `npm run dev` | Dashboard. In development only, add `?demo=normal` (also `empty`, `loss`, `many`, `stale`, `attention`, `error`, `slow`) to see designed states with fake data |

## What has been verified, and what has not

Verified by automated tests against fakes (broker, model, news, mail, database, clock) with fault injection: every P0 row, the hard limits, the dashboard data, contrast, secret scanning, and the 605-tick rehearsal.

**Not verified. Read this before going live:**

1. **Nothing has run against a live service.** The Alpaca, OpenRouter, Gmail, Supabase and news adapters are written and typecheck, but no real request has been made.
2. **Gmail sender authentication is unproven.** The check reads Gmail's own `Authentication-Results: mx.google.com` header (dkim and dmarc pass and aligned with the pilot domain). It has not been run against a real message from the pilot address. If Gmail words that header differently, valid mail will be ignored (a safe failure), and the check needs adjusting.
3. **OTO stop orders on Alpaca paper.** Each buy is sent as a market order with a GTC stop leg attached. The agent also re-checks stops every tick, but the first live buy must be inspected to confirm the stop leg exists.
4. **ETF and leveraged-fund filtering is a name heuristic plus a denylist.** Sector exclusion ("no tech stocks") relies on the sector label the model returns.
5. **When the database is down**, emergency exits use the built-in default rules, not rules tightened by email.
6. **Rehearsal news is synthetic.** The fixtures are not real past headlines.
7. **The Alpaca market-data feed** defaults to `iex` for prices. Volume uses SIP daily bars (allowed with a 15 minute delay on the free plan). Check that the one-million-share volume filter behaves as intended on the first live day.
8. **Feed URLs for the Fed and BLS** are configurable and unverified. Run `npm run feeds:check`.
9. The OpenRouter model id in `.env.example` must be confirmed against the current OpenRouter model list.
10. Not yet done: a live end-to-end run on a second paper account (rehearsal step 2), and the assessed-account check (step 3).

## Before turning real (paper) orders on

1. Create the second Alpaca paper account, the OpenRouter key, the Gmail app password and the Supabase project. Fill `.env.local` from `.env.example`. Keep `TEST_MODE=true`, `ORDERS_ENABLED=false`.
2. Apply `supabase/migrations/001_anchorline.sql`, then `supabase/cron.sql` (fill in the placeholders first).
3. Run `npm run feeds:check`, then `npm run golive:check`.
4. Deploy, call `/api/tick` once by hand with the bearer secret, and read the dashboard.
5. Rehearsal step 2 on the test account during market hours. Only then switch to the assessed account, confirm it holds no positions or orders, and set `TEST_MODE=false` and `ORDERS_ENABLED=true`.

## Layout

- `src/core`: pure trading logic, no network. Everything external sits behind interfaces in `src/core/interfaces.ts`.
- `src/adapters`: Alpaca (paper only), OpenRouter, news feeds, Gmail, link checker, clock.
- `src/server`: configuration, composition root, Supabase store, dashboard loader.
- `src/app`: dashboard page and the `/api/tick` and `/api/health` routes.
- `src/testing`: fakes, the scenario simulator, dev-only demo data.
- `supabase`: migration (row-level security on, no policies, so the public key reads nothing) and the scheduler.
- `.github/workflows`: a backup tick schedule and a health check that fails when ticks stop.
