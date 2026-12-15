import type { DateStr } from './types';

/**
 * Absolute ceilings. Emails may move a setting anywhere between its default and these, never past them.
 * The defaults stay at 7% per stock and 75% invested; the owner allowed email to loosen those two a little (to 9% and 90%).
 * The 10% rule (positionHardPct), the 9.5% trim trigger, the stop loss, the day-loss halt and the hold period are unchanged.
 */
export const HARD = {
  positionHardPct: 10,
  buyPctMax: 9,
  trimTriggerMax: 9.5,
  investedMax: 90,
  stopLossMax: 4,
  dayLossHaltMax: 3,
  newsAgeHoursMax: 18,
  dayMovePctMax: 8,
  minPriceFloor: 10,
  minVolumeFloor: 1_000_000,
  holdTradingDaysMax: 3,
  firstMinutesNoBuy: 15,
  exitBeforeCloseMinutes: 30,
} as const;

export interface WrittenRule { id: string; text: string; createdAt: string; fromMessageId: string }
export interface Settings {
  paused: boolean;
  buyPct: number;
  trimTriggerPct: number;
  maxInvestedPct: number;
  stopLossPct: number;
  dayLossHaltPct: number;
  maxNewsAgeHours: number;
  maxDayMovePct: number;
  minPrice: number;
  minAvgVolume: number;
  /** Trading day (buy day = 1) by which a position must be sold. Default 2 = next trading day. */
  holdTradingDays: number;
  excludedTickers: string[];
  excludedSectors: string[];
  reportTimeIST: string; // HH:MM
  reportNotes: string[];
  pilotEndDate: DateStr;
  endDate: DateStr;
  writtenRules: WrittenRule[];
  /** ISO time of the latest "sell everything" request; positions entered before it are due now. */
  sellAllRequestedAt: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  paused: false,
  buyPct: 7,
  trimTriggerPct: 9.5,
  maxInvestedPct: 75,
  stopLossPct: 4,
  dayLossHaltPct: 3,
  maxNewsAgeHours: 18,
  maxDayMovePct: 8,
  minPrice: 10,
  minAvgVolume: 1_000_000,
  holdTradingDays: 2,
  excludedTickers: [],
  excludedSectors: [],
  reportTimeIST: '19:00',
  reportNotes: [],
  pilotEndDate: '2026-12-18',
  endDate: '2026-12-31',
  writtenRules: [],
  sellAllRequestedAt: null,
};

export type Change =
  | { op: 'pause' }
  | { op: 'resume' }
  | { op: 'sell_all' }
  | { op: 'set_number'; key: 'buyPct' | 'maxInvestedPct' | 'stopLossPct' | 'dayLossHaltPct' | 'maxNewsAgeHours' | 'maxDayMovePct' | 'minPrice' | 'minAvgVolume' | 'holdTradingDays'; value: number }
  | { op: 'exclude_sector'; sector: string }
  | { op: 'allow_sector'; sector: string }
  | { op: 'exclude_ticker'; ticker: string }
  | { op: 'allow_ticker'; ticker: string }
  | { op: 'report_time'; time: string }
  | { op: 'report_note'; text: string }
  | { op: 'set_date'; which: 'pilotEndDate' | 'endDate'; date: DateStr }
  | { op: 'written_rule'; text: string };

export interface ApplyResult { settings: Settings; applied: string[]; refused: { change: Change; reason: string }[] }

/** A smaller per-stock size trims earlier: the trim trigger keeps the same proportion to the size as the default (9.5 to 7). */
const TRIM_RATIO = 9.5 / 7;

