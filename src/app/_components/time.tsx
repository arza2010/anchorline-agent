'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DashboardData } from '../../core/dashboard';
import { rewind } from '../../core/rewind';

/* ------------------------------------------------------------------
   The time machine. One shared moment for the whole page. null means
   "now". Every view renders from rewind(data, moment), so dragging the
   dock or the chart rewinds the hero, holdings, trades, rules and the
   agent's log together.
------------------------------------------------------------------- */
interface TimeApi { idx: number | null; n: number; playing: boolean; set: (i: number | null) => void; play: () => void; pause: () => void; at: string | null }
const Ctx = createContext<TimeApi>({ idx: null, n: 0, playing: false, set: () => {}, play: () => {}, pause: () => {}, at: null });
export const useTime = () => useContext(Ctx);

/** Seconds a full replay of the whole week takes. */
const REPLAY_SECONDS = 18;

export function TimeProvider({ d, children }: { d: DashboardData | null; children: ReactNode }) {
  const n = d?.chart.length ?? 0;
  const [idx, setIdx] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const raf = useRef(0);
  const pos = useRef(0);

  const set = useCallback((i: number | null) => {
    setPlaying(false);
    setIdx(i === null || i >= n - 1 ? null : Math.max(0, Math.round(i)));
  }, [n]);
  const pause = useCallback(() => setPlaying(false), []);
  const play = useCallback(() => {
    setIdx((cur) => { pos.current = cur === null ? 0 : cur; return cur === null ? 0 : cur; });
    setPlaying(true);
  }, []);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const step = (t: number) => {
      const dt = Math.max(0, Math.min(250, t - last)); last = Math.max(last, t);
      pos.current += ((n - 1) / (REPLAY_SECONDS * 1000)) * dt;
      if (pos.current >= n - 1) { setPlaying(false); setIdx(null); return; }
      setIdx(Math.max(0, Math.floor(pos.current)));
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [playing, n]);

  useEffect(() => {
    document.documentElement.toggleAttribute('data-rewind', idx !== null);
    return () => document.documentElement.removeAttribute('data-rewind');
  }, [idx]);

  const at = d && idx !== null && d.chart[idx] ? d.chart[idx].t : null;
  const api = useMemo<TimeApi>(() => ({ idx, n, playing, set, play, pause, at }), [idx, n, playing, set, play, pause, at]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/** The dashboard as it stood at the chosen moment (the live dashboard when no moment is chosen). */
export function useRewound(d: DashboardData) {
  const t = useTime();
  const r = useMemo(() => rewind(d, t.idx), [d, t.idx]);
  return { r, t, rewinding: t.idx !== null };
}
