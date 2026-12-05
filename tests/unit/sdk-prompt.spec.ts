import { expect, it, vi } from 'vitest';
import type { AgentSession, AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSdkPrompt, COMPACTION_FAILED } from '../../packages/desktop/app/main/ai/sdk-prompt';
import { createSdkSession } from '../../packages/desktop/app/main/ai/sdk-session';
import { piHistoryEvents, TOOL_CALL_TITLE_ENTRY } from '../../packages/desktop/app/main/ai/pi-events';
import { foldHistory } from '../../packages/desktop/app/main/ai/runtime';

const usage = { input: 124651, output: 1, cacheRead: 182, cacheWrite: 0, totalTokens: 124834, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
function assistant(stopReason: 'stop' | 'length' | 'error', text = ''): AgentSessionEvent {
  return { type: 'message_end', message: { role: 'assistant', api: 'openai-completions', provider: 'todo-list', model: 'test', content: text ? [{ type: 'text', text }] : [], usage, stopReason, timestamp: Date.now() } };
}
function fakeSession(events: AgentSessionEvent[], labels: Record<string, string> = {}) {
  let listener: (event: AgentSessionEvent) => void;
  const off = vi.fn();
  const session = {
    sessionManager: { appendCustomEntry: vi.fn() },
    agent: { streamFunction: vi.fn() },
    settingsManager: { getCompactionSettings: () => ({ enabled: true, reserveTokens: 20000 }) },
    getContextUsage: vi.fn(),
    compact: vi.fn(),
    getToolDefinition: (name: string) => labels[name] ? { label: labels[name] } : undefined,
    subscribe: (callback: typeof listener) => { listener = callback; return off; },
    prompt: async () => { events.forEach(event => listener(event)); },
    abort: vi.fn(async () => {}),
  } as unknown as AgentSession;
  return { session, off };
}

it('uses Pi compaction before sending a prompt that crosses the reserve', async () => {
  const { session } = fakeSession([assistant('stop', 'OK')]);
  vi.mocked(session.getContextUsage).mockReturnValue({ tokens: 107999, contextWindow: 128000, percent: 84 });
  const prompt = 'x'.repeat(40);
  const send = vi.spyOn(session, 'prompt');
  vi.mocked(session.compact).mockRejectedValue(new Error('Nothing to compact'));
  await expect(runSdkPrompt(session, prompt, new AbortController().signal, () => {})).resolves.toMatchObject({ content: 'OK' });
  expect(vi.mocked(session.compact).mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]);
  expect(send).toHaveBeenCalledWith(prompt);
});

it('forwards steering queue updates and delivery in order', async () => {
  const userMessage = (content: string): AgentSessionEvent => ({
    type: 'message_start', message: { role: 'user', content, timestamp: 1 },
  });
  const { session } = fakeSession([
    userMessage('开始'),
    { type: 'queue_update', steering: ['调整方向'], followUp: [] },
    { type: 'queue_update', steering: [], followUp: [] },
    userMessage('调整方向'),
    assistant('stop', '已调整'),
  ]);
  const onEvent = vi.fn();
  await runSdkPrompt(session, '开始', new AbortController().signal, onEvent);
  expect(onEvent.mock.calls.map(([event]) => event).filter(event => event.type.startsWith('user/steering'))).toEqual([
    { type: 'user/steering-queue', data: { messages: ['调整方向'] } },
    { type: 'user/steering-queue', data: { messages: [] } },
    { type: 'user/steering', data: { text: '调整方向' } },
  ]);
});

it('reports unresolved automation tool failures while preserving normal chat and successful retries', async () => {
  const failed = { type: 'tool_execution_end', toolCallId: 'failed', toolName: 'pwsh', isError: true, result: { content: [{ type: 'text', text: '实际命令失败' }] } } as AgentSessionEvent;
  const recovered = { type: 'tool_execution_end', toolCallId: 'retry', toolName: 'pwsh', isError: false, result: { content: [{ type: 'text', text: '执行成功' }] } } as AgentSessionEvent;
  await expect(runSdkPrompt(fakeSession([failed, assistant('stop', '已处理')]).session, '执行', new AbortController().signal, () => {}, true)).rejects.toThrow('实际命令失败');
  await expect(runSdkPrompt(fakeSession([failed, assistant('stop', '说明错误')]).session, '聊天', new AbortController().signal, () => {})).resolves.toMatchObject({ content: '说明错误' });
  await expect(runSdkPrompt(fakeSession([failed, recovered, assistant('stop', '重试成功')]).session, '执行', new AbortController().signal, () => {}, true)).resolves.toMatchObject({ content: '重试成功' });
});

it('rejects empty successful responses and length stops instead of reporting success', async () => {
  for (const reason of ['stop', 'length'] as const) {
    const { session, off } = fakeSession([assistant(reason)]);
    await expect(runSdkPrompt(session, '继续', new AbortController().signal, () => {})).rejects.toThrow(reason === 'length' ? '长度限制' : '未返回回复内容');
    expect(off).toHaveBeenCalledOnce();
    const event = assistant(reason) as Extract<AgentSessionEvent, { type: 'message_end' }>;
    expect(foldHistory(piHistoryEvents([event.message]))).toEqual([expect.objectContaining({ type: 'assistant', text: '', error: expect.stringContaining(reason === 'length' ? '长度限制' : '未返回回复内容') })]);
  }
});

