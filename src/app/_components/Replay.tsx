'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DashboardData, TradeView } from '../../core/dashboard';
import { exitWords } from '../../core/words';
import { Delta } from './bits';
import { Pause, Play } from './icons';
import { useWidth } from './scroll';
import { day, signedPct, usd, when } from './format';

const ms = (iso: string) => new Date(iso).getTime();
const span = (a: number, b: number) => {
  const m = Math.max(0, Math.round((b - a) / 60000));
  if (m < 90) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = m / 60;
  if (h < 36) return `${Math.round(h)} hours`;
  const dd = Math.floor(h / 24), hh = Math.round(h - dd * 24);
  return `${dd} day${dd === 1 ? '' : 's'}${hh ? ` ${hh} h` : ''}`;
};

/** Hours in New York Decembers: the market closes at 21:00 UTC, which is when a "sell by" day ends. */
const deadlineOf = (sellBy: string) => ms(`${sellBy}T21:00:00Z`);

/**
 * One trade, replayed from the news story to the sale on a real time axis.
 * The price line is the prices the agent recorded while it held the stock; nothing is drawn between readings it did not take.
 */
export function TradeReplay({ t, d }: { t: TradeView; d: DashboardData }) {
  const box = useRef<HTMLDivElement>(null);
  const W = useWidth(box, 700);
  const H = W < 520 ? 240 : 300;
  const open = t.status === 'open';
  const nowMs = ms(d.generatedAt);

  const m = useMemo(() => {
    const tn = Math.min(ms(t.publishedAt), ms(t.boughtAt));
    const tb = ms(t.boughtAt);
    const endMs = t.soldAt ? ms(t.soldAt) : Math.max(tb + 60000, nowMs);
    const rec = t.path.filter(([w]) => ms(w) > tb && ms(w) < endMs && (open ? ms(w) <= nowMs : true));
    const endPrice = t.soldAt && t.soldPrice !== null ? t.soldPrice : rec.length ? rec[rec.length - 1][1] : t.value && t.qty ? t.value / t.qty : t.boughtPrice;
    const series: [number, number][] = [[tb, t.boughtPrice], ...rec.map(([w, p]) => [ms(w), p] as [number, number]), [endMs, endPrice]];
    const dl = deadlineOf(t.sellBy);
    const axisEnd = open ? Math.max(endMs, dl) : endMs;
    const stop = t.boughtPrice * (1 - d.limits.stopLossPct / 100);
    const prices = [...series.map((s) => s[1]), stop, t.boughtPrice];
    let lo = Math.min(...prices), hi = Math.max(...prices);
    const pad = Math.max((hi - lo) * 0.14, hi * 0.002);
    lo -= pad; hi += pad;
    return { tn, tb, endMs, series, dl, axisEnd, stop, lo, hi, recorded: rec.length > 0, endPrice };
  }, [t, d, open, nowMs]);

  const L = W < 520 ? 44 : 56, R = W < 520 ? 12 : 20, T = 30, B = 30;
  const x = (tm: number) => L + ((tm - m.tn) / Math.max(1, m.axisEnd - m.tn)) * (W - L - R);
  const y = (p: number) => T + (1 - (p - m.lo) / (m.hi - m.lo)) * (H - T - B);
  const priceAtMs = (tm: number) => {
    const s = m.series;
    if (tm <= s[0][0]) return s[0][1];
    for (let i = 1; i < s.length; i++) if (tm <= s[i][0]) { const [a, pa] = s[i - 1], [b, pb] = s[i]; return b === a ? pb : pa + ((pb - pa) * (tm - a)) / (b - a); }
    return s[s.length - 1][1];
  };

  // playback: p runs 0..1 from the news story to the end of the trade
  const [p, setP] = useState(0);
  const [playing, setPlaying] = useState(true);
  const raf = useRef(0);
  useEffect(() => {
    if (!playing) return;
    const dur = 7000;
    const from = p >= 1 ? 0 : p;
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, from + (now - t0) / (dur * (1 - from * 0.0)));
      setP(k);
      if (k < 1) raf.current = requestAnimationFrame(step); else setPlaying(false);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
  const tc = m.tn + ease(p) * (m.endMs - m.tn);
  const price = priceAtMs(tc);
  const sinceBuy = tc >= m.tb ? (price / t.boughtPrice - 1) * 100 : null;
  const path = m.series.map(([tm, pr], i) => `${i ? 'L' : 'M'}${x(tm).toFixed(1)},${y(pr).toFixed(1)}`).join('');
  const xc = x(tc);
  const ticks = [0, 1, 2].map((k) => m.lo + ((m.hi - m.lo) * (k + 0.5)) / 3);
  const afterNews = tc >= m.tn, bought = tc >= m.tb, ended = tc >= m.endMs - 1 && !open;

  let caption: string;
  if (!bought) caption = tc - m.tn < 1 ? `${when(t.publishedAt)}: ${t.source} publishes the story. The agent has not seen it yet.` : `The agent is reading and checking the story. ${span(m.tn, tc)} have passed.`;
  else if (ended) caption = `${when(t.soldAt!)}: sold at ${usd(t.soldPrice!, 2)}${t.exitReason ? `, because ${exitWords(t.exitReason)}` : ''}. Held for ${span(m.tb, m.endMs)}.`;
  else caption = tc - m.tb < 90 * 60000 ? `${when(t.boughtAt)}: bought ${t.qty} shares at ${usd(t.boughtPrice, 2)}, ${span(m.tn, m.tb)} after the story. A safety sell order went in at ${usd(m.stop, 2)}.` : `Holding for ${span(m.tb, tc)}. Price now ${usd(price, 2)}.`;

  const dayMarks: number[] = [];
  for (let c = Math.ceil(m.tn / 86400000) * 86400000; c < m.axisEnd; c += 86400000) dayMarks.push(c);

  return (
    <div className="replay" ref={box}>
      <div className="rp-head">
        <button className="rp-btn" onClick={() => { if (p >= 1) setP(0); setPlaying(!playing); }} aria-label={playing ? 'Pause the trade replay' : 'Replay this trade'}>
          {playing ? <Pause width={18} height={18} /> : <Play width={18} height={18} />}<span>{playing ? 'Pause' : p >= 1 ? 'Replay this trade' : 'Play'}</span>
        </button>
        <div className="rp-read">
          <span><span className="rp-k">Price</span> <b>{usd(price, 2)}</b></span>
          <span><span className="rp-k">Since the buy</span> <b>{sinceBuy === null ? 'not bought yet' : <Delta v={sinceBuy} icon={false}>{signedPct(sinceBuy, 2)}</Delta>}</b></span>
        </div>
      </div>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Replay of ${t.symbol}: news at ${when(t.publishedAt)}, bought at ${usd(t.boughtPrice, 2)}${t.soldAt ? `, sold at ${usd(t.soldPrice ?? 0, 2)}` : ', still held'}.`}>
        <defs><clipPath id={`rp-${t.id}`}><rect x={0} y={0} width={Math.max(0, xc)} height={H} /></clipPath></defs>
        {ticks.map((v, i) => (<g key={i}><line className="rp-grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text className="rp-t" x={L - 8} y={y(v) + 4} textAnchor="end">{v.toFixed(2)}</text></g>))}
        {dayMarks.map((c) => (<g key={c}><line className="rp-grid v" x1={x(c)} x2={x(c)} y1={T} y2={H - B} /><text className="rp-t" x={x(c) + 4} y={H - 10}>{day(new Date(c).toISOString())}</text></g>))}
        <line className="rp-stop" x1={L} x2={W - R} y1={y(m.stop)} y2={y(m.stop)} />
        <text className="rp-stop-t" x={W - R} y={y(m.stop) - 6} textAnchor="end">Safety sell order {usd(m.stop, 2)}</text>
        <line className="rp-entry" x1={x(m.tb)} x2={W - R} y1={y(t.boughtPrice)} y2={y(t.boughtPrice)} opacity={bought ? 1 : 0} />
        {open && <g opacity={afterNews ? 1 : 0}><line className="rp-dl" x1={x(m.dl)} x2={x(m.dl)} y1={T - 6} y2={H - B} /><text className="rp-t" x={x(m.dl) - 6} y={T - 10} textAnchor="end">Sell by {day(new Date(m.dl).toISOString())}</text></g>}
        <g opacity={afterNews ? 1 : 0}><line className="rp-news-l" x1={x(m.tn)} x2={x(m.tn)} y1={T - 6} y2={H - B} /><circle className="rp-news" cx={x(m.tn)} cy={T - 6} r={5.5} /><text className="rp-lab" x={x(m.tn) + 10} y={T - 2}>News</text></g>
        {!m.recorded && <line className="rp-gap" x1={x(m.tb)} y1={y(t.boughtPrice)} x2={x(m.endMs)} y2={y(m.endPrice)} />}
        {m.recorded && <path className="rp-line" d={path} clipPath={`url(#rp-${t.id})`} />}
        <g opacity={bought ? 1 : 0}><circle className="rp-buy" cx={x(m.tb)} cy={y(t.boughtPrice)} r={6} /><text className="rp-lab" x={x(m.tb) + (x(m.tb) > W - 90 ? -10 : 10)} y={y(t.boughtPrice) + 18} textAnchor={x(m.tb) > W - 90 ? 'end' : 'start'}>Bought</text></g>
        {!open && <g opacity={ended ? 1 : 0}><circle className="rp-sell" cx={x(m.endMs)} cy={y(m.endPrice)} r={6} /><text className="rp-lab" x={x(m.endMs) - 10} y={y(m.endPrice) - 12} textAnchor="end">Sold</text></g>}
        <circle className="rp-dot" cx={xc} cy={y(price)} r={5.5} />
      </svg>
      <input className="rp-range" type="range" min={0} max={1000} value={Math.round(p * 1000)} aria-label="Move through this trade" aria-valuetext={caption}
        onChange={(e) => { setPlaying(false); setP(Number(e.target.value) / 1000); }} />
      <p className="rp-cap" aria-live="off">{caption}</p>
      {!m.recorded && <p className="small">Prices between the buy and the end were not recorded for this trade, so only the two ends are joined.</p>}
    </div>
  );
}

/** A ring that empties as the 3-trading-day deadline approaches. */
export function HoldRing({ t, atIso }: { t: TradeView; atIso: string }) {
  const a = ms(t.boughtAt), b = deadlineOf(t.sellBy), now = ms(atIso);
  const left = Math.max(0, b - now);
  const k = Math.max(0, Math.min(1, left / Math.max(1, b - a)));
  const hours = left / 3600000;
  const label = left <= 0 ? 'due' : hours < 30 ? `${Math.max(1, Math.round(hours))}h` : `${Math.round(hours / 24)}d`;
  const R = 17, C = 2 * Math.PI * R;
  return (
    <span className={`ring ${k < 0.25 ? 'low' : ''}`} title={left <= 0 ? 'Due to be sold now' : `Time left before this must be sold: ${label}`} role="img" aria-label={left <= 0 ? 'Due to be sold now' : `About ${label.replace('h', ' hours').replace('d', ' days')} left before it must be sold`}>
      <svg width="44" height="44" viewBox="0 0 44 44"><circle className="ring-bg" cx="22" cy="22" r={R} /><circle className="ring-fg" cx="22" cy="22" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - k)} transform="rotate(-90 22 22)" /></svg>
      <b>{label}</b>
    </span>
  );
}
