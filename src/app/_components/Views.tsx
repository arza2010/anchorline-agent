'use client';
import type { ReactNode } from 'react';
import type { Bucket, DashboardData } from '../../core/dashboard';
import { Delta } from './bits';
import { Chart } from './Chart';
import { Rails } from './Rails';
import { Money } from './Money';
import { Ledger } from './Ledger';
import { Costs, Emails, Health, Rules, Skipped, Sources } from './Panels';
import { Figure, Rise, Scrub, Words } from './scroll';
import { Shield } from './icons';
import { Week } from './Week';
import { Mind } from './Mind';
import { Flow } from './Flow';
import { RuleDiff } from './RuleDiff';
import { EmailAgent } from './EmailAgent';
import { Backdrop } from './Backdrop';
import { CommandHero } from './Command';
import { ClockLine, Dial } from './Dial';
import { useRewound, useTime } from './time';
import { day, signedPct, signedUsd, usd, when } from './format';

/* ---------- shared pieces ---------- */
const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function Section({ title, nav, lead, children }: { title: string; nav?: string; lead?: string; children: ReactNode }) {
  const id = slug(nav ?? title);
  return (
    <Scrub as="section" className="sec" id={id} attrs={{ 'data-sec': '', 'data-title': nav ?? title }}>
      <div className="wrap">
        <h2>{title}</h2>
        {lead && <p className="sec-lead">{lead}</p>}
        <div className="sec-body">{children}</div>
      </div>
    </Scrub>
  );
}

type Fig = { label: string; node: ReactNode; sub?: string };
function Hero({ d, full, label, value, deck, deckBig, figs }: { d: DashboardData; full: DashboardData; label: string; value?: number; deck: string; deckBig?: boolean; figs?: Fig[] }) {
  const t = useTime();
  return (
    <Scrub as="header" mode="leave" varName="--hp" root className="night hero" id="overview" attrs={{ 'data-sec': '', 'data-title': 'Overview' }}>
      <Backdrop full={full} />
      <div className="wrap hero-in">
        <div className="tags">
          <ClockLine d={d} />
          {t.idx !== null && <span className="tag rw">Replaying {when(d.generatedAt)}</span>}
          {d.mode.testMode && <span className="tag">Test mode</span>}
          {!d.mode.ordersEnabled && <span className="tag">Orders off</span>}
          {d.mode.demo && <span className="tag">Demo data</span>}
        </div>
        {value !== undefined && <div className="dial-pos"><Dial d={d} /></div>}
        <div className="hero-label">{label}</div>
        {value !== undefined && <div className="hero-num"><span className="cur" aria-hidden="true">$</span><Figure value={Math.round(value)} ms={t.playing ? 160 : 700} format={(n) => Math.round(n).toLocaleString('en-US')} /></div>}
        {deckBig ? <p className="deck big"><Words text={deck} /></p> : <p className="deck">{deck}</p>}
        {figs && (
          <div className="figs">
            {figs.map((f) => (<div key={f.label} className="fig"><div className="fig-label">{f.label}</div><div className="fig-val">{f.node}</div>{f.sub && <div className="fig-sub">{f.sub}</div>}</div>))}
          </div>
        )}
      </div>
    </Scrub>
  );
}

function Scorecard({ d }: { d: DashboardData }) {
  const rows: [string, Bucket][] = [['Pilot window, 14 to 18 December', d.results.pilot], ['After the pilot window', d.results.extended]];
  const done = d.results.pilot.n;
  return (
    <div className="score">
      {rows.map(([name, b]) => (
        <Scrub key={name} className="score-row">
          <div className="score-head"><span>{name}</span><span>{b.n} {b.n === 1 ? 'trade' : 'trades'} finished</span></div>
          <div className="split" role="img" aria-label={`${b.wins} wins and ${b.n - b.wins} losses`}>
            {b.n === 0 ? <div className="w-n" style={{ flex: 1 }}>None yet</div> : (<>
              {b.wins > 0 && <div className="w-g" style={{ flex: b.wins }}>{b.wins} won</div>}
              {b.n - b.wins > 0 && <div className="w-l" style={{ flex: b.n - b.wins }}>{b.n - b.wins} lost</div>}
            </>)}
          </div>
          <div className="small">{b.n === 0 ? 'No finished trades in this period.' : <>Together they {b.pnl >= 0 ? 'made' : 'lost'} <b className={b.pnl >= 0 ? 'gain' : 'loss'}>{usd(Math.abs(b.pnl))}</b>{b.returnPct !== null ? ` (${signedPct(b.returnPct, 2)} of the account)` : ''}.</>}</div>
        </Scrub>
      ))}
      <Scrub>
        <div className="score-head"><span>Target: at least 20 finished trades by the end of the pilot</span><span>{done} of 20</span></div>
        <div className="goal" role="img" aria-label={`${done} of 20 finished trades`}><i style={{ ['--v' as string]: Math.min(100, (done / 20) * 100) }} /></div>
      </Scrub>
    </div>
  );
}

