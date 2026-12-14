import type { CalendarDay, DateStr, Iso } from './types';

const etFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const etPartsFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

export const etDate = (d: Date | Iso): DateStr => etFmt.format(typeof d === 'string' ? new Date(d) : d);

/** Instant for a wall-clock time in New York (DST-safe). */
export function etWallToInstant(date: DateStr, hhmm: string): Date {
  const [h, m] = hhmm.split(':').map(Number);
  const guess = new Date(`${date}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
  for (const offsetH of [5, 4]) { // EST then EDT
    const cand = new Date(guess.getTime() + offsetH * 3600_000);
    const p = Object.fromEntries(etPartsFmt.formatToParts(cand).map((x) => [x.type, x.value]));
    if (Number(p.hour) === h && Number(p.minute) === m && `${p.year}-${p.month}-${p.day}` === date) return cand;
  }
  throw new Error(`cannot resolve ET time ${date} ${hhmm}`);
}

/** IST is a fixed +05:30 with no DST. */
export function ist(d: Date): { date: DateStr; hhmm: string; minutes: number; weekday: number } {
  const t = new Date(d.getTime() + 330 * 60_000);
  const date = t.toISOString().slice(0, 10);
  const hh = t.getUTCHours();
  const mm = t.getUTCMinutes();
  return { date, hhmm: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, minutes: hh * 60 + mm, weekday: t.getUTCDay() };
}
export const hhmmToMinutes = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

export function addDays(date: DateStr, n: number): DateStr {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export class TradingCalendar {
  private byDate = new Map<DateStr, CalendarDay>();
  private sorted: DateStr[];
  constructor(days: CalendarDay[]) {
    for (const d of days) this.byDate.set(d.date, d);
    this.sorted = [...this.byDate.keys()].sort();
  }
  get first() { return this.sorted[0]; }
  get last() { return this.sorted[this.sorted.length - 1]; }
  isTradingDay(d: DateStr) { return this.byDate.has(d); }
  session(d: DateStr): CalendarDay | undefined { return this.byDate.get(d); }
  private requireCovered(d: DateStr) {
    if (!this.sorted.length || d < this.first || d > this.last) throw new Error(`calendar does not cover ${d} (have ${this.first}..${this.last})`);
  }
  /** n trading days after d (n may be 0; d itself need not be a trading day). */
  addTradingDays(d: DateStr, n: number): DateStr {
    this.requireCovered(d);
    let cur = d;
    let left = n;
    while (left > 0) {
      cur = this.nextTradingDay(cur);
      left--;
    }
    return cur;
  }
  nextTradingDay(d: DateStr): DateStr {
    this.requireCovered(d);
    const i = this.sorted.findIndex((x) => x > d);
    if (i < 0) throw new Error(`calendar ends before next trading day after ${d}`);
    return this.sorted[i];
  }
  lastTradingDayOnOrBefore(d: DateStr): DateStr {
    this.requireCovered(d);
    for (let i = this.sorted.length - 1; i >= 0; i--) if (this.sorted[i] <= d) return this.sorted[i];
    throw new Error(`no trading day on or before ${d}`);
  }
  /** Number of trading days strictly after a, up to and including b. */
  tradingDaysBetween(a: DateStr, b: DateStr): number {
    return this.sorted.filter((x) => x > a && x <= b).length;
  }
  /** Is d the last trading day of its Mon-Sun week? */
  isLastTradingDayOfWeek(d: DateStr): boolean {
    if (!this.isTradingDay(d)) return false;
    const next = this.nextTradingDay(d);
    const week = (x: DateStr) => { const t = new Date(`${x}T00:00:00Z`); const wd = (t.getUTCDay() + 6) % 7; t.setUTCDate(t.getUTCDate() - wd); return t.toISOString().slice(0, 10); };
    return week(next) !== week(d);
  }
}
