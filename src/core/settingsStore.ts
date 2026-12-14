import { randomUUID } from 'node:crypto';
import type { Store } from './interfaces';
import { DEFAULT_SETTINGS, type Settings } from './settings';

export async function loadSettings(store: Store, nowIso: string): Promise<{ settings: Settings; version: number }> {
  const rows = await store.select('settings_versions', { orderBy: ['version', 'desc'], limit: 1 });
  if (rows.length) return { settings: { ...structuredClone(DEFAULT_SETTINGS), ...rows[0].settings }, version: rows[0].version };
  const row = { id: randomUUID(), version: 1, settings: structuredClone(DEFAULT_SETTINGS), source: 'default' as const, email_message_id: null, original_text: null, summary: 'Initial settings', created_at: nowIso };
  await store.insert('settings_versions', row);
  return { settings: row.settings, version: 1 };
}

export async function saveSettings(store: Store, settings: Settings, meta: { source: 'email' | 'system'; messageId: string | null; originalText: string | null; summary: string; nowIso: string }): Promise<number> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = await store.select('settings_versions', { orderBy: ['version', 'desc'], limit: 1 });
    const version = (cur[0]?.version ?? 0) + 1;
    const r = await store.insert('settings_versions', { id: randomUUID(), version, settings, source: meta.source, email_message_id: meta.messageId, original_text: meta.originalText, summary: meta.summary, created_at: meta.nowIso });
    if (r.inserted) return version;
  }
  throw new Error('could not save settings version');
}
