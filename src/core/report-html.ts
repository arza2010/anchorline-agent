/**
 * The designed version of the report email. Email clients ignore most modern CSS, so this is table layout with inline styles only,
 * a 600px column, system fonts and Georgia for the numbers. Every piece of text that came from outside (news headlines, reasons,
 * emails, errors) is escaped, and links are only ever http or https.
 */

export interface ReportView {
  kind: 'daily' | 'close';
  forDate: string;
  testMode: boolean;
  ordersOff: boolean;
  account: { equity: number; cash: number; dayPct: number } | null;
  sinceStart: { pct: number; spyPct: number | null } | null;
  bought: { symbol: string; qty: number; price: number; reason: string; headline: string; source: string; published: string; url: string; sellBy: string }[];
  sold: { symbol: string; pnl: number; retPct: number | null; spyPct: number | null; exitReason: string; boughtFor: string; url: string }[];
  open: { symbol: string; qty: number; value: number | null; entryPrice: number; sellBy: string }[];
  pilotLabel: string;
  pilot: { n: number; wins: number; pnl: number };
  later: { n: number; wins: number; pnl: number };
  rules: string[];
  limits?: { label: string; value: string }[];
  emails: string[];
  noBuyNote: string | null;
  problems: string[];
  /** Errors from earlier in the period that have stopped. Shown quietly, never as a problem. */
  resolved?: string[];
  costUsd: number;
  /** Shown under the card: used for the owner's copy. */
  copyNote?: string;
}

export const INK = '#0d1117', INK2 = '#4b5260', RULE = '#cfd2c9', PAPER = '#f2f3ef', CARD = '#fbfbf8', ANCHOR = '#17308f', NIGHT = '#0a1026';
export const GAIN = '#096b41', LOSS = '#b42318', GAIN_L = '#5fd49a', LOSS_L = '#ff8a7d', ON_NIGHT = '#eef0f6', ON_NIGHT2 = '#aab2c8';
export const SANS = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
export const SERIF = "'Iowan Old Style', Georgia, 'Times New Roman', serif";

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export const safeUrl = (u: string): string | null => { try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:' ? x.toString() : null; } catch { return null; } };
export const usd = (n: number, dp = 2) => `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
export const signedUsd = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const pct = (n: number | null) => (n === null ? 'n/a' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`);
export const tone = (n: number, light = false) => (n > 0 ? (light ? GAIN_L : GAIN) : n < 0 ? (light ? LOSS_L : LOSS) : light ? ON_NIGHT2 : INK2);
const when = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })} IST`;
};
export const longDate = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });

export const h = (title: string, count?: number) =>
  `<tr><td style="padding:30px 28px 10px 28px;font-family:${SANS};font-size:13px;font-weight:700;letter-spacing:0.02em;color:${INK2};">${esc(title)}${count === undefined ? '' : ` <span style="font-weight:400;">(${count})</span>`}</td></tr>`;
export const row = (inner: string, pad = '0 28px') => `<tr><td style="padding:${pad};">${inner}</td></tr>`;
export const note = (text: string) => row(`<div style="font-family:${SANS};font-size:14px;line-height:1.55;color:${INK2};padding:2px 0 4px 0;">${esc(text)}</div>`);

export function banner(text: string): string {
  return row(`<div style="margin:14px 0 0 0;padding:10px 14px;background:#fff3d6;border:1px solid #e6c97a;border-radius:6px;font-family:${SANS};font-size:13px;line-height:1.5;color:#5c4400;">${esc(text)}</div>`);
}

export function link(url: string, label: string): string {
  const u = safeUrl(url);
  return u
    ? `<a href="${esc(u)}" style="color:${ANCHOR};font-weight:600;text-decoration:underline;">${esc(label)}</a>`
    : `<span style="color:${INK2};">${esc(label)} (link unavailable)</span>`;
}

export function stat(label: string, value: string, color: string): string {
  return `<td width="33%" valign="top" style="padding:0 6px 0 0;">
    <div style="font-family:${SANS};font-size:12px;color:${ON_NIGHT2};padding-bottom:4px;">${esc(label)}</div>
    <div style="font-family:${SERIF};font-size:22px;line-height:1.2;color:${color};">${esc(value)}</div></td>`;
}

function boughtCard(b: ReportView['bought'][number]): string {
  return row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0;background:${CARD};border:1px solid ${RULE};border-radius:8px;"><tr><td style="padding:16px 18px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="font-family:${SERIF};font-size:26px;line-height:1.1;color:${INK};">${esc(b.symbol)}</td>
      <td align="right" style="font-family:${SANS};font-size:13px;color:${INK2};">${b.qty} shares at ${usd(b.price)}</td></tr></table>
    <div style="font-family:${SANS};font-size:15px;line-height:1.55;color:${INK};padding:10px 0 12px 0;">${esc(b.reason)}</div>
    <div style="border-top:1px solid ${RULE};padding-top:10px;font-family:${SANS};font-size:13px;line-height:1.55;color:${INK2};">
      ${link(b.url, b.headline || 'Read the news story')}<br>${esc(b.source)}, published ${esc(when(b.published))}<br>Sell by ${esc(b.sellBy)}</div>
  </td></tr></table>`);
}

