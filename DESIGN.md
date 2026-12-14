# Anchorline design rules

One design system for all three views (Karthik, Family, Mr Anand). Views differ in density and in what they show. They never differ in fonts, colours, spacing or components.

## Direction: kinetic editorial

The page reads like a financial front page that moves with the reader. The data is the hero. Motion is used to explain the data, never to decorate it.

If a screen could pass as a game, a children's app or a template, it fails this document.

## Cohorts

| Cohort | Job | Density |
|---|---|---|
| Karthik and assessors | Audit every trade, open every link | Dense, scannable |
| Families | See their one-fourteenth | Calm, plain language, one number |
| Mr Anand | A 20-second glance | One sentence and three figures |

## The two promises

1. Everything is reachable in one vertical scroll, with three views one tap away in a sticky bar.
2. Every trade shows its news link and written reason with at most one tap. Evidence is never hidden behind animation.

## Colour (five core tokens plus semantics)

| Token | Hex | Use |
|---|---|---|
| paper | `#f2f3ef` | page |
| paper-2 | `#e5e7e1` | fills, tracks |
| ink | `#0d1117` | text |
| ink-2 | `#4b5260` | secondary text |
| anchor | `#17308f` | links, focus, the one accent |
| night | `#0a1026` | the hero band only |
| gain / loss | `#096b41` / `#b42318` | only when a number is a gain or a loss. Always paired with a sign or arrow. |
| gain-light / loss-light | `#5fd49a` / `#ff8a7d` | gain and loss on night |

No gradients, no yellow, no decorative colour. Text contrast is at least 4.5:1, checked by a test.

## Type

| Role | Family | Notes |
|---|---|---|
| Display, headlines, the big numbers, written reasons | Newsreader (variable: opsz, wght) | Optical size and weight move with scroll |
| Interface, labels, tables | Instrument Sans (variable: wdth, wght) | Tabular figures everywhere (`tnum`) |

Sentence case. No all-caps labels, no monospace, no middle-dot meta strings.

## Shape

Radius 2 to 6px. 1px hairline rules in `--rule`. No offset shadows, no rotation, no thick outlines. Structure comes from rules and whitespace, as in a printed page.

## Icons

One family: 1.5px stroke, round caps, one colour, 20px. Used only where they speed up scanning: external link, news, mail, warning, check, arrows for direction. Never as decoration, never as characters or mascots.

## Motion is information

Allowed, and encouraged:
- **Scroll-linked:** the account number condenses into the sticky bar as you leave the hero. The chart line draws as you scroll through it, and trade markers surface as the line reaches them. Section headlines settle their weight and size as they cross the viewport.
- **Kinetic type:** big figures morph digit by digit when a value changes. Headline words slide up out of a mask once.
- **Data presentation:** limits are linear bars with a tick, filling to their value. The pilot week fills in day by day.
- **Interaction:** scrub the chart, open a trade to read its evidence, change view.

Rules:
- One signature moment per view. Everything else is quiet.
- Nothing loops on its own. Nothing moves unless the reader scrolled, tapped or the data changed.
- Natural easing, 150 to 700ms. No stepped or sprite-style motion.
- Motion never gates content. All text is in the HTML and readable with scripts off.
- No `prefers-reduced-motion` handling. This was an explicit product decision.

## Copy

Plain, calm and specific. A loss is stated as plainly as a gain. No jokes, no exclamation marks. Times are shown in IST. Day tiles use the US market date.

## Verification

- `tests/p1-dashboard.test.ts` checks contrast of every text and background pair above, the absence of secrets in components, and the empty, loading, error and stale states.
- Screenshots at 360px and 1280px for every view and every state go to `test-results/screens/`.

## Signature features (added after the first kinetic pass)

These are the "oomph". Each one shows something only this system can show, and each one runs on real data, never invented numbers.

