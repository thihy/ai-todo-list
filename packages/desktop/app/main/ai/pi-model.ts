import { createModels, createProvider, type Model, type Api, type Context, type SimpleStreamOptions } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy';
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy';
import type { ResolvedEndpoint } from './endpoints';
import { parseModelEndpoint } from '../../shared/network-policy';
import { withModelEndpoint } from '../security/model-network';
import { resolveModelTokenLimits } from '../../shared/model-token-limits';

/** Uses only explicit application credentials; no ambient provider discovery. */
export function createPiModel(endpoint: ResolvedEndpoint, userAgent: string) {
  parseModelEndpoint(endpoint.baseUrl);
  const api = endpoint.protocol === 'anthropic' ? anthropicMessagesApi()
    : endpoint.protocol === 'openresponses' ? openAIResponsesApi() : openAICompletionsApi();
  const model: Model<Api> = {
    id: endpoint.model, name: endpoint.model, provider: 'todo-list',
    api: endpoint.protocol === 'anthropic' ? 'anthropic-messages' : endpoint.protocol === 'openresponses' ? 'openai-responses' : 'openai-completions', baseUrl: endpoint.baseUrl,
    reasoning: /reasoner|thinking|^o[134]/i.test(endpoint.model), input: endpoint.supportsImageInput ? ['text', 'image'] : ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ...resolveModelTokenLimits(endpoint),
  };
  const models = createModels();
  models.setProvider(createProvider({
    id: 'todo-list', name: 'AI待办', baseUrl: endpoint.baseUrl, models: [model], api,
    auth: { apiKey: { name: 'Application settings', resolve: async () => ({ auth: { apiKey: endpoint.apiKey } }) } },
  }));
  return {
    model,
    streamFn: (selected: Model<Api>, context: Context, options?: SimpleStreamOptions) => withModelEndpoint(endpoint.baseUrl, () => models.streamSimple(selected, context, {
      ...options,
      transformHeaders: headers => userAgent ? { ...headers, 'User-Agent': userAgent } : headers,
    })),
  };
}
