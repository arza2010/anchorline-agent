'use client';
import { useEffect, useRef, useState } from 'react';
import type { DashboardData } from '../../core/dashboard';
import { AnchorMark, Alert, Help, Search } from './icons';
import { Tour } from './Tour';
import { Dock } from './Dock';
import { Palette } from './Palette';
import { Field } from './Field';
import { SectionMenu, SideRail, useSections } from './Rail';
import { TimeProvider } from './time';
import { Anand, Family, Karthik } from './Views';
import { usd, when } from './format';

const VIEWS = [
  { id: 'karthik', label: 'Karthik' },
  { id: 'family', label: 'Family' },
  { id: 'anand', label: 'Mr Anand' },
] as const;
type ViewId = (typeof VIEWS)[number]['id'];

export function DashboardView({ data, error, initialView }: { data: DashboardData | null; error: string | null; initialView?: string }) {
  const [view, setView] = useState<ViewId>(VIEWS.find((v) => v.id === initialView)?.id ?? 'karthik');
  const [tour, setTour] = useState(0);
  const [pal, setPal] = useState(0);
  const nav = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const place = () => {
      const el = tabRefs.current[view];
      if (el && nav.current) { nav.current.style.setProperty('--x', `${el.offsetLeft}px`); nav.current.style.setProperty('--w', `${el.offsetWidth}px`); }
    };
    place();
    window.addEventListener('resize', place);
    document.fonts?.ready.then(place);
    return () => window.removeEventListener('resize', place);
  }, [view]);

  const onKey = (e: React.KeyboardEvent) => {
    const i = VIEWS.findIndex((v) => v.id === view);
    const n = e.key === 'ArrowRight' ? (i + 1) % VIEWS.length : e.key === 'ArrowLeft' ? (i + VIEWS.length - 1) % VIEWS.length : e.key === 'Home' ? 0 : e.key === 'End' ? VIEWS.length - 1 : -1;
    if (n < 0) return;
    e.preventDefault();
    setView(VIEWS[n].id);
    tabRefs.current[VIEWS[n].id]?.focus();
  };
  const pick = (id: ViewId) => { setView(id); window.scrollTo({ top: 0 }); };
  const s = data?.status;
  const other = data && s ? s.reasons.filter((r) => r !== s.staleWarning) : [];
  const secs = useSections(`${view}:${data ? 'd' : 'x'}`);
  const barValue = data?.account ? (view === 'family' ? data.family.value : view === 'anand' ? data.anand.value : data.account.equity) : null;

  return (
    <TimeProvider d={data}>
      {data && <Field tone="paper" fixed />}
      {data && <SideRail secs={secs} />}
      <div className="bar">
        <div className="wrap bar-in">
          <div className="brand"><AnchorMark /><span>Anchorline</span></div>
          {data && (
            <div className="tabs" role="tablist" aria-label="Views" onKeyDown={onKey} ref={nav}>
              {VIEWS.map(({ id, label }) => (
                <button key={id} className="tab" role="tab" id={`tab-${id}`} aria-selected={view === id} aria-controls={`panel-${id}`} tabIndex={view === id ? 0 : -1}
                  ref={(el) => { tabRefs.current[id] = el; }} onClick={() => pick(id)}>{label}</button>
              ))}
              <span className="tab-ind" aria-hidden="true" />
            </div>
          )}
          <div className="bar-right">
            {barValue !== null && <span className="bar-val" aria-hidden="true">{usd(barValue)}</span>}
            {s && <span className="status" role="status"><span className={`dot ${s.kind === 'running' ? 'ok' : s.kind === 'attention' ? 'warn' : ''}`} /><span className="status-label">{s.label}</span></span>}
            {data && <button className="ghost" onClick={() => setPal((n) => n + 1)} aria-label="Jump to a trade, section or day"><Search /><span>Jump to <kbd>Ctrl K</kbd></span></button>}
            {data && <SectionMenu secs={secs} />}
            <button className="ghost" onClick={() => setTour((n) => n + 1)}><Help /><span>How this works</span></button>
          </div>
        </div>
      </div>

      {error && !data && (
        <div className="wrap" style={{ padding: '72px var(--pad)' }} role="alert">
          <Alert width={32} height={32} style={{ color: 'var(--loss)' }} />
          <h1 className="serif" style={{ fontSize: 'clamp(34px, 6vw, 60px)', lineHeight: 1.05, letterSpacing: '-0.02em', margin: '16px 0 12px', fontWeight: 400 }}>The numbers could not be loaded</h1>
          <p className="sec-lead">{error} The system itself may still be running. Reload in a minute, or ask Karthik to check the health panel.</p>
          <button className="btn" style={{ marginTop: 24 }} onClick={() => location.reload()}>Reload</button>
        </div>
      )}

      {data && s?.staleWarning && (<div className="banner"><div className="wrap"><Alert width={22} height={22} /><p>{s.staleWarning}</p></div></div>)}
      {data && s?.kind === 'attention' && other.length > 0 && (<div className="banner"><div className="wrap"><Alert width={22} height={22} /><p><b>Needs attention.</b> {other.join(' ')}</p></div></div>)}

      {data && (
        <div role="tabpanel" id={`panel-${view}`} aria-labelledby={`tab-${view}`} key={view}>
          <h1 className="vh">Anchorline Capital, {VIEWS.find((v) => v.id === view)!.label} view</h1>
          {view === 'karthik' && <Karthik d={data} />}
          {view === 'family' && <Family d={data} />}
          {view === 'anand' && <Anand d={data} />}
          <footer className="wrap footer">A practice account with pretend money. Updated {when(data.generatedAt)}. Nothing here is investment advice.</footer>
        </div>
      )}
      {data && <Dock d={data} />}
      {data && <Palette d={data} view={view} setView={(v) => { setView(v); }} openSignal={pal} />}
      <Tour openSignal={tour} />
    </TimeProvider>
  );
}
