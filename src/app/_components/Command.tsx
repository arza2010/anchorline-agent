'use client';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DashboardData, TradeView } from '../../core/dashboard';
import { Delta } from './bits';
import { Backdrop } from './Backdrop';
import { ClockLine, Dial } from './Dial';
import { External } from './icons';
import { HoldRing } from './Replay';
import { Figure, Scrub, useWidth } from './scroll';
import { useTime } from './time';
import { etDay, signedPct, signedUsd, usd, when, weekdayOf, dayNum } from './format';

/* ------------------------------------------------------------------
   The command centre: the first screen of Karthik's view. Everything
   on it comes from the recorded data. It follows the time machine, so
   when the page is rewound every number here is the number at that
   moment (except the countdown, which only makes sense live).
------------------------------------------------------------------- */

/** The most recent buy or sell, from the trades on the page. */
function lastAction(d: DashboardData): { t: TradeView; kind: 'bought' | 'sold'; at: string } | null {
  let best: { t: TradeView; kind: 'bought' | 'sold'; at: string } | null = null;
  const seen = new Set<string>();
  for (const t of [...d.holdings, ...d.trades]) {
    if (seen.has(t.id)) continue; seen.add(t.id);
    for (const c of [{ kind: 'bought' as const, at: t.boughtAt }, ...(t.soldAt ? [{ kind: 'sold' as const, at: t.soldAt }] : [])]) {
      if (!best || c.at > best.at) best = { t, kind: c.kind, at: c.at };
    }
  }
  return best;
}

function openTrade(id: string) {
  window.dispatchEvent(new CustomEvent('anchorline-open-trade', { detail: id }));
}

function Last({ d }: { d: DashboardData }) {
  const a = lastAction(d);
  if (!a) {
    return (
      <div className="cc-last empty-last">
        <div className="cc-k">Last action</div>
        <p>No trade yet. The agent is reading the news. It buys only when a story is strong and every safety check passes.</p>
      </div>
    );
  }
  const { t, kind, at } = a;
  const equity = d.account?.equity ?? 0;
  const cost = t.qty * t.boughtPrice;
  const host = (() => { try { return new URL(t.newsUrl).hostname.replace(/^www\./, ''); } catch { return t.source; } })();
  return (
    <div className="cc-last">
      <div className="cc-last-h">
        <span className={`badge ${kind}`}>{kind === 'bought' ? 'Bought' : 'Sold'}</span>
        <span className="cc-sym">{t.symbol}</span>
        <span className="cc-when">{when(at)}</span>
      </div>
      <div className="cc-last-n">
        {kind === 'bought'
          ? <>{t.qty.toLocaleString('en-US')} shares at {usd(t.boughtPrice, 2)}<i>·</i>{usd(cost)}{equity > 0 ? <><i>·</i>{((cost / equity) * 100).toFixed(1)}% of the account</> : null}</>
          : <>Sold at {t.soldPrice !== null ? usd(t.soldPrice, 2) : 'n/a'}{t.returnPct !== null && <><i>·</i><Delta v={t.returnPct} icon={false}>{signedPct(t.returnPct)}</Delta></>}</>}
      </div>
      <p className="cc-why">{t.reason}</p>
      <div className="cc-last-f">
        <a href={t.newsUrl} target="_blank" rel="noreferrer noopener">Read the news story<External width={15} height={15} /></a>
        <span>{host}</span>
        <button type="button" onClick={() => openTrade(t.id)}>Replay this trade</button>
      </div>
    </div>
  );
}

