import { timingSafeEqual } from 'node:crypto';
import { runTick } from '../../../core/tick';
import { buildDeps } from '../../../server/deps';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function authorised(req: Request): boolean {
  const want = process.env.TICK_SECRET;
  if (!want || want.length < 24) return false; // refuse to run with a missing or weak secret
  // GitHub Actions and curl send a bearer token; the Supabase cron job sends x-tick-secret.
  const got = req.headers.get('x-tick-secret') ?? req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(req: Request): Promise<Response> {
  if (!authorised(req)) return new Response('unauthorised', { status: 401 });
  try {
    const res = await runTick(buildDeps());
    return Response.json({ ok: res.ok, skipped: res.skipped ?? null, refused: res.refused ?? null, errors: res.errors.length, durationMs: res.durationMs });
  } catch (e) {
    console.error('tick failed:', (e as Error).message);
    return Response.json({ ok: false, error: 'tick failed' }, { status: 500 });
  }
}
export const POST = handle;
export const GET = handle; // some schedulers can only GET
