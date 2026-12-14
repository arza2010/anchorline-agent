'use client';
import type { DashboardData } from '../../core/dashboard';
import { Scrub } from './scroll';
import { dayNum, etDay, monthOf, signedUsd, weekdayOf } from './format';

const addDays = (ymd: string, n: number) => new Date(new Date(`${ymd}T12:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const isWeekday = (ymd: string) => { const w = new Date(`${ymd}T12:00:00Z`).getUTCDay(); return w !== 0 && w !== 6; };

/** The pilot window plus anything after it that has activity, weekdays only, including days that have not happened yet. */
function daysFor(d: DashboardData): string[] {
  const all = [...d.holdings, ...d.trades];
  const first = d.chart[0] ? etDay(d.chart[0].t) : all.length ? etDay(all[all.length - 1].boughtAt) : etDay(d.generatedAt);
  const last = [etDay(d.generatedAt), d.limits.pilotEndDate, ...all.map((t) => etDay(t.soldAt ?? t.boughtAt))].sort().pop()!;
  const out: string[] = [];
  for (let cur = first; cur <= last && out.length < 16; cur = addDays(cur, 1)) if (isWeekday(cur)) out.push(cur);
  return out.slice(-12);
}

export function Week({ d }: { d: DashboardData }) {
  const days = daysFor(d);
  const today = etDay(d.generatedAt);
  const all = [...d.holdings, ...d.trades.filter((t) => t.status === 'closed')];
  const idx = (ymd: string) => Math.max(0, days.indexOf(ymd));
  const stat = (ymd: string) => {
    const sold = all.filter((t) => t.soldAt && etDay(t.soldAt) === ymd);
    return { bought: all.filter((t) => etDay(t.boughtAt) === ymd).length, sold: sold.length, pnl: sold.reduce((a, t) => a + (t.pnl ?? 0), 0) };
  };
  const rows = all.slice().sort((a, b) => a.boughtAt.localeCompare(b.boughtAt)).slice(0, 16);
  return (
    <Scrub>
      <div className="week">
        <div className="week-in" style={{ minWidth: days.length * 112 }}>
          <div className="days" style={{ ['--n' as string]: days.length }}>
            {days.map((ymd) => {
              const s = stat(ymd);
              const future = ymd > today;
              return (
                <div key={ymd} className={`day ${ymd === today ? 'today' : ''} ${future ? 'future' : ''}`}>
                  <div className="day-name">{weekdayOf(ymd)}</div>
                  <div className="day-num">{dayNum(ymd)}<span className="mo">{monthOf(ymd)}</span></div>
                  <div className="day-line">{future ? 'Not yet' : s.bought ? `${s.bought} bought` : 'No buys'}</div>
                  {s.sold > 0 && <div className={`day-line ${s.pnl >= 0 ? 'gain' : 'loss'}`}>{s.sold} sold, {signedUsd(s.pnl)}</div>}
                  {ymd === d.limits.pilotEndDate && <div className="day-line">Pilot window ends</div>}
                </div>
              );
            })}
          </div>
          {rows.length > 0 && (
            <div className="holds" role="img" aria-label="How long each position was held across the week">
              {rows.map((t, i) => {
                const a = idx(etDay(t.boughtAt)), b = t.soldAt ? idx(etDay(t.soldAt)) : days.length - 1;
                const cls = t.status === 'open' ? 'open' : (t.pnl ?? 0) >= 0 ? 'gain' : 'loss';
                return (
                  <div key={t.id} className="hold">
                    <span className="hold-t">{t.symbol}</span>
                    <div className="hold-track" style={{ ['--n' as string]: days.length }}>
                      <div className={`hold-bar ${cls}`} style={{ gridColumn: `${a + 1} / ${Math.max(b, a) + 2}`, ['--i' as string]: i }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Scrub>
  );
}