function Waiting({ d }: { d: DashboardData }) {
  return <Hero d={d} full={d} label="Waiting for the first reading" deck={d.sentence} />;
}

const heroFigs = (d: DashboardData): Fig[] => {
  const a = d.account!;
  const vs = a.spyTotalChangePct === null ? null : a.totalChangePct - a.spyTotalChangePct;
  return [
    { label: 'Today', node: <Delta v={a.dayChange} icon={false}>{signedUsd(a.dayChange)}</Delta>, sub: signedPct(a.dayChangePct, 2) },
    { label: 'Since the start', node: <Delta v={a.totalChange} icon={false}>{signedUsd(a.totalChange)}</Delta>, sub: signedPct(a.totalChangePct) },
    { label: 'Against the S&P 500', node: vs === null ? 'n/a' : <Delta v={vs}>{Math.abs(vs).toFixed(2)} points</Delta>, sub: vs === null ? undefined : Math.abs(vs) < 0.005 ? 'level with the market' : vs >= 0 ? 'ahead of the market' : 'behind the market' },
  ];
};

/* ---------- Karthik ---------- */
export function Karthik({ d: live }: { d: DashboardData }) {
  const { r: d, rewinding } = useRewound(live);
  const closed = d.trades.filter((t) => t.status === 'closed');
  return (
    <>
      {d.account ? <CommandHero d={d} full={live} /> : <Waiting d={d} />}
      <main>
        <Section title="Account against the S&P 500" nav="Account vs market" lead="Green shading means we were ahead of the market, red means behind. Press and drag across the chart, or use the bar at the bottom, to rewind the whole page to any moment."><Chart d={live} /></Section>
        <Section title="What we hold now" nav="Holdings" lead={d.holdings.length ? `${d.holdings.length} open ${d.holdings.length === 1 ? 'position' : 'positions'}${rewinding ? ' at this moment' : ''}. Each ring shows the time left before it must be sold. Open one to replay the trade.` : 'Everything is in cash.'}>
          {d.holdings.length > 0 && <Money d={d} />}
          <Ledger rows={d.holdings} d={d} empty="Nothing is held. The agent buys only when a story is strong and every safety check passes." />
        </Section>
        <Section title="Finished trades" lead={closed.length ? `${closed.length} ${closed.length === 1 ? 'trade' : 'trades'} so far, newest first. Each links to its news story, and each can be replayed.` : undefined}>
          <Ledger rows={closed} d={d} empty="No trade has finished yet. Each one will appear here with its news story, reason and result." />
        </Section>
        <Section title="What the agent is thinking" nav="Agent's mind" lead="Every ten minutes the agent reads the news and decides. This is its log: what it read, what it bought, and what it passed on and why."><div className="sub">Where every story ended up</div><Flow d={d} /><div className="sub gap">The log</div><Mind d={d} full={live} /></Section>
        <Section title="Rules by email" nav="Rules by email" lead="Karthik changes the rules by email. Here is each email, and exactly what the system changed because of it."><EmailAgent /><RuleDiff d={d} /></Section>
        <Section title="Safety limits" lead="The agent cannot cross these lines. They are enforced in code, not left to the AI."><Rails d={d} /></Section>
        <Section title="The pilot week" lead="Each trading day of the pilot, and how long every position was held."><Week d={d} /></Section>
        <Section title="Scorecard"><Scorecard d={d} /></Section>
        <Section title="Running the system" lead="Whether every part is working, and what the AI costs each day.">
          <div className="cols two"><div><div className="sub">System health</div><Health d={d} /></div><div><div className="sub">What it costs to run</div><Costs d={d} /></div></div>
        </Section>
        <Section title="Behind the decisions" lead="Which news sources have earned trust, and every email the system has handled.">
          <div className="cols two"><div><div className="sub">Which news we trust</div><Sources d={d} /></div><div><div className="sub">Emails handled</div><Emails d={d} /></div></div>
        </Section>
      </main>
    </>
  );
}