/** One line for the whole week. Click or drag along it to rewind the page. */
function Spark({ full }: { full: DashboardData }) {
  const t = useTime();
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const drag = useRef(false);
  const pts = full.chart;
  const n = pts.length;
  const W = useWidth(box, 640);
  const H = 84;
  const g = useMemo(() => {
    if (n < 2) return null;
    const v = pts.map((p) => p.portfolio);
    let lo = Math.min(...v), hi = Math.max(...v);
    if (hi - lo < lo * 0.0004) { const m = (hi + lo) / 2; lo = m - m * 0.0004; hi = m + m * 0.0004; }
    const pad = (hi - lo) * 0.15; lo -= pad; hi += pad;
    const x = (i: number) => (i / (n - 1)) * W;
    const y = (q: number) => 6 + (1 - (q - lo) / (hi - lo)) * (H - 12);
    const line = v.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(q).toFixed(1)}`).join('');
    const days: { x: number; label: string }[] = [];
    let prev = '';
    pts.forEach((p, i) => { const k = etDay(p.t); if (k !== prev) { days.push({ x: x(i), label: `${weekdayOf(k)} ${dayNum(k)}` }); prev = k; } });
    return { x, y, line, area: `${line}L${W},${H}L0,${H}Z`, days };
  }, [pts, n, W]);
  if (!g) return <div className="cc-spark empty-spark small">The line appears once the account has two readings.</div>;
  const idx = Math.max(0, Math.min(n - 1, Math.round(hover ?? t.idx ?? n - 1)));
  const at = (cx: number) => { const r = box.current!.getBoundingClientRect(); return Math.max(0, Math.min(n - 1, Math.round(((cx - r.left) / r.width) * (n - 1)))); };
  const rewound = t.idx !== null;
  return (
    <div className="cc-spark">
      <div className="spark-box" ref={box} style={{ height: H }}
        onPointerMove={(e) => { const i = at(e.clientX); if (drag.current) { setHover(null); t.set(i); } else setHover(i); }}
        onPointerDown={(e) => { drag.current = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); t.set(at(e.clientX)); }}
        onPointerUp={() => { drag.current = false; }}
        onPointerLeave={() => { if (!drag.current) setHover(null); }}>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <defs><linearGradient id="sp-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#9db1ff" stopOpacity="0.28" /><stop offset="1" stopColor="#9db1ff" stopOpacity="0" /></linearGradient></defs>
          <path d={g.area} fill="url(#sp-fill)" />
          <path className="sp-line" d={g.line} />
          <line className={`sp-cur ${rewound || hover !== null ? 'on' : ''}`} x1={g.x(idx)} x2={g.x(idx)} y1={0} y2={H} />
          <circle className="sp-dot" cx={g.x(idx)} cy={g.y(pts[idx].portfolio)} r={4.5} />
        </svg>
        <div className={`sp-tip ${hover !== null || rewound ? 'on' : ''}`} style={{ left: `${(idx / (n - 1)) * 100}%` }} data-edge={idx > n * 0.7 ? 'r' : idx < n * 0.15 ? 'l' : ''}>
          {usd(pts[idx].portfolio)}<span>{hover !== null || rewound ? when(pts[idx].t) : 'now'}</span>
        </div>
      </div>
      <div className="sp-axis" aria-hidden="true">
        {g.days.map((dd, i) => <span key={i} style={{ left: dd.x }}>{dd.label}</span>)}
      </div>
      <div className="sp-cap small">Press or drag along the line to rewind the whole page.</div>
    </div>
  );
}

function Position({ t, d }: { t: TradeView; d: DashboardData }) {
  const pnlPct = t.value !== null ? (t.value / (t.qty * t.boughtPrice) - 1) * 100 : null;
  const pnl = t.value !== null ? t.value - t.qty * t.boughtPrice : null;
  const stop = t.boughtPrice * (1 - d.limits.stopLossPct / 100);
  const path = t.path;
  const spark = useMemo(() => {
    if (path.length < 2) return null;
    const v = path.map((p) => p[1]);
    let lo = Math.min(...v, stop), hi = Math.max(...v);
    if (hi - lo < hi * 0.001) { hi += hi * 0.0005; lo -= hi * 0.0005; }
    const w = 96, h = 34;
    const x = (i: number) => (i / (v.length - 1)) * w;
    const y = (q: number) => 3 + (1 - (q - lo) / (hi - lo)) * (h - 6);
    return { w, h, line: v.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(q).toFixed(1)}`).join(''), stopY: y(stop), entryY: y(t.boughtPrice) };
  }, [path, stop, t.boughtPrice]);
  return (
    <li>
      <button type="button" className="pos" onClick={() => openTrade(t.id)} aria-label={`Open the ${t.symbol} trade`}>
        <HoldRing t={t} atIso={d.generatedAt} />
        <span className="pos-id"><b>{t.symbol}</b><span>{usd(t.value ?? t.qty * t.boughtPrice)}</span></span>
        {spark ? (
          <svg className="pos-sp" width={spark.w} height={spark.h} viewBox={`0 0 ${spark.w} ${spark.h}`} aria-hidden="true">
            <line className="ps-stop" x1="0" x2={spark.w} y1={spark.stopY} y2={spark.stopY} />
            <line className="ps-entry" x1="0" x2={spark.w} y1={spark.entryY} y2={spark.entryY} />
            <path className="ps-line" d={spark.line} />
          </svg>
        ) : <span className="pos-sp none" aria-hidden="true" />}
        <span className="pos-pl">
          {pnlPct === null ? <span className="small-night">n/a</span> : <Delta v={pnlPct} icon={false}>{signedPct(pnlPct, 2)}</Delta>}
          <span>{pnl === null ? '' : signedUsd(pnl)}</span>
        </span>
        <span className="pos-stop" title={`The broker sells automatically if the price falls to ${usd(stop, 2)}`}>Stop {usd(stop, 2)}</span>
      </button>
    </li>
  );
}

