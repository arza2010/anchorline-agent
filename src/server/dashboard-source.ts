import { buildDashboard, type DashboardData } from '../core/dashboard';
import { flags } from './config';
import { getStore } from './deps';

export interface Loaded { data: DashboardData | null; error: string | null }

/** Loads dashboard data. In production this ONLY reads the real database; demo states exist for local development and screenshots. */
export async function loadDashboard(demo?: string | null): Promise<Loaded> {
  if (demo && process.env.NODE_ENV !== 'production') {
    const { demoDashboard } = await import('../testing/demo');
    if (demo === 'slow') await new Promise((r) => setTimeout(r, 3500));
    const data = await demoDashboard(demo);
    return data ? { data, error: null } : { data: null, error: 'Demo: simulated load failure.' };
  }
  try {
    return { data: await buildDashboard(getStore(), new Date(), flags()), error: null };
  } catch (e) {
    console.error('dashboard load failed:', (e as Error).message);
    return { data: null, error: 'The latest numbers could not be loaded.' };
  }
}
