import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import type { Mailbox, OutMail, RawMail } from '../core/interfaces';

export interface Cursors { get(folder: string): Promise<number>; set(folder: string, uid: number): Promise<void> }

const FOLDERS: { name: string; tag: RawMail['folder'] }[] = [{ name: 'INBOX', tag: 'INBOX' }, { name: '[Gmail]/Spam', tag: 'SPAM' }];
const SENT = '[Gmail]/Sent Mail';

/**
 * Gmail over IMAP (read) and SMTP (send) with an app password.
 * Server-side prefilter: only mail from the pilot address or mentioning the pilot is downloaded at all.
 * Not yet exercised against a real mailbox.
 */
export class GmailMailbox implements Mailbox {
  constructor(private user: string, private appPassword: string, private senders: string[], private cursors: Cursors, private keywords = ['anchorline', 'squad_1', 'squad 1', 'paper trading']) {}
  private client() { return new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user: this.user, pass: this.appPassword }, logger: false }); }

  async fetchNew(): Promise<RawMail[]> {
    const c = this.client();
    const out: RawMail[] = [];
    await c.connect();
    try {
      for (const f of FOLDERS) {
        let lock;
        try { lock = await c.getMailboxLock(f.name); } catch { continue; }
        try {
          const status = c.mailbox && typeof c.mailbox === 'object' ? c.mailbox.uidNext : 0;
          const cursor = await this.cursors.get(f.name);
          if (cursor === 0 && status > 1) { await this.cursors.set(f.name, status - 1); continue; } // first run: ignore old history, start from now
          const found = await c.search({ uid: `${cursor + 1}:*`, or: [...this.senders.map((a) => ({ from: a })), ...this.keywords.map((k) => ({ body: k }))] }, { uid: true });
          const uids = (found || []).filter((u) => u > cursor).sort((a, b) => a - b).slice(0, 50);
          for (const uid of uids) {
            const msg = await c.fetchOne(String(uid), { source: true }, { uid: true });
            if (!msg || !msg.source) continue;
            const p = await simpleParser(msg.source);
            const headers: Record<string, string[]> = {};
            for (const h of p.headerLines) {
              const k = h.key.toLowerCase();
              (headers[k] ??= []).push(h.line.slice(h.key.length + 1).replace(/\r?\n\s+/g, ' ').trim());
            }
            out.push({
              messageId: p.messageId ?? `<uid-${f.tag}-${uid}>`, folder: f.tag, fromName: p.from?.value[0]?.name ?? '', fromAddress: p.from?.value[0]?.address ?? '',
              headers, subject: p.subject ?? '', date: (p.date ?? new Date()).toISOString(), text: p.text ?? null, html: typeof p.html === 'string' ? p.html : null,
              attachments: p.attachments.map((a) => ({ filename: a.filename ?? '', contentType: a.contentType, size: a.size })),
              inReplyTo: p.inReplyTo ?? null,
            });
          }
          // Advance past everything seen in this folder, including mail the prefilter skipped.
          const top = Math.max(cursor, ...(uids.length ? [uids[uids.length - 1]] : []), status ? status - 1 : 0);
          if (uids.length < 50) await this.cursors.set(f.name, top);
          else await this.cursors.set(f.name, uids[uids.length - 1]);
        } finally { lock.release(); }
      }
    } finally { await c.logout().catch(() => undefined); }
    return out;
  }

  async send(mail: OutMail): Promise<void> {
    const t = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: this.user, pass: this.appPassword } });
    await t.sendMail({
      from: this.user, to: mail.to, subject: mail.subject, text: mail.text, ...(mail.html ? { html: mail.html } : {}), messageId: mail.messageId, inReplyTo: mail.inReplyTo ?? undefined,
      headers: { 'X-Anchorline': '1', 'Auto-Submitted': 'auto-generated' },
    });
  }

  async wasSent(messageId: string): Promise<boolean> {
    const c = this.client();
    await c.connect();
    try {
      const lock = await c.getMailboxLock(SENT);
      try { const r = await c.search({ header: { 'message-id': messageId } }, { uid: true }); return !!r && r.length > 0; } finally { lock.release(); }
    } finally { await c.logout().catch(() => undefined); }
  }
}
