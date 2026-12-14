import type { Settings } from './settings';
import { HARD } from './settings';
import type { TradingCalendar } from './time';
import type { DateStr } from './types';

/** Last trading day on or before the pilot end and the final end date: everything is closed on these days. */
export function flattenDates(s: Settings, cal: TradingCalendar): DateStr[] {
  return [...new Set([cal.lastTradingDayOnOrBefore(s.pilotEndDate), cal.lastTradingDayOnOrBefore(s.endDate)])].sort();
}

/** Buy day counts as day 1. Default sells on day 2; never later than day 3; never later than a flatten date. */
export function computeSellBy(entryDate: DateStr, s: Settings, cal: TradingCalendar): DateStr {
  const hold = Math.min(Math.max(1, Math.floor(s.holdTradingDays)), HARD.holdTradingDaysMax);
  let by = cal.addTradingDays(entryDate, hold - 1);
  for (const f of flattenDates(s, cal)) if (f >= entryDate && f < by) by = f;
  return by;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;
