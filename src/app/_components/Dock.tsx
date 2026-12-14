'use client';
import { useMemo, useRef } from 'react';
import type { DashboardData } from '../../core/dashboard';
import { indexAt } from '../../core/rewind';
import { Pause, Play, Undo } from './icons';
import { useWidth } from './scroll';
import { useTime } from './time';
import { dayNum, etDay, weekdayOf, when } from './format';

const H = 44;

/** The time machine control. Drag the line to rewind the whole page. Press play to watch the week happen again. */
export function Dock({ d }: { d: DashboardData }) {
  const t = useTime();
  const box = useRef<HTMLDivElement>(null);
  const W = useWidth(box, 600);
  const pts = d.chart;
  const n = pts.length;

  const geo = useMemo(() => {
    if (n < 2) return null;
    const vals = pts.map((p) => p.portfolio);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi - lo < 1) { hi += 1; lo -= 1; }
    const x = (i: number) => 3 + (i / (n - 1)) * (W - 6);
    const y = (v: number) => 6 + (1 - (v - lo) / (hi - lo)) * (H - 20);
    const path = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    const seen = new Set<string>();
    const marks: { i: number; kind: 'buy' | 'sell' }[] = [];
    for (const tr of [...d.holdings, ...d.trades]) {
      if (seen.has(tr.id)) continue;
      seen.add(tr.id);
      marks.push({ i: indexAt(d, tr.boughtAt), kind: 'buy' });
      if (tr.soldAt) marks.push({ i: indexAt(d, tr.soldAt), kind: 'sell' });
    }
    const days: { i: number; label: string }[] = [];
    let prev = '';
    pts.forEach((p, i) => { const dd = etDay(p.t); if (dd !== prev) { days.push({ i, label: `${weekdayOf(dd)} ${dayNum(dd)}` }); prev = dd; } });
    return { x, y, path, marks, days, every: Math.ceil(days.length / Math.max(2, Math.floor(W / 70))) };
  }, [pts, n, W, d]);

  if (!geo) return null;
  const live = t.idx === null;
  const cur = t.idx ?? n - 1;
  const hx = geo.x(cur);
  const fromEvent = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    t.set(Math.max(0, Math.min(n - 1, Math.round(((clientX - r.left - 3) / (r.width - 6)) * (n - 1)))));
  };
  const nowText = live ? 'Now' : when(pts[cur].t);

  return (
    <div className={`dock ${live ? '' : 'on'}`} role="region" aria-label="Replay the week">
      <div className="wrap dock-in">
        <button className="dk-play" onClick={() => (t.playing ? t.pause() : t.play())} aria-label={t.playing ? 'Pause the replay' : 'Replay the week'}>
          {t.playing ? <Pause width={22} height={22} /> : <Play width={22} height={22} />}
          <span className="dk-lab">{t.playing ? 'Pause' : live ? 'Replay the week' : 'Resume'}</span>
        </button>
        <div className="dk-track" ref={box}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); fromEvent(e.clientX); }}
          onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) fromEvent(e.clientX); }}>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
            <defs><clipPath id="dk-past"><rect x="0" y="0" width={hx} height={H} /></clipPath></defs>
            {geo.days.map((dd, k) => (k > 0 && <line key={dd.i} className="dk-day" x1={geo.x(dd.i)} x2={geo.x(dd.i)} y1={0} y2={H - 12} />))}
            {geo.days.map((dd, k) => (k % geo.every === 0 && <text key={`l${dd.i}`} className="dk-txt" x={geo.x(dd.i) + 4} y={H - 1}>{dd.label}</text>))}
            <path className="dk-line" d={geo.path} />
            <path className="dk-line past" d={geo.path} clipPath="url(#dk-past)" />
            {geo.marks.map((m, k) => (<circle key={k} className={`dk-ev ${m.kind}`} cx={geo.x(m.i)} cy={geo.y(pts[m.i].portfolio)} r={3.2} />))}
            <line className="dk-head" x1={hx} x2={hx} y1={0} y2={H - 12} />
            <circle className="dk-knob" cx={hx} cy={geo.y(pts[cur].portfolio)} r={6} />
          </svg>
          <div className="dk-slider" tabIndex={0} role="slider" aria-label="Moment in the week" aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={cur} aria-valuetext={live ? 'Now' : when(pts[cur].t)}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 10 : 1;
              if (e.key === 'ArrowLeft') { e.preventDefault(); t.set(Math.max(0, cur - step)); }
              else if (e.key === 'ArrowRight') { e.preventDefault(); t.set(cur + step); }
              else if (e.key === 'Home') { e.preventDefault(); t.set(0); }
              else if (e.key === 'End' || e.key === 'Escape') { e.preventDefault(); t.set(null); }
              else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); t.playing ? t.pause() : t.play(); }
            }} />
        </div>
        <div className="dk-right">
          <span className="dk-time" aria-live="off">{nowText}</span>
          {!live && <button className="dk-now" onClick={() => t.set(null)}><Undo width={16} height={16} />Back to now</button>}
        </div>
      </div>
    </div>
  );
}
