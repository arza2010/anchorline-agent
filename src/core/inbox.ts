import { createHash } from 'node:crypto';
import type { Ctx } from './ctx';
import type { RawMail } from './interfaces';
import type { EmailRow, SettingsVersionRow } from './schema';
import { applyChanges, type Change, type Settings } from './settings';
import { checkGmailAuth, domainOf, extractFreshBody, isAutomated, isPilotRelevant, addressOf } from './emailParse';
import { interpretDeterministic, interpretEmail } from './interpret';
import { loadSettings, saveSettings } from './settingsStore';
import { queueMail } from './outbox';
import { raiseAlert } from './alerts';
import { describeLimits, describeRules } from './describe';
import { renderReplyHtml, type ReplyBlock, type ReplyView } from './reply-html';
import { usd } from './report-html';

export interface InboxResult { fetched: number; dropped: number; stored: number; ruleChanges: number; replies: number }

const h8 = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 12);

/** Reads new mail. Privacy: mail that is neither from the pilot address nor pilot-related is dropped before anything is stored, logged or sent to the model. */
export async function processInbox(ctx: Ctx): Promise<InboxResult> {
  const { deps } = ctx;
  const res: InboxResult = { fetched: 0, dropped: 0, stored: 0, ruleChanges: 0, replies: 0 };
  let mails: RawMail[];
  try { mails = await deps.mail.fetchNew(); } catch (e) { ctx.errors.push(`inbox: ${(e as Error).message.slice(0, 120)}`); return res; }
  res.fetched = mails.length;
  const ourIds = new Set((await deps.store.select('outbox')).map((o) => o.message_id));
  mails.sort((a, b) => a.date.localeCompare(b.date)); // oldest first so the newest instruction wins
  for (const m of mails) {
    if (!isPilotRelevant(m, [deps.env.pilotAddress, ...deps.env.backupSenders], ourIds)) { res.dropped++; continue; }
    if (await deps.store.get('emails', { message_id: m.messageId })) continue;
    const row = await handleMail(ctx, m);
    if (row) { res.stored++; if (row.classification === 'rule_change') res.ruleChanges++; if (row.reply_outbox_id) res.replies++; }
  }
  return res;
}

