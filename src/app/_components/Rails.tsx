'use client';
import type { DashboardData } from '../../core/dashboard';
import { Scrub } from './scroll';
import { Shield } from './icons';

function Rail({ name, value, shown, limit, max, cap }: { name: string; value: number; shown: string; limit: number; max: number; cap: string }) {
  return (
    <div className="rail">
      <div className="rail-name">{name}</div>
      <div className="rail-val">{shown}</div>
      <div className="track" role="img" aria-label={`${name}: ${shown}. Limit ${limit} percent.`}>
        <div className={`fill ${value >= limit ? 'hit' : ''}`} style={{ ['--v' as string]: Math.min(100, (value / max) * 100) }} />
        <div className="limit" style={{ ['--l' as string]: (limit / max) * 100 }} />
      </div>
      <div className="rail-cap">{cap}</div>
    </div>
  );
}

/** The hard limits, each shown as a value against the line the agent may not cross. */
export function Rails({ d }: { d: DashboardData }) {
  const a = d.account;
  const L = d.limits;
  const eq = a?.equity ?? 0;
  const biggest = eq ? Math.max(0, ...d.holdings.map((h) => ((h.value ?? 0) / eq) * 100)) : 0;
  const invested = eq ? (d.holdings.reduce((s, h) => s + (h.value ?? 0), 0) / eq) * 100 : 0;
  const dayLoss = a ? Math.max(0, -a.dayChangePct) : 0;
  return (
    <Scrub>
      <div className="rails">
        <Rail name="Biggest single holding" value={biggest} shown={`${biggest.toFixed(1)}%`} limit={L.buyPct} max={Math.max(10, L.buyPct * 1.4)} cap={`The red mark is the limit: no stock may take more than ${L.buyPct}% of the account.`} />
        <Rail name="Money in stocks" value={invested} shown={`${invested.toFixed(0)}%`} limit={L.maxInvestedPct} max={100} cap={`At most ${L.maxInvestedPct}% is invested. The rest stays as cash so it never runs out.`} />
        <Rail name="Loss so far today" value={dayLoss} shown={dayLoss ? `−${dayLoss.toFixed(1)}%` : '0.0%'} limit={L.dayLossHaltPct} max={Math.max(5, L.dayLossHaltPct * 1.7)} cap={`If the day reaches −${L.dayLossHaltPct}%, buying stops until tomorrow.`} />
      </div>
      <p className="note"><Shield width={22} height={22} /><span>Every purchase comes with a safety sell order {L.stopLossPct}% below the price, and every position is sold within {L.holdTradingDays} trading days{L.paused ? '. Buying is paused right now' : ''}.</span></p>
    </Scrub>
  );
}

const SHADES = ['#0d1117', '#17308f', '#4b5260', '#6f7bb8', '#8c93a3', '#b4b9c6'];
/** One bar for the whole account: each holding and the cash. */
export function Alloc({ d }: { d: DashboardData }) {
  const a = d.account;
  if (!a) return null;
  const parts = d.holdings.map((h, i) => ({ k: h.symbol, v: h.value ?? 0, c: SHADES[i % SHADES.length] })).filter((p) => p.v > 0);
  const total = a.equity || 1;
  return (
    <Scrub>
      <div className="alloc" role="img" aria-label={`Cash ${((a.cash / total) * 100).toFixed(0)} percent. ${parts.map((p) => `${p.k} ${((p.v / total) * 100).toFixed(1)} percent`).join('. ')}`}>
        {parts.map((p) => <div key={p.k} style={{ width: `${(p.v / total) * 100}%`, background: p.c, color: '#f2f3ef' }}>{(p.v / total) * 100 > 12 ? p.k : ''}</div>)}
        <div style={{ flex: 1 }}>Cash {((a.cash / total) * 100).toFixed(0)}%</div>
      </div>
    </Scrub>
  );
}