/* ---------- Family ---------- */
export function Family({ d: live }: { d: DashboardData }) {
  const { r: d } = useRewound(live);
  const f = d.family;
  const a = d.account;
  if (!a) return <Waiting d={d} />;
  const recent = d.trades.slice(0, 3);
  return (
    <>
      <Hero d={d} full={live} label="Your family's share" value={f.value}
        deck={f.gain >= 0 ? 'Your share of the practice account has grown since the start.' : 'Your share of the practice account is a little lower than at the start.'}
        figs={[
          { label: 'Since the start', node: <Delta v={f.gain} icon={false}>{signedUsd(f.gain)}</Delta>, sub: signedPct(f.gainPct) },
          { label: 'The whole account', node: usd(a.equity), sub: `${f.shares} families share it equally` },
          { label: 'Against the S&P 500', node: a.spyTotalChangePct === null ? 'n/a' : <Delta v={a.totalChangePct - a.spyTotalChangePct}>{Math.abs(a.totalChangePct - a.spyTotalChangePct).toFixed(2)} points</Delta>, sub: a.spyTotalChangePct === null ? undefined : a.totalChangePct >= a.spyTotalChangePct ? 'ahead of the market' : 'behind the market' },
        ]} />
      <main>
        <Section title="How your share is worked out" nav="Your share">
          <Scrub>
            <div className="dots" role="img" aria-label={`The account is split into ${f.shares} equal shares. One of them is yours, worth ${usd(f.value)}.`}>
              {Array.from({ length: f.shares }).map((_, k) => <i key={k} className={k === 0 ? 'you' : ''} style={{ ['--i' as string]: k }} />)}
            </div>
            <p className="dots-cap">{f.assumption}</p>
          </Scrub>
        </Section>
        <Section title="Account against the S&P 500" nav="Account vs market" lead="The S&P 500 is the main index of large US companies. It is the yardstick for whether the agent is doing better than the market. Drag across the chart to see your share at any moment."><Chart d={live} /></Section>
        <Section title="Latest from the portfolio" nav="Latest">
          {recent.length === 0 ? <div className="empty">No trades yet. The system buys only when a news story is strong and every safety check passes.</div> : (
            <ul className="list">{recent.map((t) => (
              <Rise as="li" key={t.id}>
                <div className="t">{t.status === 'closed' ? 'Sold' : 'Bought'} {t.symbol}, {day(t.status === 'closed' && t.soldAt ? t.soldAt : t.boughtAt)}</div>
                <div className="d">{t.reason}</div>
                {t.status === 'closed' && t.returnPct !== null && <div className="small"><Delta v={t.returnPct} icon={false}>{signedPct(t.returnPct)} on this trade</Delta></div>}
              </Rise>
            ))}</ul>
          )}
        </Section>
        <div className="wrap" style={{ marginTop: 72 }}><p className="callout"><Shield width={26} height={26} />This is a practice account. No real money is used, and nothing here is investment advice.</p></div>
      </main>
    </>
  );
}

/* ---------- Mr Anand ---------- */
export function Anand({ d: live }: { d: DashboardData }) {
  const { r: d } = useRewound(live);
  const x = d.anand;
  if (!d.account) return <Waiting d={d} />;
  return (
    <>
      <Hero d={d} full={live} label="The practice portfolio is worth" value={x.value} deck={x.sentence} deckBig
        figs={[
          { label: 'Gain or loss since the start', node: <Delta v={x.gain} icon={false}>{signedUsd(x.gain)}</Delta>, sub: signedPct(x.gainPct) },
          { label: 'The S&P 500 over the same time', node: x.spyPct === null ? 'n/a' : <Delta v={x.spyPct} icon={false}>{signedPct(x.spyPct)}</Delta>, sub: 'the yardstick for the US market' },
          { label: 'Trades finished', node: String(d.results.all.n), sub: `${d.results.all.wins} made money, ${d.results.all.n - d.results.all.wins} lost` },
        ]} />
      <main>
        <Section title="Account against the S&P 500" nav="Account vs market"><Chart d={live} /></Section>
        <Section title="How the trades went" nav="Trades"><Scorecard d={d} /></Section>
        <div className="wrap" style={{ marginTop: 72 }}><p className="callout"><Shield width={26} height={26} />This is a practice account. No real money is used, and nothing here is investment advice.</p></div>
      </main>
    </>
  );
}