async function handleMail(ctx: Ctx, m: RawMail): Promise<EmailRow | null> {
  const { deps } = ctx;
  const nowIso = ctx.now.toISOString();
  const base: EmailRow = {
    message_id: m.messageId, folder: m.folder, received_at: m.date, from_domain: domainOf(m.fromAddress), from_kind: 'other', auth_ok: false,
    classification: 'noise', summary: '', action_taken: '', body_text: '', settings_version: null, reply_outbox_id: null, processed_at: nowIso,
  };
  const save = async (patch: Partial<EmailRow>) => { const r = { ...base, ...patch }; await deps.store.insert('emails', r); return r; };

  if (isAutomated(m, deps.env.ourAddress)) return save({ summary: 'Automatic message (our own mail or an auto-reply)', action_taken: 'ignored to prevent reply loops' });

  // The pilot address, or an address the owner authorised as a backup. Each is checked against its own domain below.
  const sender = [deps.env.pilotAddress, ...deps.env.backupSenders].find((a) => addressOf(m.fromAddress) === addressOf(a));
  const fromPilot = !!sender;
  const body = extractFreshBody(m);

  if (!fromPilot) {
    const det = interpretDeterministic(body.text);
    const looksLikeRequest = !!det && (det.changes.length > 0 || det.cannot.length > 0);
    return save({
      classification: looksLikeRequest ? 'suspicious' : 'noise',
      summary: looksLikeRequest ? `Request to change the rules from an unverified sender (${base.from_domain}). Ignored.` : `Mail about the pilot from ${base.from_domain}. No action.`,
      action_taken: 'ignored: only the pilot address can change rules', body_text: '',
    });
  }

  base.from_kind = 'pilot';
  const auth = checkGmailAuth(m, sender!);
  if (!auth.ok) {
    await raiseAlert(deps, `spoof-${h8(m.messageId)}`, 'suspicious email', `A message claiming to be from the pilot address failed authentication (${auth.why}). It was ignored. Message folder: ${m.folder}.`);
    return save({ classification: 'suspicious', summary: 'Message claiming to be from the pilot address failed authentication', action_taken: `ignored and flagged: ${auth.why}` });
  }
  base.auth_ok = true;

  const replyId = `reply-${h8(m.messageId)}`;
  const FOOTER = 'To give the next instruction, reply to this email or send a new one. Only email from the pilot address can change the rules.';
  const heading = `Re: ${m.subject || 'your message'}`.slice(0, 90);
  const view = (lead: string, blocks: ReplyBlock[], settings: Settings, status: ReplyView['status'] = null): ReplyView =>
    ({ heading, lead, blocks, status, rules: describeRules(settings), limits: describeLimits(settings), footer: FOOTER });
  const reply = async (text: string, v: ReplyView) => {
    await queueMail(deps, { id: replyId, kind: 'reply', to: sender!, subject: `Re: ${m.subject || 'your message'}`.slice(0, 150), body: text, html: renderReplyHtml(v), inReplyTo: m.messageId });
    return replyId;
  };

  if (!body.text.trim()) {
    const why = body.attachmentCount ? 'The message has an attachment but no readable text in the body. I cannot read attachments.' : 'I found no new text above the quoted part of the message. I ignore quoted and forwarded text.';
    const id = await reply(`${why}\n\nNothing was changed. Please write the change in the body of a new plain-text message.`, view('I could not find an instruction to read.', [{ title: 'What happened', tone: 'warn', items: [why] }, { title: 'What to do', tone: 'info', items: ['Write the change in the body of a new plain-text message. Nothing was changed.'] }], ctx.settings));
    return save({ classification: 'unreadable', summary: 'Could not read an instruction in the message', action_taken: 'no change; asked to resend as plain text', reply_outbox_id: id });
  }

  const interp = await interpretEmail(deps, body.text, ctx.settings);
  if (interp.classification === 'noise') return save({ classification: 'noise', summary: interp.summary, action_taken: 'no action', body_text: body.text.slice(0, 2000) });
  if (interp.classification === 'question') {
    const ans = await statusAnswer(ctx, view);
    const id = await reply(ans.text, ans.view);
    return save({ classification: 'question', summary: interp.summary, action_taken: 'answered with current status', body_text: body.text.slice(0, 2000), reply_outbox_id: id });
  }

  // rule change: apply once. A settings version carrying this message id means it was already applied.
  const already = (await deps.store.select('settings_versions')).find((v) => v.email_message_id === m.messageId);
  const before = ctx.settings;
  const applied = already ? { settings: before, applied: ['(already applied earlier)'], refused: [] as { change: Change; reason: string }[] } : applyChanges(before, interp.changes, { now: nowIso, messageId: m.messageId });
  const supersedes = already ? [] : await supersededNotes(ctx, interp.changes, applied.settings);
  let version: number | null = already?.version ?? null;
  const changedSomething = JSON.stringify(applied.settings) !== JSON.stringify(before);
  if (!already && changedSomething) {
    version = await saveSettings(deps.store, applied.settings, { source: 'email', messageId: m.messageId, originalText: body.text, summary: interp.summary, nowIso });
    ctx.settings = applied.settings;
  }

  const lines: string[] = [];
  if (applied.applied.length) lines.push('Changed:', ...applied.applied.map((x) => `- ${x}`));
  if (applied.refused.length) lines.push('', 'Not changed:', ...applied.refused.map((x) => `- ${x.reason}`));
  if (interp.cannot.length) lines.push('', 'Cannot be done:', ...interp.cannot.map((x) => `- ${x}`));
  if (supersedes.length) lines.push('', 'This replaces earlier instructions (the newest one wins):', ...supersedes.map((x) => `- ${x}`));
  if (interp.ambiguity.length) lines.push('', 'Please confirm:', ...interp.ambiguity.map((x) => `- ${x}`));
  if (!applied.applied.length && !applied.refused.length && !interp.cannot.length && !interp.ambiguity.length) lines.push('I read this as a rule request but found nothing to change.');
  if (applied.settings.writtenRules.length && interp.changes.some((c) => c.op === 'written_rule')) lines.push('', 'Note: a free-text rule is checked by the AI model before each purchase. That is a best-effort check, not a hard-coded limit. If the model is unavailable, buying stops until it is back.');
  lines.push('', 'Rules in force now:', ...describeRules(applied.settings).map((x) => `- ${x}`));
  const blocks: ReplyBlock[] = [];
  if (applied.applied.length) blocks.push({ title: 'Changed', tone: 'ok', items: applied.applied });
  if (applied.refused.length) blocks.push({ title: 'Not changed', tone: 'warn', items: applied.refused.map((x) => x.reason) });
  if (interp.cannot.length) blocks.push({ title: 'Cannot be done', tone: 'warn', items: interp.cannot });
  if (supersedes.length) blocks.push({ title: 'This replaces earlier instructions (the newest one wins)', tone: 'info', items: supersedes });
  if (interp.ambiguity.length) blocks.push({ title: 'Please confirm', tone: 'ask', items: interp.ambiguity });
  if (applied.settings.writtenRules.length && interp.changes.some((c) => c.op === 'written_rule')) blocks.push({ title: 'A note on written rules', tone: 'info', items: ['A free-text rule is checked by the AI model before each purchase. That is a best-effort check, not a hard-coded limit. If the model is unavailable, buying stops until it is back.'] });
  const lead = applied.applied.length ? `Done. ${applied.applied.length === 1 ? 'One change' : `${applied.applied.length} changes`} applied.`
    : interp.ambiguity.length ? 'I need one thing confirmed before I change anything.'
    : applied.refused.length || interp.cannot.length ? 'Nothing was changed.' : 'I read this as a rule request but found nothing to change.';
  const id = await reply(lines.join('\n'), view(lead, blocks, applied.settings));
  return save({
    classification: 'rule_change', summary: interp.summary, body_text: body.text.slice(0, 2000), settings_version: version, reply_outbox_id: id,
    action_taken: [applied.applied.length ? `applied ${applied.applied.length} change(s)` : '', applied.refused.length || interp.cannot.length ? 'declined some requests' : '', interp.ambiguity.length ? 'asked for clarification' : ''].filter(Boolean).join('; ') || 'no change',
  });
}

