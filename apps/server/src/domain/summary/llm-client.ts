export interface CompleteLlmClientRequest {
  system: string;
  user: string;
}

export type CompleteLlmClientResponse =
  /** `cutOff`: the model stopped at its length limit. */
  | { kind: 'ANSWER'; text: string; cutOff: boolean }
  | { kind: 'RATE_LIMITED'; retryAfterSeconds: number | null }
  /** A timeout, a connection error, an error status other than 429 or a body that is not an answer. */
  | { kind: 'FAILED' };

/** The configured OpenAI-compatible endpoint. */
export interface LlmClient {
  /** Never throws: every way a call can end is an answer. */
  complete(req: CompleteLlmClientRequest): Promise<CompleteLlmClientResponse>;
}

export const LLM_CLIENT = Symbol('LlmClient');
