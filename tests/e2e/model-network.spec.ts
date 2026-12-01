import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { launchApp, openAiPane } from './helpers';

test('model API can use a non-loopback network address independently of the tool sandbox', async () => {
  test.setTimeout(90000);
  const modelServer = createServer(async (request, response) => {
    if (request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ data: [] }));
      return;
    }
    for await (const _chunk of request) {
      // Drain the request before replying.
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const frame = (delta: unknown, finishReason: string | null) =>
      `data: ${JSON.stringify({
        id: 'network-endpoint',
        object: 'chat.completion.chunk',
        model: 'network-endpoint',
        created: 1,
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      })}\n\n`;
    response.write(frame({ role: 'assistant', content: 'MODEL_NETWORK_OK' }, null));
    response.write(frame({}, 'stop'));
    response.end('data: [DONE]\n\n');
  });
  await new Promise<void>((resolve) => modelServer.listen(0, resolve));
  const port = (modelServer.address() as { port: number }).port;
  const baseUrl = `http://${hostname()}:${port}/v1`;
  const h = await launchApp({ compactWindow: { enabled: false } });
  try {
    await openAiPane(h.win);
    await expect(h.win.getByRole('button', { name: '新建对话', exact: true })).toBeEnabled({
      timeout: 30000,
    });
    const result = await h.win.evaluate(async (baseUrl) => {
      const sandbox = await window.todoList.settings.set({
        shellExecutionMode: 'sandbox',
        sandboxNetworkMode: 'offline',
      });
      if (!sandbox.ok) throw new Error(sandbox.message);
      const configured = await window.todoList.settings.set({
        provider: 'custom',
        customProviderId: 'network-endpoint',
        customProviders: [
          {
            id: 'network-endpoint',
            name: 'Network endpoint',
            protocol: 'openai',
            baseUrl,
            apiKey: 'test',
            model: 'network-endpoint',
          },
        ],
      });
      if (!configured.ok) throw new Error(configured.message);
      const conversation = await window.todoList.conversation.create({ title: '模型网络端点验证' });
      if (!conversation.ok) throw new Error(conversation.message);
      const health = await window.todoList.ai.health();
      const asked = await window.todoList.ai.ask({
        conversationId: conversation.data.conversation.id,
        prompt: '只回复 MODEL_NETWORK_OK。',
      });
      const settings = await window.todoList.settings.get();
      return {
        health,
        asked,
        sandbox: settings.ok
          ? {
              execution: settings.data.shellExecutionMode,
              network: settings.data.sandboxNetworkMode,
            }
          : null,
      };
    }, baseUrl);
    expect(result.health.ok && result.health.data.ok, JSON.stringify(result.health)).toBe(true);
    expect(result.asked.ok && result.asked.data.content, JSON.stringify(result.asked)).toContain(
      'MODEL_NETWORK_OK',
    );
    expect(result.sandbox).toEqual({ execution: 'sandbox', network: 'offline' });
  } finally {
    await h.app.close();
    modelServer.closeAllConnections();
    await new Promise<void>((resolve) => modelServer.close(() => resolve()));
  }
});
