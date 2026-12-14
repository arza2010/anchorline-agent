'use client';
import { useMemo } from 'react';
import type { DashboardData } from '../../core/dashboard';
import { useTime } from './time';

/* ------------------------------------------------------------------
   The dark top section's background is the account's own week: the
   real equity curve, drawn faintly and full width, with a hairline at
   every buy and sell. It does not react to the cursor. It draws itself
   once when the page loads. While the time machine is rewound, a
   brighter hairline marks the moment being replayed.
------------------------------------------------------------------- */
const VW = 1000, VH = 400;

export function Backdrop({ full }: { full: DashboardData }) {
  const t = useTime();
  const g = useMemo(() => {
    const pts = full.chart;
    const n = pts.length;
    if (n < 2) return null;
    const vals = pts.map((p) => p.portfolio);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi - lo < lo * 0.0005) { const m = (hi + lo) / 2; lo = m - m * 0.0005; hi = m + m * 0.0005; }
    const x = (i: number) => (i / (n - 1)) * VW;
    const y = (v: number) => VH * 0.5 + (1 - (v - lo) / (hi - lo)) * VH * 0.42;
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.portfolio).toFixed(1)}`).join('');
    const area = `${line}L${VW},${VH}L0,${VH}Z`;
    const mark = (iso: string) => { const i = pts.findIndex((p) => p.t >= iso); return x(i < 0 ? n - 1 : i); };
    const evs: { x: number; k: 'buy' | 'sell' }[] = [];
    const seen = new Set<string>();
    for (const tr of [...full.holdings, ...full.trades]) {
      if (seen.has(tr.id)) continue; seen.add(tr.id);
      evs.push({ x: mark(tr.boughtAt), k: 'buy' });
      if (tr.soldAt) evs.push({ x: mark(tr.soldAt), k: 'sell' });
    }
    return { n, line, area, evs, x };
  }, [full.chart, full.holdings, full.trades]);
  if (!g) return <div className="backdrop" aria-hidden="true"><i className="bd-grid" /></div>;
  const cx = t.idx === null ? null : g.x(Math.max(0, Math.min(g.n - 1, t.idx)));
  return (
    <div className="backdrop" aria-hidden="true">
      <i className="bd-grid" />
      <svg viewBox={`0 0 ${VW} ${VH}`} preserveAspectRatio="none">
        <defs><linearGradient id="bd-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#9db1ff" stopOpacity="0.07" /><stop offset="1" stopColor="#9db1ff" stopOpacity="0" /></linearGradient></defs>
        <path className="bd-area" d={g.area} fill="url(#bd-fill)" />
        {g.evs.map((e, i) => <line key={i} className={`bd-ev ${e.k}`} x1={e.x} x2={e.x} y1={0} y2={VH} vectorEffect="non-scaling-stroke" />)}
        <path className="bd-line" d={g.line} pathLength={1} vectorEffect="non-scaling-stroke" />
        {cx !== null && <line className="bd-cur" x1={cx} x2={cx} y1={0} y2={VH} vectorEffect="non-scaling-stroke" />}
      </svg>
    </div>
  );
}