/** "Newest wins, and say so": describe anything this email overrides from an earlier email. */
async function supersededNotes(ctx: Ctx, changes: Change[], next: Settings): Promise<string[]> {
  const versions = (await ctx.deps.store.select('settings_versions', { orderBy: ['version', 'asc'] })) as SettingsVersionRow[];
  const notes: string[] = [];
  const lastEmailChange = (pick: (s: Settings) => unknown) => {
    for (let i = versions.length - 1; i > 0; i--) {
      if (versions[i].source !== 'email') continue;
      if (JSON.stringify(pick(versions[i].settings)) !== JSON.stringify(pick(versions[i - 1].settings))) return versions[i];
    }
    return null;
  };
  const when = (v: SettingsVersionRow) => v.created_at.slice(0, 10);
  for (const c of changes) {
    if (c.op === 'set_number') {
      const v = lastEmailChange((s) => (s as unknown as Record<string, unknown>)[c.key]);
      const newVal = (next as unknown as Record<string, unknown>)[c.key];
      if (v && (v.settings as unknown as Record<string, unknown>)[c.key] !== newVal) notes.push(`${c.key}: ${(v.settings as unknown as Record<string, unknown>)[c.key]} (set ${when(v)}) is now ${newVal}`);
    } else if (c.op === 'pause' || c.op === 'resume') {
      const v = lastEmailChange((s) => s.paused);
      if (v && v.settings.paused !== next.paused) notes.push(`${v.settings.paused ? 'Pause' : 'Resume'} from ${when(v)} is now ${next.paused ? 'paused' : 'resumed'}`);
    } else if (c.op === 'allow_sector' || c.op === 'allow_ticker') {
      const list = c.op === 'allow_sector' ? ctx.settings.excludedSectors : ctx.settings.excludedTickers;
      const item = c.op === 'allow_sector' ? c.sector : c.ticker;
      if (list.includes(item)) notes.push(`${item} was excluded earlier and is now allowed`);
    } else if (c.op === 'exclude_sector' || c.op === 'exclude_ticker') {
      const v = lastEmailChange((s) => [s.excludedSectors, s.excludedTickers]);
      void v;
    } else if (c.op === 'report_time') {
      const v = lastEmailChange((s) => s.reportTimeIST);
      if (v && v.settings.reportTimeIST !== next.reportTimeIST) notes.push(`report time ${v.settings.reportTimeIST} IST (set ${when(v)}) is now ${next.reportTimeIST} IST`);
    }
  }
  return notes;
}

async function statusAnswer(ctx: Ctx, view: (lead: string, blocks: ReplyBlock[], settings: Settings, status?: ReplyView['status']) => ReplyView): Promise<{ text: string; view: ReplyView }> {
  const acct = (await ctx.deps.store.get('kv', { key: 'latest_account' }))?.value as { equity: number; cash: number; positions?: { symbol: string; value: number }[] } | undefined;
  const open = await ctx.deps.store.select('positions', { where: { status: 'open' } });
  const status: ReplyView['status'] = acct ? { equity: acct.equity, cash: acct.cash, positions: open.map((p) => ({ symbol: p.symbol, value: acct.positions?.find((x) => x.symbol === p.symbol)?.value ?? null, sellBy: p.sell_by })) } : null;
  const text = [
    'Thanks for your question. Current status:',
    acct ? `- Account value ${usd(acct.equity)}, cash ${usd(acct.cash)}.` : '- No account snapshot yet.',
    `- ${open.length} open position(s)${open.length ? `: ${open.map((p) => p.symbol).join(', ')}` : ''}.`,
    '', 'Rules in force now:', ...describeRules(ctx.settings).map((x) => `- ${x}`),
    '', 'I can only change trading rules by email. For anything else, please contact the owner of this pilot.',
  ].join('\n');
  const lead = acct ? `The account is worth ${usd(acct.equity)}, with ${open.length} open position${open.length === 1 ? '' : 's'}.` : 'There is no account snapshot yet.';
  return { text, view: view(lead, [], ctx.settings, status) };
}

export { loadSettings };
