import type { AIAbortSignal } from './ai-contributions.js';

export interface AICompletionLimits {
  readonly contextWindow: number;
  readonly maxTokens: number;
}

export interface AICompletionRequest {
  readonly systemPrompt: string;
  readonly userContent: string;
  readonly maxTokens: number;
  readonly signal: AIAbortSignal;
}

/**
 * Feature packages use this narrow completion seam when their AI action needs
 * a model but must not depend on Pi, a provider SDK, or endpoint credentials.
 */
export interface AICompletionService {
  limits(signal?: AIAbortSignal): Promise<AICompletionLimits>;
  complete(request: AICompletionRequest): Promise<string>;
}
