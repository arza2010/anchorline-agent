'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DashboardData } from '../../core/dashboard';
import { indexAt } from '../../core/rewind';
import { useTime } from './time';
import { dayNum, etDay, monthOf, weekdayOf, day } from './format';

interface Item { id: string; label: string; hint: string; group: string; run: () => void }
const scrollToId = (id: string) => { const el = document.getElementById(id); if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 72, behavior: 'smooth' }); };

/** Press Ctrl or Cmd + K, or the slash key, to jump anywhere: a view, a section, a trade, a day of the week. */
export function Palette({ d, view, setView, openSignal }: { d: DashboardData; view: string; setView: (v: 'karthik' | 'family' | 'anand') => void; openSignal: number }) {
  const t = useTime();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const prev = useRef<HTMLElement | null>(null);

  useEffect(() => { if (openSignal) setOpen(true); }, [openSignal]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = /input|textarea|select/i.test((e.target as HTMLElement)?.tagName ?? '') || (e.target as HTMLElement)?.isContentEditable;
      if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setOpen((o) => !o); }
      else if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    if (open) { prev.current = document.activeElement as HTMLElement; setQ(''); setSel(0); setTimeout(() => input.current?.focus(), 30); }
    else prev.current?.focus?.();
  }, [open]);

  const items = useMemo<Item[]>(() => {
    if (!open || typeof document === 'undefined') return [];
    const close = () => setOpen(false);
    const out: Item[] = [];
    (['karthik', 'family', 'anand'] as const).forEach((v) => out.push({ id: `v-${v}`, group: 'Views', label: v === 'karthik' ? 'Karthik: every trade and reason' : v === 'family' ? 'Family: your share of the total' : 'Mr Anand: the summary', hint: v === view ? 'Here now' : 'Switch view', run: () => { close(); setView(v); window.scrollTo({ top: 0 }); } }));
    out.push({ id: 't-play', group: 'Time', label: 'Replay the week', hint: 'Play from the start', run: () => { close(); t.play(); } });
    if (t.idx !== null) out.push({ id: 't-now', group: 'Time', label: 'Back to now', hint: 'Leave the replay', run: () => { close(); t.set(null); } });
    const days = new Map<string, number>();
    d.chart.forEach((p, i) => { const k = etDay(p.t); if (!days.has(k)) days.set(k, i); });
    days.forEach((i, k) => out.push({ id: `d-${k}`, group: 'Time', label: `Rewind to ${weekdayOf(k)} ${dayNum(k)} ${monthOf(k)}`, hint: 'First reading of that day', run: () => { close(); t.set(i); } }));
    document.querySelectorAll<HTMLElement>('[data-sec]').forEach((e) => out.push({ id: `s-${e.id}`, group: 'Sections', label: e.dataset.title || e.id, hint: 'Jump to section', run: () => { close(); scrollToId(e.id); } }));
    const seen = new Set<string>();
    for (const tr of [...d.holdings, ...d.trades]) {
      if (seen.has(tr.id)) continue; seen.add(tr.id);
      out.push({ id: `r-${tr.id}`, group: 'Trades', label: `${tr.symbol}: ${tr.newsHeadline}`, hint: tr.status === 'open' ? `Bought ${day(tr.boughtAt)}, held` : `${day(tr.boughtAt)} to ${tr.soldAt ? day(tr.soldAt) : ''}`,
        run: () => { close(); setView('karthik'); setTimeout(() => window.dispatchEvent(new CustomEvent('anchorline-open-trade', { detail: tr.id })), view === 'karthik' ? 30 : 500); } });
    }
    return out;
    // sections are read from the page each time the palette opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, view, t.idx, open]);

  const hits = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const f = items.filter((i) => words.every((w) => `${i.label} ${i.hint} ${i.group}`.toLowerCase().includes(w)));
    return f.slice(0, 40);
  }, [items, q]);
  useEffect(() => { setSel(0); }, [q]);
  useEffect(() => { document.getElementById(`pal-${hits[sel]?.id}`)?.scrollIntoView({ block: 'nearest' }); }, [sel, hits]);
  if (!open) return null;

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(hits.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); hits[sel]?.run(); }
  };
  let lastGroup = '';
  return (
    <div className="pal-back" onPointerDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div className="pal" role="dialog" aria-modal="true" aria-label="Jump to" onKeyDown={onKey}>
        <input ref={input} className="pal-in" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Jump to a trade, a section, a day, a view" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-activedescendant={hits[sel] ? `pal-${hits[sel].id}` : undefined} aria-label="Jump to" autoComplete="off" spellCheck={false} />
        <ul className="pal-list" id="pal-list" role="listbox">
          {hits.length === 0 && <li className="pal-none">Nothing matches &ldquo;{q}&rdquo;. Try a ticker such as the one on a trade, or a word from a section name.</li>}
          {hits.map((h, i) => {
            const head = h.group !== lastGroup ? h.group : null; lastGroup = h.group;
            return (
              <li key={h.id} role="presentation">
                {head && <div className="pal-g">{head}</div>}
                <div id={`pal-${h.id}`} role="option" aria-selected={i === sel} className={`pal-i ${i === sel ? 'on' : ''}`} onPointerMove={() => setSel(i)} onClick={h.run}>
                  <span className="pal-l">{h.label}</span><span className="pal-h">{h.hint}</span>
                </div>
              </li>
            );
          })}
        </ul>
        <div className="pal-foot">Up and down to choose, Enter to go, Esc to close</div>
      </div>
    </div>
  );
}
