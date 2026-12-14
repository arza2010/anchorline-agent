'use client';
import { useEffect, useRef, useState } from 'react';
import { AnchorMark, Close, Menu } from './icons';

export interface Sec { id: string; title: string }
const STEP = 36;

/** Finds the sections of the current view. Each <section data-sec> carries its own title. */
export function useSections(viewKey: string): Sec[] {
  const [secs, setSecs] = useState<Sec[]>([]);
  useEffect(() => {
    const find = () => setSecs(Array.from(document.querySelectorAll<HTMLElement>('[data-sec]')).map((e) => ({ id: e.id, title: e.dataset.title || e.id })));
    const t = window.setTimeout(find, 60);
    return () => window.clearTimeout(t);
  }, [viewKey]);
  return secs;
}

const go = (id: string) => {
  const el = document.getElementById(id);
  if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 72, behavior: 'smooth' });
};

/** Where the reader is in the page: a continuous position (0 at the top section, 1 at the next, and so on) and the nearest section. */
function useWhere(secs: Sec[], ref: React.RefObject<HTMLElement | null>) {
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (!secs.length) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const line = window.innerHeight * 0.38;
      const tops = secs.map((s) => document.getElementById(s.id)?.getBoundingClientRect().top ?? 1e9);
      let i = 0;
      for (let k = 0; k < tops.length; k++) if (tops[k] <= line) i = k;
      const next = tops[i + 1];
      const frac = next !== undefined && next < 1e8 ? Math.max(0, Math.min(1, (line - tops[i]) / Math.max(1, next - tops[i]))) : 0;
      const nearBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      const pos = nearBottom ? secs.length - 1 : i + frac;
      ref.current?.style.setProperty('--pos', pos.toFixed(3));
      setActive((a) => { const n = nearBottom ? secs.length - 1 : i; return a === n ? a : n; });
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', kick, { passive: true });
    window.addEventListener('resize', kick);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('scroll', kick); window.removeEventListener('resize', kick); };
  }, [secs, ref]);
  return active;
}

/** Desktop: a vertical anchor line down the left edge. The anchor rides it as you scroll. Hover or focus to read the names. */
export function SideRail({ secs }: { secs: Sec[] }) {
  const ref = useRef<HTMLElement>(null);
  const active = useWhere(secs, ref);
  if (secs.length < 2) return null;
  return (
    <nav className="srail" ref={ref} aria-label="Sections on this page" style={{ ['--n' as string]: secs.length, ['--step' as string]: `${STEP}px` }}>
      <div className="srail-line" aria-hidden="true"><i /></div>
      <span className="srail-anchor" aria-hidden="true"><AnchorMark width={18} height={18} /></span>
      <ol>
        {secs.map((s, i) => (
          <li key={s.id}>
            <a href={`#${s.id}`} className={i === active ? 'on' : ''} aria-current={i === active ? 'true' : undefined} onClick={(e) => { e.preventDefault(); go(s.id); }}>
              <span className="srail-dot" aria-hidden="true" />
              <span className="srail-name">{s.title}</span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Small screens: a menu button in the top bar that opens the same list. */
export function SectionMenu({ secs }: { secs: Sec[] }) {
  const [open, setOpen] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  const active = useWhere(secs, holder);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const out = (e: PointerEvent) => { if (holder.current && !holder.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', esc); window.addEventListener('pointerdown', out);
    return () => { window.removeEventListener('keydown', esc); window.removeEventListener('pointerdown', out); };
  }, [open]);
  if (secs.length < 2) return null;
  return (
    <div className="smenu" ref={holder}>
      <button className="ghost" aria-label="Sections on this page" aria-expanded={open} aria-controls="smenu-list" onClick={() => setOpen(!open)}>{open ? <Close /> : <Menu />}<span>Sections</span></button>
      {open && (
        <ol id="smenu-list" className="smenu-list">
          {secs.map((s, i) => (<li key={s.id}><a href={`#${s.id}`} className={i === active ? 'on' : ''} onClick={(e) => { e.preventDefault(); setOpen(false); go(s.id); }}>{s.title}</a></li>))}
        </ol>
      )}
    </div>
  );
}
