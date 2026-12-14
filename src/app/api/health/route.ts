import { getStore } from '../../../server/deps';

export const dynamic = 'force-dynamic';

/** Public, no secrets: only says whether ticks are succeeding. Returns 503 when the last success is too old. */
export async function GET(): Promise<Response> {
  try {
    const runs = await getStore().select('tick_runs', { orderBy: ['started_at', 'desc'], limit: 50 });
    const lastOk = runs.find((r) => r.ok);
    const ageMin = lastOk ? Math.round((Date.now() - new Date(lastOk.started_at).getTime()) / 60000) : null;
    const healthy = ageMin !== null && ageMin <= 45;
    return Response.json({ healthy, minutesSinceLastSuccess: ageMin }, { status: healthy ? 200 : 503 });
  } catch {
    return Response.json({ healthy: false, minutesSinceLastSuccess: null }, { status: 503 });
  }
}
