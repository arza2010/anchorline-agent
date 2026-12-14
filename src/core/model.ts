import type { z } from 'zod';
import { ModelError } from './types';
import type { Deps, ModelRequest } from './interfaces';
import { ist } from './time';
import { randomUUID } from 'node:crypto';

export interface ModelStatus { ok: boolean; kind: 'ok' | 'credits' | 'unavailable' | 'bad_output'; message: string; at: string }

export async function setModelStatus(deps: Deps, st: ModelStatus) { await deps.store.upsert('kv', { key: 'model_status', value: st }); }
export async function getModelStatus(deps: Deps): Promise<ModelStatus | null> { return ((await deps.store.get('kv', { key: 'model_status' }))?.value as ModelStatus) ?? null; }

function extractJson(text: string): unknown {
  const t = text.trim();
  if (!t) throw new ModelError('bad_output', 'empty reply');
  const fenced = t.match(/^```(?:json)?\s*([\s\S]*?)```$/);
  return JSON.parse(fenced ? fenced[1] : t);
}

/** Calls the model, validates JSON against a schema. Retries twice (3 attempts); every attempt's cost is logged. */
export async function callModelJson<S extends z.ZodTypeAny>(deps: Deps, req: ModelRequest, schema: S, attempts = 3): Promise<z.infer<S>> {
  let last: Error = new Error('no attempt');
  for (let i = 0; i < attempts; i++) {
    const now = deps.clock.now();
    try {
      const res = await deps.model.complete(req);
      await deps.store.insert('model_costs', { id: randomUUID(), at: now.toISOString(), day: ist(now).date, purpose: req.purpose, model: res.model, input_tokens: res.inputTokens, output_tokens: res.outputTokens, cost_usd: res.costUsd, ok: true });
      let parsed: unknown;
      try { parsed = extractJson(res.text); } catch (e) { throw e instanceof ModelError ? e : new ModelError('bad_output', `not JSON: ${(e as Error).message}`); }
      const v = schema.safeParse(parsed);
      if (!v.success) throw new ModelError('bad_output', `schema mismatch: ${v.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ').slice(0, 300)}`);
      await setModelStatus(deps, { ok: true, kind: 'ok', message: 'ok', at: now.toISOString() });
      return v.data;
    } catch (e) {
      last = e as Error;
      const kind = e instanceof ModelError ? e.kind : 'unavailable';
      await setModelStatus(deps, { ok: false, kind, message: last.message.slice(0, 200), at: now.toISOString() });
      if (kind === 'credits') throw e; // retrying cannot help
    }
  }
  throw last instanceof ModelError ? last : new ModelError('unavailable', last.message);
}
