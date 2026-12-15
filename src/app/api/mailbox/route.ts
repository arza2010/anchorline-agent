import { MAIL_TEMPLATES, templateById } from '../../../core/mailTemplates';

export const dynamic = 'force-dynamic';

/**
 * Hands the agent's mailbox address to someone who pressed a button, so the address is never in the page itself.
 * ?t=<template id> returns a mailto link with that template filled in; no t returns just the address.
 */
export async function GET(req: Request): Promise<Response> {
  const address = process.env.GMAIL_USER;
  if (!address) return Response.json({ error: 'The mailbox is not set up.' }, { status: 503 });
  const id = new URL(req.url).searchParams.get('t');
  if (!id) return Response.json({ address }, { headers: { 'cache-control': 'no-store' } });
  const t = templateById(id);
  if (!t) return Response.json({ error: 'Unknown message.', known: MAIL_TEMPLATES.map((x) => x.id) }, { status: 404 });
  const href = `mailto:${address}?subject=${encodeURIComponent(t.subject)}&body=${encodeURIComponent(t.body)}`;
  return Response.json({ href }, { headers: { 'cache-control': 'no-store' } });
}
