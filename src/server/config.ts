import type { RuntimeEnv } from '../core/interfaces';

const req = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`Missing environment variable ${k}`);
  return v;
};
export const opt = (k: string): string | undefined => process.env[k] || undefined;

/** Safe by default: test mode ON and orders OFF unless explicitly switched the other way. */
export function runtimeEnv(): RuntimeEnv {
  const testMode = process.env.TEST_MODE !== 'false';
  return {
    testMode,
    ordersEnabled: process.env.ORDERS_ENABLED === 'true',
    ownerEmail: req('OWNER_EMAIL'),
    pilotAddress: req('PILOT_ADDRESS'),
    backupSenders: (process.env.BACKUP_SENDERS ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
    reportTo: testMode ? req('OWNER_EMAIL') : req('REPORT_TO'),
    ourAddress: req('GMAIL_USER'),
    modelId: process.env.OPENROUTER_MODEL ?? 'google/gemini-2.5-flash',
    tickBudgetMs: Number(process.env.TICK_BUDGET_MS ?? 45_000),
    tickLockTtlMs: Number(process.env.TICK_LOCK_TTL_MS ?? 120_000),
  };
}
export const flags = () => ({ testMode: process.env.TEST_MODE !== 'false', ordersEnabled: process.env.ORDERS_ENABLED === 'true' });
export const required = req;
