'use client';
import { useEffect, useRef } from 'react';

/* ------------------------------------------------------------------
   A field of fine horizontal lines, like price lines seen from above.
   They sit still. Move the pointer and the nearby lines bend toward it
   and brighten; stop and they ease back and the drawing loop ends.
   Nothing runs while idle.
------------------------------------------------------------------- */
type Tone = 'night' | 'paper';
const PAL: Record<Tone, { gap: number; amp: number; sigma: number; base: string; hi: [number, number, number]; hiA: number; baseA: number; rwHi: [number, number, number] }> = {
  night: { gap: 15, amp: 11, sigma: 150, base: '170,178,200', baseA: 0.1, hi: [238, 240, 246], hiA: 0.5, rwHi: [150, 175, 255] },
  paper: { gap: 24, amp: 8, sigma: 170, base: '13,17,23', baseA: 0.028, hi: [23, 48, 143], hiA: 0.16, rwHi: [23, 48, 143] },
};

export function Field({ tone, fixed = false }: { tone: Tone; fixed?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const P = PAL[tone];
    const host = cv.parentElement!;
    let W = 0, H = 0, dpr = 1, raf = 0;
    const target = { x: -9999, y: -9999 }, cur = { x: -9999, y: -9999 };
    let energy = 0, activeUntil = 0, running = false;

    const size = () => {
      const r = fixed ? { width: window.innerWidth, height: window.innerHeight } : host.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = Math.round(r.width); H = Math.round(r.height);
      cv.width = W * dpr; cv.height = H * dpr;
      cv.style.width = `${W}px`; cv.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = () => {
      ctx.clearRect(0, 0, W, H);
      const rw = document.documentElement.hasAttribute('data-rewind');
      const hi = rw ? P.rwHi : P.hi;
      const off = fixed ? -((window.scrollY * 0.12) % P.gap) : 0;
      const lines = Math.ceil(H / P.gap) + 3;
      const step = 14;
      const s2 = 2 * P.sigma * P.sigma;
      for (let li = -1; li < lines; li++) {
        const baseY = li * P.gap + off;
        const pts: [number, number, number][] = [];
        for (let x = -step; x <= W + step; x += step) {
          const n = Math.sin(x * 0.0042 + li * 0.37) * Math.sin(x * 0.0016 - li * 0.12 + 1.3) * P.amp;
          const dx = x - cur.x, dy = baseY - cur.y;
          const g = energy > 0.002 ? Math.exp(-(dx * dx + dy * dy) / s2) : 0;
          pts.push([x, baseY + n - dy * 0.38 * g * energy, g * energy]);
        }
        ctx.beginPath();
        pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.strokeStyle = `rgba(${P.base},${P.baseA})`;
        ctx.lineWidth = 1;
        ctx.stroke();
        if (energy > 0.02) {
          let open = false;
          for (let k = 0; k < pts.length; k++) {
            const [x, y, g] = pts[k];
            if (g > 0.12) {
              if (!open) { ctx.beginPath(); ctx.moveTo(x, y); open = true; } else ctx.lineTo(x, y);
            } else if (open) { ctx.strokeStyle = `rgba(${hi[0]},${hi[1]},${hi[2]},${P.hiA})`; ctx.lineWidth = 1.2; ctx.stroke(); open = false; }
          }
          if (open) { ctx.strokeStyle = `rgba(${hi[0]},${hi[1]},${hi[2]},${P.hiA})`; ctx.lineWidth = 1.2; ctx.stroke(); }
        }
      }
    };

    const visible = () => {
      if (fixed) return true;
      const r = host.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight;
    };
    const loop = (now: number) => {
      const active = now < activeUntil;
      cur.x += (target.x - cur.x) * 0.14; cur.y += (target.y - cur.y) * 0.14;
      energy += ((active ? 1 : 0) - energy) * (active ? 0.12 : 0.06);
      if (visible()) draw();
      if (active || energy > 0.01 || Math.abs(target.x - cur.x) > 0.5) raf = requestAnimationFrame(loop);
      else { running = false; energy = 0; draw(); }
    };
    const wake = () => { if (!running) { running = true; raf = requestAnimationFrame(loop); } };

    const onMove = (e: PointerEvent) => {
      const r = fixed ? { left: 0, top: 0 } : host.getBoundingClientRect();
      const nx = e.clientX - r.left, ny = e.clientY - r.top;
      if (cur.x < -5000) { cur.x = nx; cur.y = ny; }
      target.x = nx; target.y = ny;
      activeUntil = performance.now() + 1400;
      wake();
    };
    const onScroll = () => { if (fixed || visible()) { if (!running) draw(); } };
    const onResize = () => { size(); draw(); };
    const mo = new MutationObserver(() => draw());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-rewind'] });

    size(); draw();
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    const ro = new ResizeObserver(onResize);
    if (!fixed) ro.observe(host);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove); window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onResize);
      ro.disconnect(); mo.disconnect();
    };
  }, [tone, fixed]);
  return <canvas ref={ref} className={`field field-${tone} ${fixed ? 'fixed' : ''}`} aria-hidden="true" />;
}
