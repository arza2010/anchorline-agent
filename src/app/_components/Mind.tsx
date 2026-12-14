'use client';
import { useMemo, useRef, useState } from 'react';
import type { DashboardData, MindEvent, MindTick } from '../../core/dashboard';
import { indexAt } from '../../core/rewind';
import { External } from './icons';
import { Scrub, useWidth } from './scroll';
import { useTime } from './time';
import { when } from './format';

const KIND: Record<MindEvent['kind'], string> = { bought: 'Bought', passed: 'Passed', sold: 'Sold', rule: 'New rule', blocked: 'Could not buy' };
const rank = (m: MindTick) => (m.events.some((e) => e.kind === 'bought' || e.kind === 'sold') ? 3 : m.events.some((e) => e.kind === 'rule') ? 2 : m.events.length ? 1 : 0);

function Event({ e }: { e: MindEvent }) {
  return (
    <li className={`mev k-${e.kind}`}>
      <span className="mev-k">{KIND[e.kind]}{e.symbol ? ` ${e.symbol}` : ''}</span>
      <div className="mev-b">
        {e.url ? <a className="mev-h" href={e.url} target="_blank" rel="noreferrer noopener">{e.headline}<External width={15} height={15} /></a> : <span className="mev-h">{e.headline}</span>}
        <div className="mev-d">{e.detail}{e.confidence !== undefined ? ` Confidence ${(e.confidence * 100).toFixed(0)}%.` : ''}</div>
        {e.source && <div className="small">{e.source}</div>}
      </div>
    </li>
  );
}

/** The stories passed on in one check can number in the hundreds, so they fold away until asked for. */
function PassedFold({ events }: { events: MindEvent[] }) {
  const [open, setOpen] = useState(false);
  const [cap, setCap] = useState(12);
  return (
    <div className="mfold">
      <button type="button" className="mfold-b" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide' : 'Show'} the {events.length} {events.length === 1 ? 'story' : 'stories'} it passed on
      </button>
      {open && (
        <>
          <ul className="mev-list">{events.slice(0, cap).map((e, k) => <Event key={k} e={e} />)}</ul>
          {events.length > cap && <button type="button" className="mfold-b" onClick={() => setCap(cap + 40)}>Show {Math.min(40, events.length - cap)} more</button>}
        </>
      )}
    </div>
  );
}

/** What the agent saw and did on every check: the audit trail of its thinking, newest first. */
export function Mind({ d, full }: { d: DashboardData; full: DashboardData }) {
  const [all, setAll] = useState(false);
  const t = useTime();
  const ticks = d.mind;
  const rows = useMemo(() => {
    // newest first; runs of checks with nothing to report fold into one line
    const out: ({ kind: 'tick'; m: MindTick } | { kind: 'quiet'; n: number; from: string; to: string })[] = [];
    for (const m of [...ticks].reverse()) {
      if (m.events.length) { out.push({ kind: 'tick', m }); continue; }
      const last = out[out.length - 1];
      if (last && last.kind === 'quiet') { last.n++; last.from = m.at; } else out.push({ kind: 'quiet', n: 1, from: m.at, to: m.at });
    }
    return out;
  }, [ticks]);
  const stats = useMemo(() => {
    const ev = ticks.flatMap((m) => m.events);
    return { checks: ticks.length, read: ticks.reduce((a, m) => a + m.read, 0), bought: ev.filter((e) => e.kind === 'bought').length, passed: ev.filter((e) => e.kind === 'passed').length, sold: ev.filter((e) => e.kind === 'sold').length };
  }, [ticks]);
  const shown = all ? rows : rows.slice(0, 10);

  if (!full.mind.length) return <div className="empty">The agent has not made a check yet. Every 10 minutes it will read the news, decide, and write down what it did here.</div>;
  return (
    <Scrub>
      <p className="mind-sum serif">
        {t.idx !== null ? 'Up to this moment, ' : 'So far, '}the agent has made <b>{stats.checks}</b> checks and read <b>{stats.read}</b> new stories. It bought on <b>{stats.bought}</b>, passed on <b>{stats.passed}</b>{stats.sold ? ` and sold ${stats.sold}` : ''}.
      </p>
      <PulseWithTime full={full.mind} nowIso={d.generatedAt} chartFull={full} />
      <div className="small pulse-cap">One bar for each stretch of checks across the pilot. A taller bar means more stories read. Dark bars are where it bought or sold. Click one to rewind the page to it.</div>
      <ul className="mind-feed">
        {shown.map((r, i) => r.kind === 'quiet' ? (
          <li key={`q${i}`} className="mq">{r.n} {r.n === 1 ? 'check' : 'checks'}, {when(r.from)}{r.n > 1 ? ` to ${when(r.to)}` : ''}: nothing worth acting on.</li>
        ) : (
          <li key={r.m.at} className="mtick">
            <div className="mtick-h"><span className="mtick-t">{when(r.m.at)}</span><span className="small">{r.m.read > 0 ? `${r.m.read} new ${r.m.read === 1 ? 'story' : 'stories'} read` : 'No new stories this time'}{r.m.ok ? '' : ', with errors'}</span></div>
            {r.m.events.some((e) => e.kind !== 'passed') && <ul className="mev-list">{r.m.events.filter((e) => e.kind !== 'passed').map((e, k) => <Event key={k} e={e} />)}</ul>}
            {r.m.events.some((e) => e.kind === 'passed') && <PassedFold events={r.m.events.filter((e) => e.kind === 'passed')} />}
          </li>
        ))}
      </ul>
      {rows.length > 10 && <button className="more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length} entries`}</button>}
    </Scrub>
  );
}

/** A strip with one bar per stretch of 10-minute checks across the whole pilot. Tall bars read more stories. Dark bars acted. Click one to rewind the page to it. */
function PulseWithTime({ full, nowIso, chartFull }: { full: MindTick[]; nowIso: string; chartFull: DashboardData }) {
  const box = useRef<HTMLDivElement>(null);
  const W = useWidth(box, 700);
  const t = useTime();
  const bars = useMemo(() => {
    const per = Math.max(1, Math.ceil(full.length / Math.max(20, Math.floor(W / 4))));
    const out: { at: string; read: number; rank: number; n: number; open: boolean }[] = [];
    for (let i = 0; i < full.length; i += per) {
      const g = full.slice(i, i + per);
      out.push({ at: g[0].at, read: g.reduce((a, m) => a + m.read, 0), rank: Math.max(...g.map(rank)), n: g.length, open: g.some((m) => m.open) });
    }
    return out;
  }, [full, W]);
  const maxRead = Math.max(1, ...bars.map((b) => b.read));
  return (
    <div className="pulse" ref={box} role="group" aria-label="Every check the agent made, as bars. Click one to rewind the page to that check.">
      {bars.map((b, i) => (
        <button key={i} className={`pbar r${b.rank} ${b.open ? 'open' : ''} ${b.at <= nowIso ? '' : 'future'}`} style={{ ['--h' as string]: Math.max(0.08, b.read / maxRead), ['--i' as string]: i }}
          title={`${when(b.at)}: ${b.n === 1 ? 'one check' : `${b.n} checks`}, ${b.read} new ${b.read === 1 ? 'story' : 'stories'}`} aria-label={`Rewind to ${when(b.at)}`} onClick={() => t.set(indexAt(chartFull, b.at))} />
      ))}
    </div>
  );
}
