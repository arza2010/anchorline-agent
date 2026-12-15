import type { ModelClient, ModelRequest, ModelResponse } from '../core/interfaces';
import { ModelError } from '../core/types';
import { httpJson } from './http';

/** Price per token, as OpenRouter lists it for a model. */
export interface TokenPrice { prompt: number; completion: number }

/** What a call cost, from its token counts. Used when the API reports no cost (it returns 0 on some keys). */
export function estimateCost(price: TokenPrice | null, inputTokens: number, outputTokens: number): number {
  if (!price) return 0;
  return Math.round((inputTokens * price.prompt + outputTokens * price.completion) * 1e8) / 1e8;
}

export class OpenRouterModel implements ModelClient {
  private price: TokenPrice | null | undefined;
  constructor(private apiKey: string, private model: string, private timeoutMs = 20_000) {}

  /** The public price list needs no key and carries none of our data. Fetched once, only when a call reports no cost. */
  private async priceOf(): Promise<TokenPrice | null> {
    if (this.price !== undefined) return this.price;
    this.price = null;
    try {
      const r = await httpJson('https://openrouter.ai/api/v1/models', { method: 'GET', timeoutMs: 5_000, headers: {} });
      const list = (r.body as { data?: { id: string; pricing?: { prompt?: string; completion?: string } }[] } | null)?.data ?? [];
      const m = list.find((x) => x.id === this.model);
      const prompt = Number(m?.pricing?.prompt), completion = Number(m?.pricing?.completion);
      if (Number.isFinite(prompt) && Number.isFinite(completion)) this.price = { prompt, completion };
    } catch { /* leave null: the cost then stays 0 rather than guessed */ }
    return this.price;
  }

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
    const inputTokens = b?.usage?.prompt_tokens ?? 0, outputTokens = b?.usage?.completion_tokens ?? 0;
    let costUsd = b?.usage?.cost ?? 0;
    if (!(costUsd > 0) && inputTokens + outputTokens > 0) costUsd = estimateCost(await this.priceOf(), inputTokens, outputTokens);
    return { text, model: b?.model ?? this.model, inputTokens, outputTokens, costUsd };
  }
}
