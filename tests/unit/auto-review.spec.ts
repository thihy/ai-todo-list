import { afterEach, beforeEach, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { reviewAutoTool } from '../../packages/desktop/app/main/ai/auto-review';
let server: Server, endpoint: { protocol: 'openai'; baseUrl: string; model: string; apiKey: string };
let response = '', status = 200;
beforeEach(async () => {
  response = ''; status = 200;
  server = createServer(async (req, res) => {
    for await (const _chunk of req) { /* drain */ }
    if (status !== 200) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end('{"error":{"message":"unavailable"}}'); return; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ id: 'review', model: 'test', choices: [{ index: 0, delta: { role: 'assistant', content: response }, finish_reason: null }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ id: 'review', model: 'test', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 11, completion_tokens: 5, total_tokens: 16 } })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  endpoint = { protocol: 'openai', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, model: 'test', apiKey: 'test' };
});
afterEach(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
const review = (signal = new AbortController().signal) => reviewAutoTool({ endpoint, userAgent: 'TodoList', intent: '查看工作区', workspace: process.cwd(), name: 'pwsh', args: { command: 'Get-ChildItem' }, signal });
it.each(['allow', 'ask', 'deny'] as const)('uses a strict %s decision and reports model usage', async decision => {
  response = JSON.stringify({ decision, reason: '实际操作判断' });
  expect(await review()).toMatchObject({ decision, tokensIn: 11, tokensOut: 5 });
});
it('falls back to manual approval on malformed output and authentication failure', async () => {
  response = 'not json'; expect((await review()).decision).toBe('ask');
  response = '{"decision":["allow"],"reason":"invalid type"}'; expect((await review()).decision).toBe('ask');
  status = 401; expect((await review()).decision).toBe('ask');
});
it('preserves cancellation instead of converting it into approval', async () => {
  const controller = new AbortController(); controller.abort(new Error('user stopped'));
  await expect(review(controller.signal)).rejects.toThrow('user stopped');
});
