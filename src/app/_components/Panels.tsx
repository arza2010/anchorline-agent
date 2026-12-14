'use client';
import type { DashboardData } from '../../core/dashboard';
import { Scrub } from './scroll';
import { Alert, Check, Mail } from './icons';
import { ago, usd, when } from './format';

const Empty = ({ children }: { children: string }) => <div className="empty">{children}</div>;
const cleanReason = (r: string) => r.replace(/^[A-Z.]{1,6}:\s*/, '').replace(/^model:\s*/i, 'Judged not worth it: ').replace(/^excluded by owner/i, 'Excluded by the owner');

export function Sources({ d }: { d: DashboardData }) {
  if (!d.sources.length) return <Empty>No source has a track record yet. Trust scores start once the first trades close, and they begin at the middle.</Empty>;
  return (
    <Scrub>
      <ul className="list">
        {d.sources.map((s) => (
          <li key={s.key}>
            <div className="trust"><span className="t">{s.name}</span><span className="sc">{s.score.toFixed(2)}</span>
              <div className="bar-t" role="img" aria-label={`Trust ${s.score.toFixed(2)} out of 1`} style={{ gridColumn: '1 / -1' }}><i style={{ ['--v' as string]: s.score * 100 }} /><b /></div>
            </div>
            <div className="d">From {s.trades} {s.trades === 1 ? 'trade' : 'trades'}. The vertical mark is the starting point, 0.50.</div>
          </li>
        ))}
      </ul>
    </Scrub>
  );
}

export function Skipped({ d }: { d: DashboardData }) {
  if (!d.skipped.length) return <Empty>Nothing has been passed over yet. Stories that fail a check, such as being too old or too small, will be listed here with the reason.</Empty>;
  return (
    <ul className="list">
      {d.skipped.slice(0, 8).map((s, i) => (
        <li key={i}>
          <a className="t" href={s.url} target="_blank" rel="noreferrer noopener">{s.headline}</a>
          <div className="d">Passed on: {cleanReason(s.reason)}</div>
          <div className="small">{s.tickers.join(', ') || 'No ticker'}, seen {when(s.at)}</div>
        </li>
      ))}
    </ul>
  );
}

export function Emails({ d }: { d: DashboardData }) {
  if (!d.emails.length) return <Empty>No emails have changed the rules. When Karthik sends one, what it asked for and what the system did will appear here.</Empty>;
  return (
    <ul className="list">
      {d.emails.slice(0, 8).map((e, i) => (
        <li key={i}>
          <div className="t" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}><Mail width={20} height={20} style={{ marginTop: 4, flex: 'none' }} />{e.summary}</div>
          <div className="d">{e.action}</div>
          <div className="small">{when(e.at)}</div>
        </li>
      ))}
    </ul>
  );
}

export function Rules({ d }: { d: DashboardData }) {
  return (<ul className="list">{d.rules.map((r, i) => (<li key={i}><div className="t">{r}</div></li>))}</ul>);
}

export function Health({ d }: { d: DashboardData }) {
  const s = d.status;
  const aiBad = s.reasons.some((r) => /AI/.test(r));
  const Lamp = ({ ok, label, note }: { ok: boolean; label: string; note?: string }) => (
    <div className="lamp"><span className={`dot ${ok ? 'ok' : 'warn'}`} />{label}{note && <span className="small">{note}</span>}{ok ? <Check width={18} height={18} style={{ marginLeft: note ? 8 : 'auto', color: 'var(--gain)' }} /> : <Alert width={18} height={18} style={{ marginLeft: note ? 8 : 'auto', color: 'var(--loss)' }} />}</div>
  );
  return (
    <div>
      <div className="lamps">
        <Lamp ok={!s.stale} label="Market checks" note={s.lastSuccessAt ? `last ${ago(s.lastSuccessAt, d.generatedAt)}` : 'none yet'} />
        {d.feeds.map((f) => <Lamp key={f.feed} ok={f.ok} label={`${f.feed} news`} note={f.ok ? undefined : 'failing'} />)}
        <Lamp ok={!aiBad} label="AI model" note={aiBad ? 'unavailable' : 'working'} />
      </div>
      {d.feeds.some((f) => !f.ok) && <p className="small" style={{ marginTop: 14 }}>A failing company-news source blocks new buys. Existing positions still exit on schedule.</p>}
    </div>
  );
}

export function Costs({ d }: { d: DashboardData }) {
  const max = Math.max(0.001, ...d.costs.map((c) => c.usd));
  const total = d.costs.reduce((a, c) => a + c.usd, 0);
  return (
    <Scrub>
      <p className="serif" style={{ fontSize: 22, lineHeight: 1.35 }}>Today the system cost {usd(d.costToday, 2)} to run. All days so far: {usd(total, 2)}.</p>
      {d.costs.length > 0 && (<div className="cost" role="img" aria-label={`Daily running cost, highest ${usd(max, 2)}`}>{d.costs.slice(-14).map((c) => <i key={c.day} style={{ height: `${Math.max(4, (c.usd / max) * 100)}%` }} title={`${c.day}: ${usd(c.usd, 2)}`} />)}</div>)}
      <div className="small">One bar per day, newest on the right.</div>
    </Scrub>
  );
}
