/** Isolated Pi integration probe. Never opens the application database. */
import { Agent } from '@earendil-works/pi-agent-core';
import { createModels, createProvider, Type, type Model } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';

const baseUrl = process.env.PI_BASE_URL;
const modelId = process.env.PI_MODEL;
if (!baseUrl || !modelId) throw new Error('Set PI_BASE_URL and PI_MODEL; optionally PI_API_KEY.');
const model: Model<'openai-completions'> = {
  id: modelId, name: modelId, api: 'openai-completions', provider: 'probe',
  baseUrl, reasoning: false, input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 32000, maxTokens: 2048,
};
const models = createModels();
models.setProvider(createProvider({
  id: 'probe', name: 'Probe', baseUrl, models: [model],
  auth: { apiKey: { name: 'Probe', resolve: async () => ({ auth: { apiKey: process.env.PI_API_KEY } }) } },
  api: openAICompletionsApi(),
}));
const agent = new Agent({
  initialState: {
    model,
    systemPrompt: 'You are an integration probe. Call probe_echo with the user text, then report the result. You have no access to real tasks or files.',
    tools: [{
      name: 'probe_echo', label: 'Echo', description: 'Return the supplied text.',
      parameters: Type.Object({ text: Type.String() }),
      execute: async (_id, args) => {
        if (!args || typeof args !== 'object' || !('text' in args) || typeof args.text !== 'string') throw new Error('Invalid echo arguments');
        return { content: [{ type: 'text' as const, text: args.text }], details: {} };
      },
    }],
  },
  streamFn: models.streamSimple.bind(models),
});
let toolCompleted = false;
const off = agent.subscribe(event => {
  if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
    process.stdout.write(event.assistantMessageEvent.delta);
  }
  if (event.type === 'tool_execution_end') toolCompleted = true;
});
const abort = () => agent.abort();
process.once('SIGINT', abort);
const timeout = setTimeout(abort, 60000);
try {
  await agent.prompt(process.argv.slice(2).join(' ') || 'Pi integration works');
  if (!toolCompleted) throw new Error('Probe failed: model did not finish a tool call.');
  process.stdout.write('\nPi model + tool execution probe passed.\n');
} finally {
  clearTimeout(timeout);
  process.removeListener('SIGINT', abort);
  off();
}