it('accepts a successful native recovery and preserves partial output on failure', async () => {
  const { session } = fakeSession([assistant('length'), assistant('stop', '恢复后的回复')]);
  await expect(runSdkPrompt(session, '继续', new AbortController().signal, () => {})).resolves.toMatchObject({ content: '恢复后的回复' });
  const partial = fakeSession([assistant('length', '未完成的回复')]);
  await expect(runSdkPrompt(partial.session, '继续', new AbortController().signal, () => {})).rejects.toThrow('回复未完成');
});

it('leaves compaction scheduling and the stream function to Pi', async () => {
  const events: AgentSessionEvent[] = [
    { type: 'compaction_start', reason: 'threshold' },
    { type: 'compaction_end', reason: 'threshold', result: undefined, aborted: false, willRetry: false },
    assistant('stop', 'Pi 完成回复'),
    { type: 'compaction_end', reason: 'threshold', result: undefined, aborted: false, willRetry: false },
    { type: 'compaction_start', reason: 'threshold' },
  ];
  const { session } = fakeSession(events);
  const stream = session.agent.streamFunction;
  await expect(runSdkPrompt(session, '继续', new AbortController().signal, () => {})).resolves.toMatchObject({ content: 'Pi 完成回复' });
  expect(session.agent.streamFunction).toBe(stream);
  expect(session.abort).not.toHaveBeenCalled();
});

it('carries a registered MCP label into the live event and session history metadata', async () => {
  const name = 'mcp__office__slides_edit_presentation';
  const title = '编辑当前 PPT 演示文稿';
  const events = [
    {
      type: 'tool_execution_start',
      toolCallId: 'office-1',
      toolName: name,
      args: { session: 'ppt-1' },
    },
    {
      type: 'tool_execution_end',
      toolCallId: 'office-1',
      toolName: name,
      isError: false,
      result: { content: [{ type: 'text', text: 'ok' }] },
    },
    assistant('stop', '已编辑'),
  ] as AgentSessionEvent[];
  const { session } = fakeSession(events, { [name]: title });
  const emitted: unknown[] = [];

  await runSdkPrompt(session, '编辑 PPT', new AbortController().signal, event => emitted.push(event));

  expect(emitted).toContainEqual({
    type: 'tool/call',
    data: {
      callId: 'office-1',
      name,
      toolTitle: title,
      arguments: JSON.stringify({ session: 'ppt-1' }),
    },
  });
  expect(session.sessionManager.appendCustomEntry).toHaveBeenCalledWith(
    TOOL_CALL_TITLE_ENTRY,
    { callId: 'office-1', title },
  );
});

it('does not invalidate a successful reply when native post-run threshold compaction fails', async () => {
  const { session } = fakeSession([assistant('stop', '任务已完成'),
    { type: 'compaction_start', reason: 'threshold' },
    { type: 'compaction_end', reason: 'threshold', result: undefined, aborted: false, willRetry: false, errorMessage: 'Local summary failure' },
  ]);
  await expect(runSdkPrompt(session, '继续', new AbortController().signal, () => {})).resolves.toMatchObject({ content: '任务已完成' });
  expect(session.abort).not.toHaveBeenCalled();
});

it('surfaces native compaction failure while retaining Pi recovery and its summary prompt', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sdk-compact-failure-'));
  let requests = 0;
  const server = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    expect(body).not.toContain('under 800 words');
    requests++;
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(`data: ${JSON.stringify({ id: 'test', model: 'test', choices: [{ index: 0, delta: {}, finish_reason: 'length' }], usage: { prompt_tokens: 124833, completion_tokens: 1, total_tokens: 124834 } })}\n\n`);
    response.end('data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  let session: AgentSession | undefined;
  try {
    const manager = SessionManager.create(root, join(root, 'sessions'));
    manager.appendMessage({ role: 'user', content: '最初的问题', timestamp: Date.now() - 7000 });
    manager.appendMessage({ ...(assistant('stop', '最初的回复') as Extract<AgentSessionEvent, { type: 'message_end' }>).message, timestamp: Date.now() - 6000 });
    manager.appendMessage({ role: 'user', content: '早期上下文。'.repeat(15000), timestamp: Date.now() - 5000 });
    manager.appendMessage({ ...(assistant('stop', '历史回复') as Extract<AgentSessionEvent, { type: 'message_end' }>).message, timestamp: Date.now() - 4000 });
    manager.appendMessage({ role: 'user', content: '最近的问题', timestamp: Date.now() - 3000 });
    manager.appendMessage({ ...(assistant('stop', '最近的回复') as Extract<AgentSessionEvent, { type: 'message_end' }>).message, timestamp: Date.now() - 2000 });
    ({ session } = await createSdkSession({ cwd: root, agentDir: join(root, 'agent'), endpoint: { protocol: 'openai', baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, apiKey: 'fixture', model: 'test' }, userAgent: 'TodoList', systemPrompt: 'Test', tools: [], sessionManager: manager }));
    const activity: unknown[] = [];
    session.settingsManager.applyOverrides({ retry: { enabled: false } });
    await expect(runSdkPrompt(session, '继续', new AbortController().signal, event => activity.push(event))).rejects.toThrow(COMPACTION_FAILED);
    expect(activity).toContainEqual({ type: 'assistant/activity', data: { activity: 'compacting' } });
    expect(requests).toBeGreaterThan(1);
    expect(session.isStreaming).toBe(false);
    expect(manager.getEntries().some(entry => entry.type === 'message' && entry.message.role === 'user' && JSON.stringify(entry.message.content).includes('继续'))).toBe(true);
  } finally { session?.dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true }); }
}, 20000);