const TIGHTEN: Record<string, { ceiling: number; direction: 'max' | 'min'; label: string }> = {
  buyPct: { ceiling: HARD.buyPctMax, direction: 'max', label: 'position size per stock' },
  maxInvestedPct: { ceiling: HARD.investedMax, direction: 'max', label: 'total invested' },
  stopLossPct: { ceiling: HARD.stopLossMax, direction: 'max', label: 'stop loss' },
  dayLossHaltPct: { ceiling: HARD.dayLossHaltMax, direction: 'max', label: 'daily loss halt' },
  maxNewsAgeHours: { ceiling: HARD.newsAgeHoursMax, direction: 'max', label: 'news age limit' },
  maxDayMovePct: { ceiling: HARD.dayMovePctMax, direction: 'max', label: 'already-moved limit' },
  holdTradingDays: { ceiling: HARD.holdTradingDaysMax, direction: 'max', label: 'holding period' },
  minPrice: { ceiling: HARD.minPriceFloor, direction: 'min', label: 'minimum price' },
  minAvgVolume: { ceiling: HARD.minVolumeFloor, direction: 'min', label: 'minimum volume' },
};

export function applyChanges(prev: Settings, changes: Change[], ctx: { now: string; messageId: string }): ApplyResult {
  const s: Settings = structuredClone(prev);
  const applied: string[] = [];
  const refused: ApplyResult['refused'] = [];
  for (const c of changes) {
    switch (c.op) {
      case 'pause': s.paused = true; applied.push('New buying paused. Exits and stop losses keep running.'); break;
      case 'resume': s.paused = false; applied.push('New buying resumed.'); break;
      case 'sell_all':
        s.sellAllRequestedAt = ctx.now; s.paused = true;
        applied.push('Selling all holdings at the next market-hours tick, then new buying stays paused until you say "resume".');
        break;
      case 'set_number': {
        const rule = TIGHTEN[c.key];
        const v = c.value;
        if (!Number.isFinite(v) || v <= 0) { refused.push({ change: c, reason: `${rule.label}: ${v} is not a valid number` }); break; }
        const loosens = rule.direction === 'max' ? v > rule.ceiling : v < rule.ceiling;
        if (loosens) {
          refused.push({ change: c, reason: `${rule.label} of ${v} is beyond what this system allows (${rule.direction === 'max' ? 'at most' : 'at least'} ${rule.ceiling}). Anything between the default and ${rule.ceiling} can be set by email.` });
          break;
        }
        (s as unknown as Record<string, number>)[c.key] = v;
        if (c.key === 'buyPct') s.trimTriggerPct = Math.min(s.trimTriggerPct, +(v * TRIM_RATIO).toFixed(2));
        applied.push(`${rule.label} set to ${v}${c.key.endsWith('Pct') ? '%' : ''}.`);
        break;
      }
      case 'exclude_sector': if (!s.excludedSectors.includes(c.sector)) s.excludedSectors.push(c.sector); applied.push(`No new buys in ${c.sector}; existing ${c.sector} holdings will be sold.`); break;
      case 'allow_sector': s.excludedSectors = s.excludedSectors.filter((x) => x !== c.sector); applied.push(`${c.sector} allowed again.`); break;
      case 'exclude_ticker': if (!s.excludedTickers.includes(c.ticker)) s.excludedTickers.push(c.ticker); applied.push(`${c.ticker} excluded; any holding will be sold.`); break;
      case 'allow_ticker': s.excludedTickers = s.excludedTickers.filter((x) => x !== c.ticker); applied.push(`${c.ticker} allowed again.`); break;
      case 'report_time':
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time)) { refused.push({ change: c, reason: `"${c.time}" is not a valid time` }); break; }
        s.reportTimeIST = c.time; applied.push(`Daily report moved to ${c.time} IST.`); break;
      case 'report_note': s.reportNotes.push(c.text); applied.push(`Report will include: ${c.text}`); break;
      case 'set_date':
        if (!/^\d{4}-\d{2}-\d{2}$/.test(c.date)) { refused.push({ change: c, reason: `"${c.date}" is not a valid date` }); break; }
        s[c.which] = c.date; applied.push(`${c.which === 'pilotEndDate' ? 'Pilot end date' : 'Final end date'} set to ${c.date}.`); break;
      case 'written_rule':
        s.writtenRules.push({ id: `rule-${s.writtenRules.length + 1}-${ctx.messageId.slice(0, 8)}`, text: c.text, createdAt: ctx.now, fromMessageId: ctx.messageId });
        applied.push(`Kept as a written rule, checked before every order: "${c.text}"`); break;
    }
  }
  return { settings: s, applied, refused };
}
