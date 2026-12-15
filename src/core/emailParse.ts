import type { RawMail } from './interfaces';

// ---------------------------------------------------------------- relevance (privacy gate)
const PILOT_WORDS = /\b(anchorline|paper[- ]trad\w*|squad[_ ]?1|trading (?:agent|bot)|pilot (?:rules?|trading|report|window|account|end date))\b/i;

export function addressOf(raw: string): string { return raw.trim().toLowerCase(); }

/** Only pilot-address mail, replies to our own mail, or mail passing a local keyword check may be stored/processed. */
export function isPilotRelevant(m: RawMail, senders: string[], ourMessageIds: Set<string>): boolean {
  if (senders.some((a) => addressOf(m.fromAddress) === addressOf(a))) return true;
  if (m.inReplyTo && ourMessageIds.has(m.inReplyTo)) return true;
  const body = (m.text ?? '').slice(0, 2000);
  return PILOT_WORDS.test(`${m.subject}\n${body}`);
}

// ---------------------------------------------------------------- loop prevention
export function isAutomated(m: RawMail, ourAddress: string): boolean {
  const h = (k: string) => (m.headers[k] ?? []).join(' ').toLowerCase();
  if (addressOf(m.fromAddress) === addressOf(ourAddress)) return true;
  if (h('x-anchorline')) return true;
  const auto = h('auto-submitted');
  if (auto && auto.trim() !== 'no') return true;
  if (/(bulk|junk|auto_reply|list)/.test(h('precedence'))) return true;
  if (h('x-autoreply') || h('x-autorespond') || h('list-unsubscribe') || h('x-auto-response-suppress')) return true;
  if (/^(automatic reply|auto(matic)?[- ]?reply|out of office|undeliverable|delivery status|mail delivery)/i.test(m.subject.trim())) return true;
  if (/^(mailer-daemon|postmaster|no-?reply|noreply)@/i.test(m.fromAddress)) return true;
  return false;
}

// ---------------------------------------------------------------- authentication (Gmail)
export interface AuthResult { ok: boolean; why: string }
/**
 * Gmail stamps its own `Authentication-Results: mx.google.com; dkim=pass header.i=@domain ...; spf=pass smtp.mailfrom=...; dmarc=pass header.from=domain`
 * as the topmost such header. Anything an outside sender adds sits lower and may name any authserv-id, so only the
 * topmost header whose authserv-id is mx.google.com counts.
 * NOT YET CHECKED AGAINST A REAL squad_1 MESSAGE: see README "Before go-live".
 */
export function checkGmailAuth(m: RawMail, pilotAddress: string): AuthResult {
  const domain = pilotAddress.split('@')[1].toLowerCase();
  if (addressOf(m.fromAddress) !== addressOf(pilotAddress)) return { ok: false, why: 'From address is not the pilot address' };
  if ((m.headers['from'] ?? []).length > 1) return { ok: false, why: 'more than one From header' };
  const ars = m.headers['authentication-results'] ?? [];
  const top = ars.find((h) => /^\s*mx\.google\.com\s*;/i.test(h));
  if (!top) return { ok: false, why: 'no Authentication-Results from mx.google.com' };
  if (ars.indexOf(top) !== 0) return { ok: false, why: 'Gmail Authentication-Results is not the topmost one' };
  const res = (name: string) => top.match(new RegExp(`\\b${name}=(\\w+)`, 'i'))?.[1]?.toLowerCase();
  const dmarc = res('dmarc');
  const dkim = res('dkim');
  if (dmarc !== 'pass') return { ok: false, why: `dmarc=${dmarc ?? 'missing'}` };
  const hf = top.match(/dmarc=pass[^;]*?header\.from=([^\s;]+)/i)?.[1]?.toLowerCase();
  if (hf !== domain) return { ok: false, why: `dmarc header.from=${hf ?? 'missing'}, expected ${domain}` };
  if (dkim !== 'pass') return { ok: false, why: `dkim=${dkim ?? 'missing'}` };
  const dkimDomain = (top.match(/dkim=pass[^;]*?header\.(?:d|i)=@?([^\s;]+)/i)?.[1] ?? '').toLowerCase().replace(/^.*@/, '');
  if (dkimDomain !== domain) return { ok: false, why: `dkim signed by ${dkimDomain || 'unknown'}, not ${domain}` };
  return { ok: true, why: 'dkim, dmarc pass and aligned with the pilot domain' };
}

// ---------------------------------------------------------------- body extraction
export function htmlToText(html: string): string {
  let h = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
  h = h.replace(/<blockquote[\s\S]*?<\/blockquote>/gi, '');
  const q = h.search(/<div[^>]+class=["'][^"']*gmail_quote/i);
  if (q >= 0) h = h.slice(0, q);
  h = h.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d)>/gi, '\n').replace(/<li[^>]*>/gi, '- ');
  h = h.replace(/<[^>]+>/g, '');
  h = h.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return h.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*>/.test(line)) continue;
    if (/^\s*On .{5,250}wrote:\s*$/i.test(line)) break;
    if (/^\s*On .{5,250}$/i.test(line) && /wrote:\s*$/i.test(lines[i + 1] ?? '')) break;
    if (/^\s*-{2,}\s*(original message|forwarded message)\s*-{2,}\s*$/i.test(line)) break;
    if (/^\s*begin forwarded message:?/i.test(line)) break;
    if (/^\s*_{5,}\s*$/.test(line)) break;
    if (/^\s*from:\s.+/i.test(line) && /^\s*(sent|date):\s/i.test(lines.slice(i + 1, i + 4).join('\n').split('\n').find((l) => /^\s*(sent|date):/i.test(l)) ?? '')) break;
    if (/^-- ?$/.test(line)) break;
    out.push(line);
  }
  return out.join('\n').trim();
}

export interface Body { text: string; hadHtmlOnly: boolean; attachmentCount: number }
export function extractFreshBody(m: RawMail): Body {
  const raw = m.text && m.text.trim() ? m.text : m.html ? htmlToText(m.html) : '';
  return { text: stripQuoted(raw), hadHtmlOnly: !(m.text && m.text.trim()) && !!m.html, attachmentCount: m.attachments.length };
}

export const domainOf = (addr: string) => addr.split('@')[1]?.toLowerCase() ?? 'unknown';