/** Counts down to the next scheduled check. The checks run on the ten-minute mark, so this is arithmetic on the clock, not a guess. */
function NextCheck({ d }: { d: DashboardData }) {
  const t = useTime();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => { if (document.visibilityState === 'visible') setNow(Date.now()); }, 1000);
    return () => window.clearInterval(id);
  }, []);
  if (t.idx !== null || d.mode.demo) return <Tile k="Next check" v="Replaying" sub="not live" />;
  if (now === null) return <Tile k="Next check" v="…" sub="every 10 minutes" />;
  const left = (Math.floor(now / 600000) + 1) * 600000 - now;
  const mm = Math.floor(left / 60000), ss = Math.floor((left % 60000) / 1000);
  const last = d.status.minutesSinceSuccess;
  return <Tile k="Next check in" v={`${mm}:${String(ss).padStart(2, '0')}`} sub={last === null ? 'every 10 minutes' : last < 2 ? 'last check just now' : `last check ${last} min ago`} />;
}

function Tile({ k, v, sub }: { k: string; v: ReactNode; sub?: ReactNode }) {
  return <div className="tile"><div className="tile-k">{k}</div><div className="tile-v">{v}</div>{sub !== undefined && <div className="tile-s">{sub}</div>}</div>;
}

export function CommandHero({ d, full }: { d: DashboardData; full: DashboardData }) {
  const t = useTime();
  const a = d.account!;
  const vs = a.spyTotalChangePct === null ? null : a.totalChangePct - a.spyTotalChangePct;
  const invested = a.equity > 0 ? ((a.equity - a.cash) / a.equity) * 100 : 0;
  const shown = d.holdings.slice(0, 4);
  return (
    <Scrub as="header" mode="leave" varName="--hp" root className="night hero cc-hero" id="overview" attrs={{ 'data-sec': '', 'data-title': 'Overview' }}>
      <Backdrop full={full} />
      <div className="wrap hero-in">
        <div className="tags">
          <ClockLine d={d} />
          {t.idx !== null && <span className="tag rw">Replaying {when(d.generatedAt)}</span>}
          {d.mode.testMode && <span className="tag">Test mode</span>}
          {!d.mode.ordersEnabled && <span className="tag">Orders off</span>}
          {d.mode.ordersEnabled && !d.mode.testMode && !d.mode.demo && <span className="tag live">Live on a paper account</span>}
          {d.mode.demo && <span className="tag">Demo data</span>}
        </div>
        <div className="cc">
          <div className="cc-main">
            <div className="hero-label">Account value</div>
            <div className="hero-num cc-num"><span className="cur" aria-hidden="true">$</span><Figure value={Math.round(a.equity)} ms={t.playing ? 160 : 700} format={(n) => Math.round(n).toLocaleString('en-US')} /></div>
            <Spark full={full} />
            <Last d={d} />
          </div>
          <aside className="cc-side">
            <div className="cc-dial"><Dial d={d} /></div>
            <div className="cc-k">Holding now{d.holdings.length > 0 ? `, ${d.holdings.length}` : ''}</div>
            {shown.length === 0 ? <p className="cc-none">Everything is in cash. Positions appear here with their live profit, the time left before they must be sold, and the stop price.</p> : (
              <ul className="cc-pos">{shown.map((h) => <Position key={h.id} t={h} d={d} />)}</ul>
            )}
            {d.holdings.length > shown.length && <button type="button" className="cc-more" onClick={() => document.getElementById('holdings')?.scrollIntoView({ behavior: 'smooth' })}>and {d.holdings.length - shown.length} more</button>}
          </aside>
        </div>
        <div className="tiles">
          <Tile k="Today" v={<Delta v={a.dayChange} icon={false}>{signedUsd(a.dayChange)}</Delta>} sub={signedPct(a.dayChangePct, 2)} />
          <Tile k="Since the start" v={<Delta v={a.totalChange} icon={false}>{signedUsd(a.totalChange)}</Delta>} sub={signedPct(a.totalChangePct, 2)} />
          <Tile k="Against the S&P 500" v={vs === null ? 'n/a' : <Delta v={vs}>{Math.abs(vs).toFixed(2)} pts</Delta>} sub={vs === null ? undefined : Math.abs(vs) < 0.005 ? 'level with the market' : vs >= 0 ? 'ahead of the market' : 'behind the market'} />
          <Tile k="Cash" v={usd(a.cash)} sub={`${(100 - invested).toFixed(0)}% of the account`} />
          <Tile k="Invested" v={`${invested.toFixed(1)}%`} sub={`limit ${d.limits.maxInvestedPct}%`} />
          <NextCheck d={d} />
        </div>
      </div>
    </Scrub>
  );
}
