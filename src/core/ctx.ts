import type { Clock, Deps } from './interfaces';
import type { Settings } from './settings';
import type { MarketClock } from './types';
import type { TradingCalendar } from './time';

export class Deadline {
  private start: number;
  constructor(private clock: Clock, private budgetMs: number) { this.start = clock.now().getTime(); }
  remaining() { return this.budgetMs - (this.clock.now().getTime() - this.start); }
  /** True when less than `reserveMs` of the budget is left (keeps headroom under the function time limit). */
  expired(reserveMs = 0) { return this.remaining() <= reserveMs; }
}

export interface Ctx {
  deps: Deps;
  now: Date;
  cal: TradingCalendar;
  settings: Settings;
  market: MarketClock;
  deadline: Deadline;
  steps: Record<string, unknown>;
  errors: string[];
  /** Reasons we did not buy this tick; feeds the quiet-day report. */
  notes: string[];
  buysBlocked: Set<string>; // reasons that block new buys this tick
}
