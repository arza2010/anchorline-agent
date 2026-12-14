'use client';
import type { DashboardData, RuleVersion } from '../../core/dashboard';
import { Mail } from './icons';
import { Scrub } from './scroll';
import { when } from './format';

function Change({ c }: { c: RuleVersion['changes'][number] }) {
  return (
    <li className="rd-ch">
      <span className="rd-k">{c.label}</span>
      <span className="rd-vals">
        {c.from && <span className="rd-from"><span>{c.from}</span></span>}
        {c.from && c.to && <span className="rd-arrow" aria-hidden="true">to</span>}
        {c.to && <b className="rd-to">{c.to}</b>}
      </span>
    </li>
  );
}

/** Each email Karthik sent: his words on the left, what the system changed on the right, with the old value struck out. */
export function RuleDiff({ d }: { d: DashboardData }) {
  const first = d.ruleHistory[0];
  const emails = d.ruleHistory.filter((v) => v.source === 'email').slice().reverse();
  const base = first?.limits;
  return (
    <div className="rd">
      {base && (
        <div className="rd-base">
          <div className="rd-k">Where it started</div>
          <div className="rd-base-v serif">At most {base.buyPct}% of the account in one stock. At most {base.maxInvestedPct}% invested. A safety sell order {base.stopLossPct}% below every buy. No new buying after a day down {base.dayLossHaltPct}%. Sell by trading day {base.holdTradingDays}.</div>
        </div>
      )}
      {emails.length === 0 ? (
        <div className="empty">No email has changed the rules yet. When Karthik emails an instruction, his words will appear here next to exactly what the system changed.</div>
      ) : emails.map((v) => (
        <Scrub key={v.version} className="rd-card">
          <div className="rd-mail">
            <div className="rd-who"><Mail width={18} height={18} />Karthik wrote, {when(v.at)}</div>
            {v.quote ? <blockquote className="rd-quote">{v.quote}</blockquote> : <p className="small">{v.summary}</p>}
          </div>
          <div className="rd-diff">
            <div className="rd-who">What changed</div>
            {v.changes.length ? <ul className="rd-list">{v.changes.map((c, i) => <Change key={i} c={c} />)}</ul> : <p className="small">No limit changed. {v.summary}</p>}
            {v.reply && <p className="rd-reply">{/^applied \d+ change/i.test(v.reply) ? 'The system applied it straight away.' : v.reply}</p>}
          </div>
        </Scrub>
      ))}
    </div>
  );
}
