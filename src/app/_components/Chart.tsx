'use client';
import { useMemo, useRef, useState } from 'react';
import type { DashboardData } from '../../core/dashboard';
import { Delta } from './bits';
import { Scrub, useWidth } from './scroll';
import { useTime } from './time';
import { dayNum, etDay, signedPct, usd, weekdayOf, when } from './format';

type Ev = { t: string; kind: 'buy' | 'sell'; symbol: string };

/** Account against the S&P 500. The line draws as you scroll to it. Drag, tap or use the arrow keys to read any moment. */
export function Chart({ d }: { d: DashboardData }) {
  const points = d.chart;
  const box = useRef<HTMLDivElement>(null);
  const W = useWidth(box);
  const [hover, setHover] = useState<number | null>(null);
  const drag = useRef(false);
  const time = useTime();
  const n = points.length;

  const events = useMemo<Ev[]>(() => {
    const all = [...d.holdings, ...d.trades];
    const seen = new Set<string>();
    const out: Ev[] = [];
    for (const t of all) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      out.push({ t: t.boughtAt, kind: 'buy', symbol: t.symbol });
      if (t.soldAt) out.push({ t: t.soldAt, kind: 'sell', symbol: t.symbol });
    }
    return out.sort((a, b) => a.t.localeCompare(b.t));
  }, [d.holdings, d.trades]);

  const geo = useMemo(() => {
    if (n < 2) return null;
    const small = W < 520;
    const H = Math.round(Math.max(250, Math.min(420, W * 0.36)));
    const L = small ? 40 : 52, R = small ? 14 : 96, T = 14, B = 32;
    const p0 = points[0].portfolio;
    const s0 = points.find((p) => p.spy !== null)?.spy ?? null;
    const pp = points.map((p) => (p.portfolio / p0 - 1) * 100);
    const ss = points.map((p) => (p.spy !== null && s0 ? (p.spy / s0 - 1) * 100 : null));
    const vals = [0, ...pp, ...ss.filter((x): x is number => x !== null)];
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi - lo < 0.5) { hi += 0.25; lo -= 0.25; }
    const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
    const x = (i: number) => L + (i / (n - 1)) * (W - L - R);
    const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const line = (v: (number | null)[]) => v.map((q, i) => (q === null ? '' : `${i === 0 || v[i - 1] === null ? 'M' : 'L'}${x(i).toFixed(1)},${y(q).toFixed(1)}`)).join('');
    const sFill = ss.map((v, i) => v ?? ss.slice(0, i).reverse().find((q) => q !== null) ?? 0);
    const poly = (v: number[]) => v.map((q, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(q).toFixed(1)}`).join('');
    const down = `L${x(n - 1)},${H - B} L${x(0)},${H - B} Z`;
    const up = `L${x(n - 1)},${T} L${x(0)},${T} Z`;
    const ticks = [0, 1, 2, 3].map((k) => lo + ((hi - lo) * k) / 3);
    const days: { i: number; label: string }[] = [];
    let prev = '';
    points.forEach((p, i) => { const dd = etDay(p.t); if (dd !== prev) { days.push({ i, label: `${weekdayOf(dd)} ${dayNum(dd)}` }); prev = dd; } });
    const every = Math.ceil(days.length / (small ? 4 : 10));
    const evPts = events.map((e) => {
      let i = points.findIndex((p) => p.t >= e.t);
      if (i < 0) i = n - 1;
      return { ...e, i };
    });
    return { small, H, L, R, T, B, pp, ss, x, y, pathP: line(pp), pathS: line(ss), above: poly(pp) + up, below: poly(pp) + down, aboveS: poly(sFill) + up, belowS: poly(sFill) + down, ticks, zero: y(0), days, every, evPts };
  }, [points, n, W, events]);

  if (!geo) return <div className="empty">The chart starts once the account has two readings. The first ones arrive within the first hour.</div>;

  const raw = hover ?? time.idx ?? n - 1;
  const idx = Number.isFinite(raw) ? Math.max(0, Math.min(n - 1, Math.round(raw))) : n - 1;
  const pv = geo.pp[idx], sv = geo.ss[idx];
  const gap = sv === null ? null : pv - sv;
  const last = [...events].reverse().find((e) => e.t <= points[idx].t);
  const at = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    const px = clientX - r.left;
    return Math.max(0, Math.min(n - 1, Math.round(((px - geo.L) / (W - geo.L - geo.R)) * (n - 1))));
  };
  // hovering only reads a moment; pressing or dragging rewinds the whole page to it
  const move = (clientX: number) => { const i = at(clientX); if (drag.current) { setHover(null); time.set(i); } else setHover(i); };
  const endY = (v: number, other: number | null) => geo.y(v) + (other !== null && Math.abs(geo.y(v) - geo.y(other)) < 15 ? (v >= other ? -8 : 14) : 4);

  return (
    <Scrub>
      <div className="readout" aria-live="off">
        <div className="ro-time">{when(points[idx].t)}{hover === null && time.idx === null ? ', latest reading' : hover === null ? ', page rewound to this moment' : ''}</div>
        <div><div className="ro-k">Account</div><div className="ro-v">{usd(points[idx].portfolio)}</div></div>
        <div><div className="ro-k">Since the start</div><div className="ro-v"><Delta v={pv} icon={false}>{signedPct(pv)}</Delta></div></div>
        <div><div className="ro-k">S&amp;P 500</div><div className="ro-v">{sv === null ? 'n/a' : <Delta v={sv} icon={false}>{signedPct(sv)}</Delta>}</div></div>
        <div><div className="ro-k">Against the market</div><div className="ro-v">{gap === null ? 'n/a' : <Delta v={gap}>{Math.abs(gap).toFixed(2)} points {gap >= 0 ? 'ahead' : 'behind'}</Delta>}</div></div>
      </div>
      <div className="chart-box" ref={box} onPointerMove={(e) => move(e.clientX)} onPointerDown={(e) => { drag.current = true; (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); move(e.clientX); }} onPointerUp={() => { drag.current = false; }} onPointerCancel={() => { drag.current = false; }} onPointerLeave={() => { if (!drag.current) setHover(null); }}>
        <svg className="chart" width={W} height={geo.H} viewBox={`0 0 ${W} ${geo.H}`} role="img"
          aria-label={`Account ${signedPct(geo.pp[n - 1])} since the start${geo.ss[n - 1] !== null ? `, S and P 500 ${signedPct(geo.ss[n - 1])}` : ''}. Use the arrow keys on the chart to read each moment.`}>
          <defs>
            <clipPath id="clip-above"><path d={geo.aboveS} /></clipPath>
            <clipPath id="clip-below"><path d={geo.belowS} /></clipPath>
          </defs>
          {geo.ticks.map((v, i) => (<g key={i}><line className="grid-l" x1={geo.L} x2={W - geo.R} y1={geo.y(v)} y2={geo.y(v)} /><text x={geo.L - 8} y={geo.y(v) + 4} textAnchor="end">{v.toFixed(1)}%</text></g>))}
          {geo.days.map((dd, k) => (<g key={dd.i}>{k > 0 && <line className="grid-l" x1={geo.x(dd.i)} x2={geo.x(dd.i)} y1={geo.T} y2={geo.H - geo.B} />}{k % geo.every === 0 && <text x={geo.x(dd.i) + 4} y={geo.H - 10}>{dd.label}</text>}</g>))}
          <line className="zero-l" x1={geo.L} x2={W - geo.R} y1={geo.zero} y2={geo.zero} />
          <g clipPath="url(#clip-above)"><path className="area-gain" d={geo.below} /></g>
          <g clipPath="url(#clip-below)"><path className="area-loss" d={geo.above} /></g>
          <path className="ln-s" d={geo.pathS} />
          <path className="ln-p" pathLength={1} d={geo.pathP} />
          {geo.evPts.map((e, k) => (<circle key={k} className={`ev ${e.kind}`} style={{ ['--at' as string]: (e.i / (n - 1)).toFixed(3) }} cx={geo.x(e.i)} cy={geo.y(geo.pp[e.i])} r={4.5} />))}
          {!geo.small && (<>
            <text className="endlab" x={W - geo.R + 10} y={endY(geo.pp[n - 1], geo.ss[n - 1])}>Account</text>
            {geo.ss[n - 1] !== null && <text className="endlab" style={{ fill: 'var(--ink-2)' }} x={W - geo.R + 10} y={endY(geo.ss[n - 1]!, geo.pp[n - 1])}>S&amp;P 500</text>}
          </>)}
          {(hover !== null || time.idx !== null) && <line className="cursor" x1={geo.x(idx)} x2={geo.x(idx)} y1={geo.T} y2={geo.H - geo.B} />}
          <circle cx={geo.x(idx)} cy={geo.y(pv)} r={6} fill="var(--ink)" stroke="var(--paper)" strokeWidth={2.5} />
          {sv !== null && <circle cx={geo.x(idx)} cy={geo.y(sv)} r={5} fill="var(--paper)" stroke="var(--ink-2)" strokeWidth={2} />}
        </svg>
        <div className="chart-slider" tabIndex={0} role="slider" aria-label="Chart moment" aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={idx}
          aria-valuetext={`${when(points[idx].t)}: account ${signedPct(pv)}${sv !== null ? `, S and P 500 ${signedPct(sv)}` : ''}${last ? `. Latest action ${last.kind === 'buy' ? 'bought' : 'sold'} ${last.symbol}` : ''}`}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 10 : 1;
            if (e.key === 'ArrowRight') { e.preventDefault(); setHover(null); time.set(Math.min(n - 1, idx + step)); }
            else if (e.key === 'ArrowLeft') { e.preventDefault(); setHover(null); time.set(Math.max(0, idx - step)); }
            else if (e.key === 'Home') { e.preventDefault(); setHover(null); time.set(0); }
            else if (e.key === 'End') { e.preventDefault(); setHover(null); time.set(null); }
            else if (e.key === 'Escape') { setHover(null); time.set(null); }
          }}
          />
      </div>
      <div className="legend">
        <span><i />Our account</span>
        <span><i className="s" />S&amp;P 500</span>
        <span><i className="g" />Ahead of the market</span>
        <span><i className="l" />Behind the market</span>
        {events.length > 0 && <span><i className="b" />Bought</span>}
        {events.some((e) => e.kind === 'sell') && <span><i className="h" />Sold</span>}
      </div>
      {last && <p className="small" style={{ marginTop: 10 }}>Latest action by this moment: {last.kind === 'buy' ? 'bought' : 'sold'} {last.symbol}, {when(last.t)}.</p>}
    </Scrub>
  );
}
