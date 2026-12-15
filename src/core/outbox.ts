import type { Deps } from './interfaces';
import type { Ctx } from './ctx';

const hostOf = (addr: string) => addr.split('@')[1] ?? 'anchorline.local';

/** Test mode sends EVERYTHING to the owner, never to squad_1. */
export function routeRecipient(deps: Deps, wanted: string): string {
  return deps.env.testMode ? deps.env.ownerEmail : wanted;
}

/**
 * An HTML version is stored in the same `body` column, after this marker, so the table needs no new column.
 * The text before the marker is the plain-text version every client can read.
 */
export const HTML_MARK = '\n<!--anchorline-html-->\n';
export const splitBody = (stored: string): { text: string; html: string | null } => {
  const i = stored.indexOf(HTML_MARK);
  return i < 0 ? { text: stored, html: null } : { text: stored.slice(0, i), html: stored.slice(i + HTML_MARK.length) };
};

/** Idempotent: the same id never queues twice. */
export async function queueMail(deps: Deps, m: { id: string; kind: 'report' | 'reply' | 'alert'; to: string; subject: string; body: string; html?: string; inReplyTo?: string | null }): Promise<{ queued: boolean; id: string }> {
  const to = routeRecipient(deps, m.to);
  const subject = deps.env.testMode ? `[TEST] ${m.subject}` : m.subject;
  const r = await deps.store.insert('outbox', {
    id: m.id, kind: m.kind, to_addr: to, subject, body: m.html ? `${m.body}${HTML_MARK}${m.html}` : m.body, status: 'pending', attempts: 0, last_error: null,
    message_id: `<${m.id.replace(/[^A-Za-z0-9._-]/g, '_')}@${hostOf(deps.env.ourAddress)}>`, in_reply_to: m.inReplyTo ?? null,
    created_at: deps.clock.now().toISOString(), sent_at: null,
  });
  return { queued: r.inserted, id: m.id };
}

/** Sends pending mail. A row stuck in "sending" (crash after SMTP, before we marked it) is checked against the Sent folder, never blindly resent. */
export async function flushOutbox(ctx: Ctx): Promise<{ sent: number; failed: number }> {
  const { deps } = ctx;
  let sent = 0, failed = 0;
  const rows = (await deps.store.select('outbox', { orderBy: ['created_at', 'asc'] })).filter((r) => r.status !== 'sent');
  for (const row of rows) {
    if (ctx.deadline.expired(5_000)) break;
    try {
      if (row.status === 'sending' && (await deps.mail.wasSent(row.message_id))) {
        await deps.store.update('outbox', { id: row.id }, { status: 'sent', sent_at: deps.clock.now().toISOString(), last_error: null });
        sent++; continue;
      }
    } catch { failed++; continue; } // cannot verify: wait rather than risk a duplicate
    await deps.store.update('outbox', { id: row.id }, { status: 'sending', attempts: row.attempts + 1 });
    try {
      const { text, html } = splitBody(row.body);
      await deps.mail.send({ messageId: row.message_id, to: row.to_addr, subject: row.subject, text, ...(html ? { html } : {}), inReplyTo: row.in_reply_to });
    } catch (e) {
      await deps.store.update('outbox', { id: row.id }, { status: 'pending', last_error: (e as Error).message.slice(0, 200) });
      failed++;
      continue;
    }
    sent++;
    // The mail is out. If this write fails the row stays "sending", and the next tick finds the message in the Sent folder
    // instead of sending it again.
    try { await deps.store.update('outbox', { id: row.id }, { status: 'sent', sent_at: deps.clock.now().toISOString(), last_error: null }); } catch { /* verified via wasSent next tick */ }
  }
  return { sent, failed };
}