function soldCard(s: ReportView['sold'][number]): string {
  return row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0;background:${CARD};border:1px solid ${RULE};border-radius:8px;"><tr><td style="padding:14px 18px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="font-family:${SERIF};font-size:22px;color:${INK};">${esc(s.symbol)}</td>
      <td align="right" style="font-family:${SERIF};font-size:22px;color:${tone(s.pnl)};">${esc(signedUsd(s.pnl))}</td></tr>
      <tr><td style="font-family:${SANS};font-size:13px;color:${INK2};padding-top:2px;">${esc(pct(s.retPct))} against ${esc(pct(s.spyPct))} for the S&amp;P 500</td><td></td></tr></table>
    <div style="font-family:${SANS};font-size:13px;line-height:1.55;color:${INK2};padding-top:8px;">Sold because: ${esc(s.exitReason)}<br>Bought for: ${esc(s.boughtFor)}<br>${link(s.url, 'The news story')}</div>
  </td></tr></table>`);
}

function holdings(open: ReportView['open']): string {
  const cell = `font-family:${SANS};font-size:14px;color:${INK};padding:9px 0;border-bottom:1px solid ${RULE};`;
  const rows = open.map((p) => `<tr>
      <td style="${cell}font-family:${SERIF};font-size:17px;">${esc(p.symbol)}</td>
      <td style="${cell}color:${INK2};">${p.qty} shares${p.value === null ? '' : `, now ${esc(usd(p.value, 0))}`}</td>
      <td align="right" style="${cell}color:${INK2};">sell by ${esc(p.sellBy)}</td></tr>`).join('');
  return row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>`);
}

