export const usd = (n: number, d = 0) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: d, maximumFractionDigits: d });
export const sign = (n: number) => (n > 0.005 ? 'up' : n < -0.005 ? 'down' : 'flat');
export const signedUsd = (n: number, d = 0) => `${n > 0.005 ? '+' : n < -0.005 ? '−' : ''}${usd(Math.abs(n), d)}`;
export const signedPct = (n: number | null, d = 1) => (n === null ? 'n/a' : `${n > 0.005 ? '+' : n < -0.005 ? '−' : ''}${Math.abs(n).toFixed(d)}%`);

const IST = 'Asia/Kolkata';
const ET = 'America/New_York';
/** People reading this are in India: show India time. */
export const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { timeZone: IST, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\bam\b/i, 'am').replace(/\bpm\b/i, 'pm') + ' IST';
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { timeZone: IST, day: 'numeric', month: 'short' });
/** The US market day a moment belongs to (YYYY-MM-DD, New York). */
export const etDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: ET });
export const weekdayOf = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
export const dayNum = (ymd: string) => Number(ymd.slice(8, 10));
export const monthOf = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
export const ago = (iso: string, nowIso: string) => {
  const m = Math.max(0, Math.round((new Date(nowIso).getTime() - new Date(iso).getTime()) / 60000));
  if (m < 2) return 'just now';
  if (m < 90) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} hours ago`;
  return `${Math.round(h / 24)} days ago`;
};
