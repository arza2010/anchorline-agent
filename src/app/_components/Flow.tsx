'use client';
import { useMemo, useRef } from 'react';
import type { DashboardData } from '../../core/dashboard';
import { Scrub, useWidth } from './scroll';

interface Leaf { key: string; label: string; n: number; color: string; note?: string }
const GREYS = ['#4b5260', '#6f7bb8', '#8c93a3', '#a9aebb', '#c3c7d0'];

/** Every story the agent has read, and where it went: set aside, passed on for a reason, or bought, and how the buys ended. */
export function Flow({ d }: { d: DashboardData }) {
  const box = useRef<HTMLDivElement>(null);
  const W = useWidth(box, 760);
  const small = W < 560;

  const leaves = useMemo<Leaf[]>(() => {
    const st = d.stories;
    const macro = st.filter((s) => s.cat === 'macro' || s.cat === 'other').length;
    const waiting = st.filter((s) => s.cat === 'waiting').length;
    const grp = new Map<string, number>();
    for (const s of st) if (s.cat === 'passed') grp.set(s.grp ?? 'Failed a safety check', (grp.get(s.grp ?? '') ?? 0) + 1);
    const tr = d.trades;
    const won = tr.filter((t) => t.status === 'closed' && (t.pnl ?? 0) > 0).length;
    const lost = tr.filter((t) => t.status === 'closed' && (t.pnl ?? 0) <= 0).length;
    const held = tr.filter((t) => t.status === 'open').length;
    const boughtStories = st.filter((s) => s.cat === 'bought').length;
    const bought = Math.max(boughtStories, tr.length);
    const out: Leaf[] = [];
    if (macro) out.push({ key: 'm', label: 'Not about one company', n: macro, color: '#c3c7d0' });
    [...grp.entries()].sort((a, b) => b[1] - a[1]).forEach(([k, n], i) => out.push({ key: `g${k}`, label: k, n, color: GREYS[i % GREYS.length] }));
    if (waiting) out.push({ key: 'w', label: 'Not judged yet', n: waiting, color: '#dfe2e7' });
    const tot = Math.max(1, won + lost + held);
    const scale = (x: number) => (x / tot) * bought;
    if (won) out.push({ key: 'won', label: 'Bought, made money', n: scale(won), color: '#096b41', note: String(won) });
    if (lost) out.push({ key: 'lost', label: 'Bought, lost money', n: scale(lost), color: '#b42318', note: String(lost) });
    if (held) out.push({ key: 'held', label: 'Bought, still held', n: scale(held), color: '#17308f', note: String(held) });
    return out;
  }, [d.stories, d.trades]);

  const N = leaves.reduce((a, l) => a + l.n, 0);
  if (N === 0) return <div className="empty">No story has been read yet. Once the agent starts reading, this shows where every one of them ends up.</div>;

  const H = small ? 360 : 330, GAP = 7, MIN = 15;
  const LAB = small ? 168 : 250, BAR = 12, TOP = 48;
  const wrap = (t: string, max: number) => { const out: string[] = []; let cur = ''; for (const w of t.split(' ')) { if ((cur + ' ' + w).trim().length > max && cur) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); } if (cur) out.push(cur); return out; };
  const avail = H - GAP * (leaves.length - 1);
  let hs = leaves.map((l) => (l.n / N) * avail);
  // keep every leaf tall enough to read: take the shortfall from the tallest ones
  const short = hs.reduce((a, h) => a + Math.max(0, MIN - h), 0);
  if (short > 0) { const bigSum = hs.filter((h) => h > MIN * 2).reduce((a, h) => a + h, 0) || 1; hs = hs.map((h) => (h < MIN ? MIN : h > MIN * 2 ? h - (short * h) / bigSum : h)); }
  const x0 = BAR, x1 = W - LAB - BAR;
  let ly = 0, ry = 0;
  const geo = leaves.map((l, i) => {
    const h = hs[i];
    const g = { ...l, h, ly, ry };
    ly += h; ry += h + GAP;
    return g;
  });
  const leftH = ly;
  const band = (g: (typeof geo)[number]) => {
    const yl = g.ly, yr = g.ry;
    const mx = (x0 + x1) / 2;
    return `M${x0},${yl} C${mx},${yl} ${mx},${yr} ${x1},${yr} L${x1},${yr + g.h} C${mx},${yr + g.h} ${mx},${yl + g.h} ${x0},${yl + g.h} Z`;
  };
  const shown = (n: number) => (Number.isInteger(n) ? n : Math.round(n));

  return (
    <Scrub>
      <div className="flow" ref={box}>
        <svg width={W} height={Math.max(H, ry) + TOP} viewBox={`0 0 ${W} ${Math.max(H, ry) + TOP}`} role="img"
          aria-label={`${shown(N)} stories read. ${geo.map((g) => `${g.note ?? shown(g.n)} ${g.label.toLowerCase()}`).join('. ')}.`}>
          <text className="flow-n" x={0} y={32}>{shown(N)}</text>
          <text className="flow-l" x={shown(N) > 99 ? 66 : 48} y={32}>stories read</text>
          <g className="flow-wipe" transform={`translate(0 ${TOP})`}>
            {geo.map((g) => (<path key={g.key} className="flow-band" d={band(g)} fill={g.color} />))}
            <rect x={0} y={0} width={BAR} height={leftH} className="flow-bar" />
            {geo.map((g) => (<rect key={g.key} x={x1} y={g.ry} width={BAR} height={g.h} fill={g.color} />))}
          </g>
          {geo.map((g) => {
            const lines = wrap(g.label, small ? 19 : 34);
            const mid = TOP + g.ry + g.h / 2;
            const y0 = mid - ((lines.length - 1) * 16) / 2 + 5;
            return (
              <g key={`t${g.key}`} className="flow-lab">
                <text className="flow-n2" x={x1 + BAR + 10} y={mid + 6}>{g.note ?? shown(g.n)}</text>
                <text className="flow-l2" x={x1 + BAR + 10 + (small ? 24 : 32)} y={y0}>
                  {lines.map((ln, i) => <tspan key={i} x={x1 + BAR + 10 + (small ? 24 : 32)} dy={i === 0 ? 0 : 16}>{ln}</tspan>)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </Scrub>
  );
}
