'use client';
import { useMemo, useRef } from 'react';
import type { DashboardData } from '../../core/dashboard';
import { Scrub, useWidth } from './scroll';
import { useTime } from './time';
import { usd } from './format';

const SHADES = ['#0d1117', '#17308f', '#4b5260', '#3f5aa8', '#6b7280', '#27408f'];
const HARD_PCT = 10;

/** Squarified treemap: areas proportional to values, blocks as close to square as possible. */
export function squarify(vals: number[], X: number, Y: number, W: number, H: number) {
  const total = vals.reduce((a, b) => a + b, 0) || 1;
  const sizes = vals.map((v) => (v / total) * W * H);
  const out: { i: number; x: number; y: number; w: number; h: number }[] = [];
  let x = X, y = Y, w = W, h = H, i = 0;
  while (i < sizes.length) {
    const side = Math.min(w, h);
    const worst = (r: number[]) => { const s = r.reduce((a, b) => a + b, 0); return Math.max((side * side * Math.max(...r)) / (s * s), (s * s) / (side * side * Math.min(...r))); };
    const row = [sizes[i]];
    let j = i + 1;
    while (j < sizes.length && worst([...row, sizes[j]]) <= worst(row)) { row.push(sizes[j]); j++; }
    const s = row.reduce((a, b) => a + b, 0);
    if (w >= h) { const cw = s / h; let yy = y; row.forEach((r, k) => { const rh = r / cw; out.push({ i: i + k, x, y: yy, w: cw, h: rh }); yy += rh; }); x += cw; w -= cw; }
    else { const rh = s / w; let xx = x; row.forEach((r, k) => { const rw = r / rh; out.push({ i: i + k, x: xx, y, w: rw, h: rh }); xx += rw; }); y += rh; h -= rh; }
    i = j;
  }
  return out;
}

/** Where the money sits right now: one block per holding plus cash, sized by value. Blocks glide when the time machine moves. */
export function Money({ d }: { d: DashboardData }) {
  const box = useRef<HTMLDivElement>(null);
  const W = useWidth(box, 760);
  const t = useTime();
  const H = W < 520 ? 250 : 310;
  const a = d.account;
  const items = useMemo(() => {
    const parts = d.holdings.map((h, i) => ({ k: h.symbol, id: h.id, v: h.value ?? h.qty * h.boughtPrice, c: SHADES[i % SHADES.length], stock: true }));
    if (a) parts.push({ k: 'Cash', id: 'cash', v: a.cash, c: 'var(--paper-2)', stock: false });
    return parts.filter((p) => p.v > 0).sort((x, y) => y.v - x.v);
  }, [d.holdings, a]);
  if (!a || items.length === 0) return null;
  const total = items.reduce((s, p) => s + p.v, 0);
  const lay = squarify(items.map((p) => p.v), 0, 0, W, H);
  return (
    <Scrub>
      <div className={`money ${t.playing ? 'fast' : ''}`} ref={box} style={{ height: H }} role="img"
        aria-label={`Where the account sits: ${items.map((p) => `${p.k} ${((p.v / total) * 100).toFixed(1)} percent`).join(', ')}.`}>
        {lay.map((r) => {
          const p = items[r.i];
          const pct = (p.v / total) * 100;
          const roomy = r.w > 92 && r.h > 78;
          return (
            <div key={p.id} className={`mblk ${p.stock ? '' : 'cash'}`} style={{ left: r.x, top: r.y, width: Math.max(0, r.w - 3), height: Math.max(0, r.h - 3), background: p.c, ['--i' as string]: r.i }}>
              <div className={`mblk-k ${r.w < 80 && r.h > r.w ? 'tall' : ''}`}>{p.k}</div>
              {(roomy || !p.stock) && r.h > 56 && <div className="mblk-v">{pct.toFixed(pct < 10 ? 1 : 0)}%<span>{usd(p.v)}</span></div>}
              {p.stock && roomy && (
                <div className="mblk-cap" title={`${pct.toFixed(1)}% of the account. No stock may take more than ${HARD_PCT}%.`}>
                  <i style={{ width: `${Math.min(100, (pct / HARD_PCT) * 100)}%` }} />
                  <b style={{ left: `${(d.limits.buyPct / HARD_PCT) * 100}%` }} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="small money-cap">Each block is sized by how much money it holds. The bar inside a stock fills toward the {HARD_PCT}% most any one stock may take; the red mark is the agent&apos;s own limit of {d.limits.buyPct}%.</p>
    </Scrub>
  );
}