export function renderReportHtml(v: ReportView): string {
  const a = v.account;
  const title = v.kind === 'close' ? 'Report after the market close' : 'Daily report';
  const parts: string[] = [];

  parts.push(`<tr><td style="background:${NIGHT};padding:26px 28px 24px 28px;border-radius:10px 10px 0 0;">
    <div style="font-family:${SERIF};font-size:20px;color:${ON_NIGHT};">&#9875;&nbsp; Anchorline</div>
    <div style="font-family:${SANS};font-size:13px;color:${ON_NIGHT2};padding-top:2px;">${esc(title)}, ${esc(longDate(v.forDate))}</div>
    ${a ? `<div style="font-family:${SANS};font-size:12px;color:${ON_NIGHT2};padding-top:26px;">Account value</div>
      <div style="font-family:${SERIF};font-size:46px;line-height:1.1;color:${ON_NIGHT};">${esc(usd(a.equity))}</div>
      <div style="font-family:${SANS};font-size:14px;color:${tone(a.dayPct, true)};padding-top:4px;">${esc(pct(a.dayPct))} on the last session</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;"><tr>
        ${stat('Cash', usd(a.cash, 0), ON_NIGHT)}
        ${stat('Since the start', v.sinceStart ? pct(v.sinceStart.pct) : 'n/a', v.sinceStart ? tone(v.sinceStart.pct, true) : ON_NIGHT)}
        ${stat('S&P 500 since the start', v.sinceStart ? pct(v.sinceStart.spyPct) : 'n/a', v.sinceStart && v.sinceStart.spyPct !== null ? tone(v.sinceStart.spyPct, true) : ON_NIGHT)}
      </tr></table>` : `<div style="font-family:${SANS};font-size:14px;color:${ON_NIGHT2};padding-top:20px;">No account snapshot yet.</div>`}
  </td></tr>`);

  parts.push(`<tr><td style="background:${PAPER};padding:0 0 28px 0;border:1px solid ${RULE};border-top:0;border-radius:0 0 10px 10px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">`);
  if (v.testMode) parts.push(banner('Test mode: this is a rehearsal. It was sent to the owner only.'));
  if (v.ordersOff) parts.push(banner('Orders are off: the agent is watching and deciding but sending no orders.'));

  parts.push(h('Bought', v.bought.length));
  if (v.bought.length) v.bought.forEach((b) => parts.push(boughtCard(b))); else parts.push(note('Nothing bought in this period.'));
  if (v.noBuyNote) parts.push(note(v.noBuyNote));

  parts.push(h('Sold', v.sold.length));
  if (v.sold.length) v.sold.forEach((s) => parts.push(soldCard(s))); else parts.push(note('Nothing sold in this period.'));

  parts.push(h('Holding now', v.open.length));
  if (v.open.length) parts.push(holdings(v.open)); else parts.push(note('No open positions.'));

  parts.push(h('Results so far'));
  parts.push(note(`${v.pilotLabel}: ${v.pilot.n} closed trades, ${v.pilot.wins} winners, ${signedUsd(v.pilot.pnl)}.`));
  parts.push(note(`Later period: ${v.later.n} closed trades, ${v.later.wins} winners, ${signedUsd(v.later.pnl)}.`));

  parts.push(h('Emails about the pilot', v.emails.length));
  parts.push(v.emails.length ? row(`<ul style="margin:0;padding:0 0 0 18px;font-family:${SANS};font-size:14px;line-height:1.6;color:${INK2};">${v.emails.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`) : note('None.'));

  parts.push(h('Problems'));
  parts.push(v.problems.length
    ? row(`<div style="padding:12px 14px;background:#fdeceb;border:1px solid #f0b8b2;border-radius:6px;"><ul style="margin:0;padding:0 0 0 18px;font-family:${SANS};font-size:14px;line-height:1.6;color:#7a1a12;">${v.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>`)
    : note('None.'));
  if (v.resolved?.length) parts.push(row(`<div style="font-family:${SANS};font-size:13px;line-height:1.55;color:${INK2};padding:8px 0 0 0;">Earlier in this period, since resolved:<ul style="margin:4px 0 0 0;padding:0 0 0 18px;">${v.resolved.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`));

  parts.push(h('Rules in force'));
  parts.push(row(`<ul style="margin:0;padding:0 0 0 18px;font-family:${SANS};font-size:13px;line-height:1.6;color:${INK2};">${v.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`));
  if (v.limits?.length) parts.push(row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;">${v.limits.map((l) => `<tr><td style="font-family:${SANS};font-size:13px;color:${INK2};padding:6px 0;border-bottom:1px solid ${RULE};">${esc(l.label)}</td><td align="right" style="font-family:${SERIF};font-size:15px;color:${INK};padding:6px 0;border-bottom:1px solid ${RULE};">${esc(l.value)}</td></tr>`).join('')}</table>`));

  parts.push(row(`<div style="border-top:1px solid ${RULE};margin-top:26px;padding-top:14px;font-family:${SANS};font-size:12px;line-height:1.6;color:${INK2};">AI cost today: ${esc(usd(v.costUsd, 4))}. Paper trading only: no real money is involved.</div>`));
  parts.push('</table></td></tr>');
  if (v.copyNote) parts.push(`<tr><td align="center" style="padding:14px 0 0 0;font-family:${SANS};font-size:12px;color:${INK2};">${esc(v.copyNote)}</td></tr>`);

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Anchorline report</title></head>
<body style="margin:0;padding:0;background:#e5e7e1;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e5e7e1;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;">${parts.join('')}</table>
</td></tr></table></body></html>`;
}
