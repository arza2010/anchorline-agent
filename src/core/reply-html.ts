/**
 * The designed version of the agent's reply to an email. Same look as the report: a navy header, then cards.
 * The plain-text version is always sent with it, so a client that cannot show HTML still gets every fact.
 */
import { ANCHOR, CARD, GAIN, INK, INK2, NIGHT, ON_NIGHT, ON_NIGHT2, PAPER, RULE, SANS, SERIF, esc, usd } from './report-html';

export type BlockTone = 'ok' | 'warn' | 'info' | 'ask';
export interface ReplyBlock { title: string; tone: BlockTone; items: string[] }
export interface ReplyView {
  /** What the sender wrote about, shown under the wordmark. */
  heading: string;
  /** One or two sentences that answer the email. */
  lead: string;
  blocks: ReplyBlock[];
  status: { equity: number; cash: number; positions: { symbol: string; value: number | null; sellBy: string }[] } | null;
  rules: string[];
  limits: { label: string; value: string }[];
  /** A closing line, for example how to send the next instruction. */
  footer: string;
}

const EDGE: Record<BlockTone, string> = { ok: GAIN, warn: '#b7791f', info: ANCHOR, ask: '#6b46c1' };

function block(b: ReplyBlock): string {
  return `<tr><td style="padding:8px 28px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CARD};border:1px solid ${RULE};border-left:4px solid ${EDGE[b.tone]};border-radius:8px;"><tr><td style="padding:14px 18px;">
    <div style="font-family:${SANS};font-size:13px;font-weight:700;letter-spacing:0.02em;color:${INK2};padding-bottom:6px;">${esc(b.title)}</div>
    <ul style="margin:0;padding:0 0 0 18px;font-family:${SANS};font-size:15px;line-height:1.55;color:${INK};">${b.items.map((i) => `<li style="padding:2px 0;">${esc(i)}</li>`).join('')}</ul>
  </td></tr></table></td></tr>`;
}

function statusCard(s: NonNullable<ReplyView['status']>): string {
  const rows = s.positions.map((p) => `<tr>
      <td style="font-family:${SERIF};font-size:17px;color:${INK};padding:8px 0;border-bottom:1px solid ${RULE};">${esc(p.symbol)}</td>
      <td style="font-family:${SANS};font-size:14px;color:${INK2};padding:8px 0;border-bottom:1px solid ${RULE};">${p.value === null ? '' : `now ${esc(usd(p.value, 0))}`}</td>
      <td align="right" style="font-family:${SANS};font-size:14px;color:${INK2};padding:8px 0;border-bottom:1px solid ${RULE};">sell by ${esc(p.sellBy)}</td></tr>`).join('');
  return `<tr><td style="padding:8px 28px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CARD};border:1px solid ${RULE};border-radius:8px;"><tr><td style="padding:16px 18px;">
    <div style="font-family:${SANS};font-size:12px;color:${INK2};">Account value</div>
    <div style="font-family:${SERIF};font-size:34px;line-height:1.15;color:${INK};">${esc(usd(s.equity))}</div>
    <div style="font-family:${SANS};font-size:14px;color:${INK2};padding:2px 0 ${s.positions.length ? 12 : 0}px 0;">Cash ${esc(usd(s.cash, 0))}${s.positions.length ? `, ${s.positions.length} open position${s.positions.length === 1 ? '' : 's'}` : ', no open positions'}</div>
    ${s.positions.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>` : ''}
  </td></tr></table></td></tr>`;
}

const heading = (t: string) => `<tr><td style="padding:24px 28px 8px 28px;font-family:${SANS};font-size:13px;font-weight:700;letter-spacing:0.02em;color:${INK2};">${esc(t)}</td></tr>`;

export function renderReplyHtml(v: ReplyView): string {
  const limits = v.limits.map((l) => `<tr><td style="font-family:${SANS};font-size:14px;color:${INK2};padding:7px 0;border-bottom:1px solid ${RULE};">${esc(l.label)}</td><td align="right" style="font-family:${SERIF};font-size:16px;color:${INK};padding:7px 0;border-bottom:1px solid ${RULE};">${esc(l.value)}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Anchorline</title></head>
<body style="margin:0;padding:0;background:#e5e7e1;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e5e7e1;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;">
<tr><td style="background:${NIGHT};padding:26px 28px 24px 28px;border-radius:10px 10px 0 0;">
  <div style="font-family:${SERIF};font-size:20px;color:${ON_NIGHT};">&#9875;&nbsp; Anchorline</div>
  <div style="font-family:${SANS};font-size:13px;color:${ON_NIGHT2};padding-top:2px;">${esc(v.heading)}</div>
  <div style="font-family:${SERIF};font-size:26px;line-height:1.3;color:${ON_NIGHT};padding-top:22px;">${esc(v.lead)}</div>
</td></tr>
<tr><td style="background:${PAPER};padding:0 0 28px 0;border:1px solid ${RULE};border-top:0;border-radius:0 0 10px 10px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
  <tr><td style="height:12px;line-height:12px;font-size:0;">&nbsp;</td></tr>
  ${v.blocks.map(block).join('')}
  ${v.status ? heading('Where things stand') + statusCard(v.status) : ''}
  ${heading('Rules in force now')}
  <tr><td style="padding:0 28px;"><ul style="margin:0;padding:0 0 0 18px;font-family:${SANS};font-size:14px;line-height:1.6;color:${INK2};">${v.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></td></tr>
  ${v.limits.length ? heading('Standing limits') + `<tr><td style="padding:0 28px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${limits}</table></td></tr>` : ''}
  <tr><td style="padding:26px 28px 0 28px;"><div style="border-top:1px solid ${RULE};padding-top:14px;font-family:${SANS};font-size:13px;line-height:1.6;color:${INK2};">${esc(v.footer)}</div></td></tr>
</table></td></tr>
</table></td></tr></table></body></html>`;
}

