'use client';
import { useMemo, useRef } from 'react';
import type { DashboardData } from '../../core/dashboard';
import { Scrub, useWidth } from './scroll';
import { useTime } from './time';
import { usd } from './format';

const SHADES = ['#0d1117', '#17308f', '#4b5260', '#3f5aa8', '#6b7280', '#27408f'];
const HARD_PCT = 10;

/** Lays values out in one row, widths in proportion to the money. Returns left edge and width for each, in the same order. */
export function strip(vals: number[], W: number, gap = 3) {
  const total = vals.reduce((a, b) => a + b, 0) || 1;
  const usable = W - gap * Math.max(0, vals.length - 1);
  let x = 0;
  return vals.map((v) => { const w = (v / total) * usable; const r = { x, w }; x += w + gap; return r; });
}

/** Where the money sits right now: one block per holding, then cash, widths in proportion to the money. Blocks glide when the time machine moves. */
export function Money({ d }: { d: DashboardData }) {
  const box = useRef<HTMLDivElement>(null);
  const W = useWidth(box, 760);
  const t = useTime();
  const a = d.account;
  const items = useMemo(() => {
    const parts = d.holdings.map((h, i) => ({ k: h.symbol, id: h.id, v: h.value ?? h.qty * h.boughtPrice, c: SHADES[i % SHADES.length], stock: true }))
      .sort((x, y) => y.v - x.v);
    if (a && a.cash > 0) parts.push({ k: 'Cash', id: 'cash', v: a.cash, c: 'transparent', stock: false });
    return parts.filter((p) => p.v > 0);
  }, [d.holdings, a]);
  if (!a || items.length === 0) return null;
  const total = items.reduce((s, p) => s + p.v, 0);
  const lay = strip(items.map((p) => p.v), W);
  return (
    <Scrub>
      <div className={`money ${t.playing ? 'fast' : ''}`} ref={box} role="img"
        aria-label={`Where the account sits: ${items.map((p) => `${p.k} ${((p.v / total) * 100).toFixed(1)} percent`).join(', ')}.`}>
        {lay.map((r, i) => {
          const p = items[i];
          const pct = (p.v / total) * 100;
          return (
            <div key={p.id} className={`mblk ${p.stock ? '' : 'cash'}`} style={{ left: r.x, width: Math.max(0, r.w), background: p.c }}
              title={p.stock ? `${p.k}: ${pct.toFixed(1)}% of the account. No stock may take more than ${HARD_PCT}%.` : `Cash: ${pct.toFixed(1)}% of the account`}>
              <div className="mblk-k">{p.k}</div>
              <div className="mblk-v">{pct.toFixed(pct < 10 ? 1 : 0)}%{!p.stock && <span>{usd(p.v)}</span>}</div>
              {p.stock && (
                <div className="mblk-cap">
                  <i style={{ width: `${Math.min(100, (pct / HARD_PCT) * 100)}%` }} />
                  <b style={{ left: `${(d.limits.buyPct / HARD_PCT) * 100}%` }} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="small money-cap">Each block is as wide as the money it holds. The thin bar inside a stock fills toward the {HARD_PCT}% most any one stock may take; the red mark is the agent&apos;s own limit of {d.limits.buyPct}%.</p>
    </Scrub>
  );
}
