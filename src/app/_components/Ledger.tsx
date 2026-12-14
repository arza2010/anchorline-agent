'use client';
import { useEffect, useState } from 'react';
import type { DashboardData, TradeView } from '../../core/dashboard';
import { Delta } from './bits';
import { Chevron, External, Shield } from './icons';
import { Rise } from './scroll';
import { exitWords } from '../../core/words';
import { HoldRing, TradeReplay } from './Replay';
import { day, signedPct, signedUsd, usd, when } from './format';

function Vs({ ret, spy }: { ret: number; spy: number | null }) {
  const w = (v: number) => `${Math.min(50, Math.abs(v) * 10)}%`;
  return (
    <div className="vs">
      <div className="vs-row"><span>This trade</span><div className="vs-track"><i className={`vs-fill ${ret >= 0 ? 'pos' : 'neg'}`} style={{ width: w(ret) }} /></div><span>{signedPct(ret)}</span></div>
      {spy !== null && <div className="vs-row"><span>S&amp;P 500</span><div className="vs-track"><i className="vs-fill mkt" style={spy >= 0 ? { left: '50%', width: w(spy) } : { right: '50%', width: w(spy) }} /></div><span>{signedPct(spy)}</span></div>}
    </div>
  );
}

function Evidence({ t, d }: { t: TradeView; d: DashboardData }) {
  const stop = t.boughtPrice * (1 - d.limits.stopLossPct / 100);
  const closed = t.status === 'closed' && t.soldAt && t.soldPrice !== null;
  return (
    <>
    <TradeReplay t={t} d={d} />
    <div className="evid">
      <div><div className="ev-k">The news</div><div className="ev-v">{t.newsHeadline}<div className="small">{t.source}, published {when(t.publishedAt)}</div></div></div>
      <div><div className="ev-k">Why we bought</div><div className="ev-v">{t.reason}</div></div>
      <div>
        <div className="ev-k">The order</div>
        <div className="ev-v"><div className="ev-big">{t.qty} shares at {usd(t.boughtPrice, 2)}</div>
          <div className="small">{when(t.boughtAt)}</div>
          <div className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Shield width={16} height={16} />Safety sell order at {usd(stop, 2)}</div>
        </div>
      </div>
      <div>
        <div className="ev-k">{closed ? 'How it ended' : 'Still held'}</div>
        <div className="ev-v">
          {closed ? (<>
            <div className="ev-big"><Delta v={t.pnl ?? 0} icon={false}>{signedPct(t.returnPct)} ({signedUsd(t.pnl ?? 0)})</Delta></div>
            <div className="small">Sold at {usd(t.soldPrice!, 2)} on {when(t.soldAt!)}{t.exitReason ? `, because ${exitWords(t.exitReason)}` : ''}.</div>
            {t.returnPct !== null && <Vs ret={t.returnPct} spy={t.spyReturnPct} />}
          </>) : (<>
            <div className="ev-big">{t.value ? usd(t.value) : 'Open'}</div>
            <div className="small">Will be sold by {day(`${t.sellBy}T12:00:00Z`)} at the latest, or sooner if the safety order triggers.</div>
          </>)}
        </div>
      </div>
    </div>
    </>
  );
}

export function Row({ t, d, i = 0 }: { t: TradeView; d: DashboardData; i?: number }) {
  const [open, setOpen] = useState(false);
  const closed = t.status === 'closed';
  const id = `trade-${t.id}`;
  useEffect(() => {
    const h = (e: Event) => {
      if ((e as CustomEvent).detail !== t.id) return;
      setOpen(true);
      setTimeout(() => { const el = document.getElementById(`row-${t.id}`); if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 90, behavior: 'smooth' }); }, 60);
    };
    window.addEventListener('anchorline-open-trade', h);
    return () => window.removeEventListener('anchorline-open-trade', h);
  }, [t.id]);
  return (
    <Rise as="li" id={`row-${t.id}`} className="lrow" delay={Math.min(i, 6) * 50}>
      <button className="lmain" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span className="tk">{t.symbol}</span>
        <span className="lmid"><span className="hl">{t.newsHeadline}</span><span className="lmeta" style={{ display: 'block' }}>{closed && t.soldAt ? `${day(t.boughtAt)} to ${day(t.soldAt)}` : `Bought ${day(t.boughtAt)}, still held`}</span></span>
        <span className="ret">
          {closed && t.returnPct !== null && t.pnl !== null ? (<><Delta v={t.pnl} icon={false}>{signedPct(t.returnPct)}</Delta><span className="small">{signedUsd(t.pnl)}</span></>) : (<span className="ret-open"><HoldRing t={t} atIso={d.generatedAt} /><span>{t.value ? usd(t.value) : 'Open'}<span className="small">now worth</span></span></span>)}
        </span>
        <Chevron className="chev" />
      </button>
      <div className="lfoot"><a className="ext" href={t.newsUrl} target="_blank" rel="noreferrer noopener"><External />Read the news story at {t.source}</a></div>
      {open && <div id={id}><Evidence t={t} d={d} /></div>}
    </Rise>
  );
}

export function Ledger({ rows, d, empty, limit = 12 }: { rows: TradeView[]; d: DashboardData; empty: string; limit?: number }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return <div className="empty">{empty}</div>;
  const shown = all ? rows : rows.slice(0, limit);
  return (
    <div>
      <ul className="ledger">{shown.map((t, i) => <Row key={t.id} t={t} d={d} i={i} />)}</ul>
      {rows.length > limit && <button className="more" onClick={() => setAll(!all)}>{all ? 'Show fewer trades' : `Show all ${rows.length} trades`}</button>}
    </div>
  );
}
