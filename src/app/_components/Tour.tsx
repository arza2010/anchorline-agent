'use client';
import { useEffect, useRef, useState } from 'react';

const STEPS = [
  { t: 'A practice account, run by software', b: 'It holds $100,000 of pretend money. Software reads company news and places pretend trades at real market prices. Nothing here is real money.' },
  { t: 'Every trade has its evidence', b: 'Open any trade to see the news story, why it was bought, the order with its safety net, and how it ended. Each story links to its source.' },
  { t: 'Safety limits are always on', b: 'No single stock can take up more than a small slice. Every purchase has a safety sell order. If a day goes badly, buying stops until tomorrow.' },
  { t: 'Rules change by email', b: 'Karthik can email new conditions. When one arrives, the system follows it, and the rules list on the Karthik view shows what changed.' },
];
const KEY = 'anchorline_tour_seen_v3';

export function Tour({ openSignal }: { openSignal: number }) {
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { try { if (!localStorage.getItem(KEY)) setOpen(true); } catch { setOpen(true); } }, []);
  useEffect(() => { if (openSignal > 0) { setI(0); setOpen(true); } }, [openSignal]);
  const close = () => { setOpen(false); try { localStorage.setItem(KEY, '1'); } catch { /* private mode */ } };
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('.go')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('button')];
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus(); };
  }, [open]);
  if (!open) return null;
  const s = STEPS[i];
  const last = i === STEPS.length - 1;
  return (
    <div className="modal-back">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="tour-h" ref={ref} key={i}>
        <div className="step">Step {i + 1} of {STEPS.length}</div>
        <h2 id="tour-h">{s.t}</h2>
        <p>{s.b}</p>
        <div className="modal-row">
          <button className="btn plain" onClick={close}>Skip</button>
          <button className="btn go" onClick={() => (last ? close() : setI(i + 1))}>{last ? 'Start looking' : 'Next'}</button>
        </div>
      </div>
    </div>
  );
}
