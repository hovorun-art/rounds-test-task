import { z } from 'zod';
import type { CompleteLlmClientRequest, CompleteLlmClientResponse, LlmClient } from '../../domain/summary/llm-client.js';

export interface OpenAiCompatibleLlmClientParams {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutSeconds: number;
}

const CompletionSchema = z.object({
  choices: z
    .array(z.object({ message: z.object({ content: z.string().nullable() }), finish_reason: z.string().nullish() }))
    .min(1),
});

/** Asks the configured OpenAI-compatible endpoint for one chat completion and sorts every way the call can end. */
export class OpenAiCompatibleLlmClient implements LlmClient {
  constructor(private readonly p: OpenAiCompatibleLlmClientParams) {}

  async complete(req: CompleteLlmClientRequest): Promise<CompleteLlmClientResponse> {
    try {
      const response = await fetch(`${this.p.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.p.apiKey}` },
        body: JSON.stringify({
          model: this.p.model,
          messages: [
            { role: 'system', content: req.system },
            { role: 'user', content: req.user },
          ],
        }),
        signal: AbortSignal.timeout(this.p.timeoutSeconds * 1000),
      });
      if (response.status === 429) {
        return { kind: 'RATE_LIMITED', retryAfterSeconds: this.readRetryAfter(response) };
      }
      if (response.status !== 200) {
        return { kind: 'FAILED' };
      }
      return this.readAnswer(await response.text());
    } catch {
      return { kind: 'FAILED' };
    }
  }

  private readRetryAfter(response: Response): number | null {
    const seconds = Number(response.headers.get('retry-after'));
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  }

  private readAnswer(body: string): CompleteLlmClientResponse {
    try {
      const completion = CompletionSchema.safeParse(JSON.parse(body));
      if (completion.success) {
        const [choice] = completion.data.choices;
        return { kind: 'ANSWER', text: choice!.message.content ?? '', cutOff: choice!.finish_reason === 'length' };
      }
    } catch {
      // not JSON: failed below
    }
    return { kind: 'FAILED' };
  }
}
