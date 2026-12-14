import type { Deps } from './interfaces';
import { queueMail } from './outbox';

/** One alert per key. The key decides how often the owner is emailed (e.g. include the date for once-a-day). */
export async function raiseAlert(deps: Deps, key: string, kind: string, message: string): Promise<void> {
  const r = await deps.store.insert('alerts', { key, kind, message, created_at: deps.clock.now().toISOString(), emailed: false });
  if (!r.inserted) return;
  await queueMail(deps, { id: `alert-${key}`, kind: 'alert', to: deps.env.ownerEmail, subject: `Anchorline alert: ${kind}`, body: `${message}\n\nThis is an automatic alert from the Anchorline agent.` });
  await deps.store.update('alerts', { key }, { emailed: true });
}
