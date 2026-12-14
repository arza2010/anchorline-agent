import type { ModelClient, ModelRequest, ModelResponse } from '../core/interfaces';
import { ModelError } from '../core/types';
import { httpJson } from './http';

export class OpenRouterModel implements ModelClient {
  constructor(private apiKey: string, private model: string, private timeoutMs = 20_000) {}
  async complete(req: ModelRequest): Promise<ModelResponse> {
    let r;
    try {
      r = await httpJson('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', timeoutMs: this.timeoutMs,
        headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.model, temperature: 0,
          response_format: { type: 'json_object' },
          usage: { include: true },
          messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }],
        }),
      });
    } catch (e) { throw new ModelError('unavailable', `network: ${(e as Error).name}`); }
    if (r.status === 402) throw new ModelError('credits', 'OpenRouter: out of credits');
    if (r.status === 401 || r.status === 403) throw new ModelError('unavailable', `OpenRouter auth failed (HTTP ${r.status})`);
    if (r.status !== 200) throw new ModelError('unavailable', `OpenRouter HTTP ${r.status}`);
    const b = r.body as { choices?: { message?: { content?: string } }[]; model?: string; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } } | null;
    const text = b?.choices?.[0]?.message?.content;
    if (!text) throw new ModelError('bad_output', 'empty model response');
    return { text, model: b?.model ?? this.model, inputTokens: b?.usage?.prompt_tokens ?? 0, outputTokens: b?.usage?.completion_tokens ?? 0, costUsd: b?.usage?.cost ?? 0 };
  }
}
