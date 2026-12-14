'use client';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

/* ------------------------------------------------------------------
   Scroll engine. One passive listener, one rAF per frame. Elements get
   a CSS variable (--p, 0 to 1) and the stylesheet does the rest, so
   scrolling never re-renders React.
------------------------------------------------------------------- */
const subs = new Set<() => void>();
let queued = false;
let bound = false;
const flush = () => { queued = false; subs.forEach((f) => f()); };
const kick = () => { if (!queued) { queued = true; requestAnimationFrame(flush); } };
function subscribe(f: () => void) {
  if (!bound) { window.addEventListener('scroll', kick, { passive: true }); window.addEventListener('resize', kick); bound = true; }
  subs.add(f); f();
  return () => { subs.delete(f); };
}
const clamp = (n: number) => Math.max(0, Math.min(1, n));

/** enter: 0 as the top edge rises into the bottom of the screen, 1 once it reaches the upper middle. leave: 0 at the top of the page, 1 once the element is mostly scrolled away. */
export type Mode = 'enter' | 'leave';
function progress(el: HTMLElement, mode: Mode) {
  const r = el.getBoundingClientRect();
  const vh = window.innerHeight;
  if (mode === 'enter') return clamp((vh * 0.94 - r.top) / (vh * 0.5));
  return clamp(-r.top / Math.max(1, r.height * 0.7));
}

type Tag = 'div' | 'section' | 'header' | 'li' | 'ul';
/** Writes a 0 to 1 progress value into a CSS variable on itself (or on the document, for the page-level hero). */
export function Scrub({ as = 'div', mode = 'enter', varName = '--p', root = false, className, style, children, id, attrs }: { as?: Tag; mode?: Mode; varName?: string; root?: boolean; className?: string; style?: CSSProperties; children?: ReactNode; id?: string; attrs?: Record<string, string> }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const target = root ? document.documentElement : el;
    const off = subscribe(() => target.style.setProperty(varName, progress(el, mode).toFixed(4)));
    return () => { off(); if (root) target.style.removeProperty(varName); };
  }, [mode, varName, root]);
  const T = as as 'div';
  return <T ref={ref as React.RefObject<HTMLDivElement>} id={id} className={className} style={style} {...attrs}>{children}</T>;
}

/** Slides content up once, the first time it is seen. Visible without scripts. */
export function Rise({ as = 'div', delay = 0, className = '', style, children, id }: { as?: Tag; delay?: number; className?: string; style?: CSSProperties; children?: ReactNode; id?: string }) {
  const ref = useRef<HTMLElement>(null);
  const [phase, setPhase] = useState<'' | 'pre' | 'in'>('');
  useLayoutEffect(() => {
    const el = ref.current!;
    if (el.getBoundingClientRect().top < window.innerHeight * 0.96) { setPhase('in'); return; }
    setPhase('pre');
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setPhase('in'); io.disconnect(); } }, { rootMargin: '0px 0px -6% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const T = as as 'div';
  return <T ref={ref as React.RefObject<HTMLDivElement>} id={id} className={`${className} ${phase ? `rise-${phase}` : ''}`} style={{ ...style, ['--d' as string]: `${delay}ms` }}>{children}</T>;
}

/** A headline whose words rise out of a mask, one after another. Pure CSS, runs once on load. */
export function Words({ text, className = '' }: { text: string; className?: string }) {
  return (
    <span className={className} aria-label={text}>
      {text.split(' ').map((w, i) => (<span key={i} aria-hidden="true"><span className="w"><i style={{ ['--i' as string]: i }}>{w}</i></span>{' '}</span>))}
    </span>
  );
}

/** A number that rolls to its value the first time it is seen, and again whenever the value changes. The true value is in the first HTML. */
export function Figure({ value, format, ms = 1100 }: { value: number; format: (n: number) => string; ms?: number }) {
  const [shown, setShown] = useState(value);
  const ref = useRef<HTMLSpanElement>(null);
  const raf = useRef(0);
  const seen = useRef(false);
  const last = useRef(value);
  const run = (a: number, b: number) => {
    cancelAnimationFrame(raf.current);
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      setShown(a + (b - a) * (1 - Math.pow(1 - k, 4)));
      if (k < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => {
    const el = ref.current!;
    if (seen.current) { run(last.current, value); last.current = value; return; }
    setShown(0);
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { seen.current = true; run(0, value); last.current = value; io.disconnect(); } });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (<><span ref={ref} aria-hidden="true">{format(shown)}</span><span className="vh">{format(value)}</span></>);
}

/** Width of an element in CSS pixels, kept current. */
export function useWidth(ref: React.RefObject<HTMLElement | null>, initial = 800) {
  const [w, setW] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.round(el.getBoundingClientRect().width)));
    ro.observe(el); setW(Math.round(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, [ref]);
  return w;
}