1. **Time machine.** One shared moment for the whole page (`time.tsx`). `rewind(data, i)` in `src/core/rewind.ts` is a pure function that rebuilds the dashboard as it stood at any reading, so every section renders from it unchanged. Drag the dock, press and drag the chart, press play, or click a bar in the agent's log. The hero turns a slightly lighter slate and says "Replaying ...". Future emails, thoughts and trades disappear. Playback takes 18 seconds for the whole week.
2. **Trade replay.** Opening a trade plays it from the news story to the sale on a real time axis (`Replay.tsx`). The price line is the prices the agent recorded each market-hours tick (`kv.marks`). Where none were recorded the two ends are joined with a dotted line and a note says so. Open positions carry a ring that empties toward the sell-by deadline.
3. **Agent's mind.** A strip with one bar per stretch of 10-minute checks, plus a feed of what it read, bought, passed on and sold, each with its link and reason. Quiet checks fold into one line.
4. **Rules by email.** Karthik's words (addresses and links removed) next to the exact limit changes, old value struck through, new value in. Driven by `settings_versions`.
5. **Cursor field.** Fine horizontal lines behind the hero and, fainter, the page. They bend toward the pointer and brighten, then settle. The loop stops when the pointer stops, so nothing runs while idle.
6. **Side rail.** An anchor line down the left edge. The anchor rides it as you scroll, dots jump to sections, names appear on hover or focus. Below 1000px it becomes a Sections menu in the top bar.

Rules that still hold: motion is information, nothing loops while idle, content is never gated behind motion, no reduced-motion handling (product decision), no email addresses on the page.

## Second round of signature features

Four more features were added on the same base. Each one is drawn from real recorded data and never from invented numbers.

- **The agent's day (Dial.tsx).** A 24-hour ring in India time sits in the top right of the dark hero from 1180px wide. The lit arc is the US market session, the short strokes are the checks the agent made that day (longer where it read more stories, brighter where it traded), and the hand is the current moment. While the time machine is rewound the hand moves to that moment. On live pages it uses the broker's own next open and next close, which the tick now stores in `kv.market_state`, so holidays are right. On rewound or demo pages it falls back to the regular weekday session, 9:30 to 16:00 New York time. Narrower screens show a one-line market status in the hero tags instead.
- **Where every story ended up (Flow.tsx).** A flow diagram from every story the agent read to its outcome: not about one company, passed for a plain-language reason (too old, rumour, blocked by a rule email, judged not worth it, failed a safety check), or bought and then won, lost, or still held. Band heights are proportional to counts. It follows the time machine.
- **Where the money sits (Money.tsx).** A treemap of the account: one block per holding plus cash, sized by value. Blocks glide when the time machine moves. Inside each stock block a small bar fills toward the 10% hard cap, with a red mark at the agent's own limit.
- **Jump to anything (Palette.tsx).** Ctrl or Cmd + K, or the slash key, or the "Jump to" button opens a search box for views, sections, days of the week (which rewind the page) and every trade (which switches to Karthik's view, opens the trade, and scrolls to it).

Rules that still hold: nothing loops while idle, there is no reduced-motion handling (explicit product decision), no email address appears on the page, and every number comes from the database.

## Third round: the command centre

The first screen of Karthik's view was one very large number and a paragraph, which read like a letter instead of a dashboard. It is now a command centre (Command.tsx). The cursor-reactive background was removed because it was distracting.

- **Command centre.** Account value with a one-week line that can be pressed or dragged to rewind the whole page. Beside it: a "Last action" card (stock, shares, price, size as a share of the account, the reason, the news link, and a button that opens the trade replay), the day dial, and a card for every holding with its hold-time ring, a small price line against its stop and entry, its profit, and its stop price. Below: six tiles (today, since the start, against the S&P 500, cash, invested, and a countdown to the next check). The countdown is arithmetic on the clock, because checks run on the ten-minute mark.
- **Background.** The dark top section now shows the account's own recorded equity curve very faintly, with a hairline at each buy and sell. It does not react to the cursor, it draws itself once on load, and it marks the replayed moment when the time machine is rewound. The ruled-paper lines behind the light sections were removed.
- **Spacing.** One rhythm between sections (64px above and below each rule). Long headlines wrap instead of running off the screen. The agent's log folds the stories it passed on (a single check can read hundreds) behind a "Show the N stories it passed on" button, so the section stays short.
- **Money strip.** The treemap became a single proportional strip. With one holding and mostly cash, the treemap was a large empty box.
- **Feeds.** The BLS feed was removed. It returned HTTP 403 on every check and raised a "Needs attention" banner for visitors.
