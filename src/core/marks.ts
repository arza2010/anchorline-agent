/** Price marks the agent records each market-hours tick for stocks it holds. Display only: they feed the dashboard's trade replay. */
export type Marks = Record<string, [string, number][]>;
export const MARKS_PER_SYMBOL = 700;

/** The recorded prices of one stock between two moments, thinned to at most `max` points. */
export function pathBetween(marks: Marks | undefined, symbol: string, fromIso: string, toIso: string | null, max = 140): [string, number][] {
  const all = marks?.[symbol] ?? [];
  const pts = all.filter(([t]) => t >= fromIso && (toIso === null || t <= toIso));
  if (pts.length <= max) return pts;
  const step = (pts.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => pts[Math.round(i * step)]);
}
