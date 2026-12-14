'use client';
import { useMemo } from 'react';
import type { DashboardData } from '../../core/dashboard';
import { useTime } from './time';

/* ------------------------------------------------------------------
   The agent's day. A 24-hour ring in India time. The lit arc is the US
   market session, which falls in India's night. The short strokes are
   the checks the agent made that day, longer where it read more, and
   brighter where it traded. The hand is "now" (or the moment being
   replayed).
------------------------------------------------------------------- */
const IST = 330 * 60000;
const DAY = 86400000;
const HOUR = 3600000;

/** UTC milliseconds of a New York clock time on a New York calendar day (handles winter and summer time). */
function etToUtc(y: number, m: number, d: number, h: number, min: number): number {
  for (const off of [5, 4]) {
    const t = Date.UTC(y, m, d, h + off, min);
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date(t));
    const hh = Number(parts.find((p) => p.type === 'hour')!.value) % 24;
    if (hh === h) return t;
  }
  return Date.UTC(y, m, d, h + 5, min);
}
/** Regular US sessions (weekdays, 9:30 to 16:00 New York) around a moment. Holidays are not known here, so live pages use the broker's own next open and close instead. */
export function sessionsAround(ms: number): { open: number; close: number }[] {
  const out: { open: number; close: number }[] = [];
  const base = new Date(ms - 2 * DAY);
  for (let i = 0; i < 9; i++) {
    const dt = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + i));
    const wd = dt.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const [y, m, d] = [dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()];
    out.push({ open: etToUtc(y, m, d, 9, 30), close: etToUtc(y, m, d, 16, 0) });
  }
  return out;
}

const span = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 90) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 24) return r ? `${h} h ${r} min` : `${h} h`;
  return `${Math.round(m / 1440)} days`;
};
const istTime = (ms: number) => new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\bam\b/i, 'am').replace(/\bpm\b/i, 'pm');

export function marketLine(d: DashboardData, live: boolean): { state: 'open' | 'closed'; big: string; small: string } {
  const now = new Date(d.generatedAt).getTime();
  let nextOpen = NaN, nextClose = NaN, open = false;
  if (live && d.status.nextOpen && d.status.nextClose) {
    open = d.status.marketOpen;
    nextOpen = new Date(d.status.nextOpen).getTime(); nextClose = new Date(d.status.nextClose).getTime();
  } else {
    const ss = sessionsAround(now);
    const cur = ss.find((s) => now >= s.open && now < s.close);
    open = !!cur;
    nextClose = cur ? cur.close : NaN;
    nextOpen = (ss.find((s) => s.open > now) ?? { open: NaN }).open;
  }
  if (open && Number.isFinite(nextClose)) return { state: 'open', big: 'Market open', small: `Closes in ${span(nextClose - now)}` };
  if (Number.isFinite(nextOpen)) return { state: 'closed', big: 'Market closed', small: nextOpen - now > 30 * HOUR ? `Opens ${istTime(nextOpen)}` : `Opens in ${span(nextOpen - now)}` };
  return { state: open ? 'open' : 'closed', big: open ? 'Market open' : 'Market closed', small: '' };
}

const CX = 150, CY = 150;
const r2 = (n: number) => Math.round(n * 100) / 100;
const pt = (r: number, a: number): [number, number] => [r2(CX + r * Math.cos(a)), r2(CY + r * Math.sin(a))];
const ang = (ms: number, start: number) => ((ms - start) / DAY) * Math.PI * 2 - Math.PI / 2;
const arc = (r: number, a0: number, a1: number) => { const [x0, y0] = pt(r, a0), [x1, y1] = pt(r, a1); return `M${x0.toFixed(1)},${y0.toFixed(1)} A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1.toFixed(1)},${y1.toFixed(1)}`; };

export function Dial({ d }: { d: DashboardData }) {
  const t = useTime();
  const live = t.idx === null;
  const now = new Date(d.generatedAt).getTime();
  const start = Math.floor((now + IST) / DAY) * DAY - IST;
  const g = useMemo(() => {
    const sess = sessionsAround(now).map((s) => ({ a: Math.max(s.open, start), b: Math.min(s.close, start + DAY), o: s.open, c: s.close })).filter((s) => s.b > s.a);
    const ticks = d.mind.filter((m) => { const x = new Date(m.at).getTime(); return x >= start && x < start + DAY; }).map((m) => {
      const x = new Date(m.at).getTime();
      const acted = m.events.some((e) => e.kind === 'bought' || e.kind === 'sold');
      return { a: ang(x, start), read: m.read, acted, open: m.open };
    });
    const marks = d.mind.flatMap((m) => m.events.filter((e) => (e.kind === 'bought' || e.kind === 'sold') && new Date(e.at).getTime() >= start).map((e) => ({ a: ang(new Date(e.at).getTime(), start), k: e.kind, s: e.symbol })));
    return { sess, ticks, marks };
  }, [d.mind, now, start]);
  const line = marketLine(d, live);
  const hand = ang(now, start);
  const [hx, hy] = pt(112, hand), [hx0, hy0] = pt(30, hand);

  return (
    <div className="dial" role="img" aria-label={`${line.big}. ${line.small}. The ring shows today in India time, with the US market session lit.`}>
      <svg viewBox="0 0 300 300" width="100%" aria-hidden="true">
        {Array.from({ length: 24 }).map((_, h) => { const a = ang(start + h * HOUR, start); const [x0, y0] = pt(h % 6 === 0 ? 114 : 118, a), [x1, y1] = pt(124, a); return <line key={h} className={`dl-hr ${h % 6 === 0 ? 'big' : ''}`} x1={x0} y1={y0} x2={x1} y2={y1} />; })}
        {[[0, '12 am'], [6, '6 am'], [12, '12 pm'], [18, '6 pm']].map(([h, l]) => { const [x, y] = pt(138, ang(start + (h as number) * HOUR, start)); return <text key={l} className="dl-t" x={x} y={y + 4} textAnchor="middle">{l}</text>; })}
        <circle className="dl-base" cx={CX} cy={CY} r={112} />
        {g.sess.map((s, i) => (<path key={i} className={`dl-sess ${line.state === 'open' && now >= s.o && now < s.c ? 'lit' : ''}`} d={arc(112, ang(s.a, start), ang(s.b, start))} />))}
        {g.ticks.map((k, i) => { const len = k.acted ? 20 : 4 + Math.min(10, k.read * 2); const [x0, y0] = pt(96, k.a), [x1, y1] = pt(96 - len, k.a); return <line key={i} className={`dl-tk ${k.acted ? 'act' : ''} ${k.open ? '' : 'shut'}`} x1={x0} y1={y0} x2={x1} y2={y1} />; })}
        {g.marks.map((m, i) => { const [x, y] = pt(124 + 0, m.a); return <circle key={i} className={`dl-ev ${m.k}`} cx={x} cy={y} r={4.5} />; })}
        <line className="dl-hand" x1={hx0} y1={hy0} x2={hx} y2={hy} />
        <circle className="dl-pin" cx={hx} cy={hy} r={5} />
      </svg>
      <div className="dial-mid"><div className="dial-big">{line.big}</div><div className="dial-small">{line.small}</div></div>
    </div>
  );
}

/** A one-line version for narrow screens. */
export function ClockLine({ d }: { d: DashboardData }) {
  const t = useTime();
  const l = marketLine(d, t.idx === null);
  return <span className="clock-line"><i className={l.state === 'open' ? 'on' : ''} />{l.big}{l.small ? `, ${l.small.charAt(0).toLowerCase()}${l.small.slice(1)}` : ''}</span>;
}
