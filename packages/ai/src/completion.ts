import {
  APP_SERVICE_KEYS,
  type AICompletionLimits,
  type AICompletionRequest,
  type AICompletionService,
} from '@ai-todo/contracts';
import type { Context, Plugin } from '@ai-todo/kernel';

export interface AICompletionProvider {
  limits(): Promise<AICompletionLimits>;
  complete(request: AICompletionRequest): Promise<string>;
}

export type AICompletionProviderSource =
  | AICompletionProvider
  | ((ctx: Context) => AICompletionProvider);

class ProviderCompletionService implements AICompletionService {
  constructor(private readonly provider: AICompletionProvider) {}

  limits(): Promise<AICompletionLimits> {
    return this.provider.limits();
  }

  complete(request: AICompletionRequest): Promise<string> {
    return this.provider.complete(request);
  }
}

export function createAICompletionServicePlugin(
  source: AICompletionProviderSource,
): Plugin<unknown> {
  return {
    name: 'ai-completion-service',
    apply(ctx) {
      const provider = typeof source === 'function' ? source(ctx) : source;
      ctx.provide(
        APP_SERVICE_KEYS.aiCompletion,
        new ProviderCompletionService(provider),
      );
    },
  };
}
