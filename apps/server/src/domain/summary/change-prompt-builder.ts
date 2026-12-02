import type { Listing } from '@competitor-pulse/contracts';

export interface BuildChangePromptBuilderRequest {
  /** What the poll is compared with; null when the competitor was not listed. */
  before: Listing | null;
  /** The changed poll's listing. */
  after: Listing | null;
}

export interface BuildChangePromptBuilderResponse {
  system: string;
  user: string;
}

/** Turns a change into the messages of one LLM call: the changed fields first, long ones cut to their changed part. */
export interface ChangePromptBuilder {
  build(req: BuildChangePromptBuilderRequest): BuildChangePromptBuilderResponse;
}

export const CHANGE_PROMPT_BUILDER = Symbol('ChangePromptBuilder');
