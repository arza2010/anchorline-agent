import type { ReactNode, SVGProps } from 'react';

/** One icon family: 24 grid, 1.5 stroke, round caps, currentColor. Used only where it speeds up scanning. */
const I = ({ children, ...p }: SVGProps<SVGSVGElement> & { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...p}>{children}</svg>
);
export const AnchorMark = (p: SVGProps<SVGSVGElement>) => (<I {...p}><circle cx="12" cy="5" r="2" /><path d="M12 7v13M7 11h10M4.5 14.500c.8 3.500 3.800 5.500 7.500 5.500s6.700-2 7.500-5.500" /></I>);
export const Up = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M12 19V5M6 11l6-6 6 6" /></I>);
export const Down = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M12 5v14M6 13l6 6 6-6" /></I>);
export const Flat = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M5 12h14" /></I>);
export const External = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></I>);
export const News = (p: SVGProps<SVGSVGElement>) => (<I {...p}><rect x="4" y="4" width="16" height="16" rx="1.500" /><path d="M8 9h8M8 13h8M8 17h4" /></I>);
export const Mail = (p: SVGProps<SVGSVGElement>) => (<I {...p}><rect x="3.500" y="5.500" width="17" height="13" rx="1.500" /><path d="M4 7l8 6 8-6" /></I>);
export const Alert = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.01" /></I>);
export const Check = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M5 12.500l4.500 4.500L19 7.500" /></I>);
export const Close = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M6 6l12 12M18 6L6 18" /></I>);
export const Help = (p: SVGProps<SVGSVGElement>) => (<I {...p}><circle cx="12" cy="12" r="8.500" /><path d="M9.800 9.600a2.300 2.300 0 0 1 4.400.800c0 1.500-2.200 1.800-2.200 3.200M12 16.800v.01" /></I>);
export const Chevron = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M6 9l6 6 6-6" /></I>);
export const Shield = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M12 3.500l7 2.500v5.500c0 4.200-2.800 7.500-7 9-4.200-1.500-7-4.800-7-9V6z" /></I>);
export const Clock = (p: SVGProps<SVGSVGElement>) => (<I {...p}><circle cx="12" cy="12" r="8.500" /><path d="M12 7.500V12l3 2" /></I>);
export const Play = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M8 5.500v13l10.500-6.500z" /></I>);
export const Pause = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M8.500 5.500v13M15.500 5.500v13" /></I>);
export const Menu = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M4 7h16M4 12h16M4 17h10" /></I>);
export const Undo = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M9 7L4.500 11.500 9 16M5 11.500h9a5 5 0 0 1 0 10h-2" /></I>);
export const Pulse = (p: SVGProps<SVGSVGElement>) => (<I {...p}><path d="M3 12h4l2-6 4 12 2-6h6" /></I>);
export const Search = (p: SVGProps<SVGSVGElement>) => (<I {...p}><circle cx="11" cy="11" r="6.500" /><path d="M16 16l4.500 4.500" /></I>);
