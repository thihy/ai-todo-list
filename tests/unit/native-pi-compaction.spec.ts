import { expect, it } from 'vitest';
import { createServer, type ServerResponse } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Type } from '../../packages/desktop/app/main/ai/pi-schema-compat';
import { SessionManager, type AgentSession, type AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import { createSdkSession } from '../../packages/desktop/app/main/ai/sdk-session';
import { runSdkPrompt, compactSdkHistory } from '../../packages/desktop/app/main/ai/sdk-prompt';
import { SdkContextStatus } from '../../packages/desktop/app/main/ai/sdk-context-status';
import type { AIContextSnapshot } from '../../packages/desktop/app/shared/ai-context';

function reply(response: ServerResponse, content: string, tokens = 1000) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  response.write(`data: ${JSON.stringify({ id: 'native', model: 'test', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] })}\n\n`);
  response.write(`data: ${JSON.stringify({ id: 'native', model: 'test', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: tokens - 10, completion_tokens: 10, total_tokens: tokens } })}\n\n`);
  response.end('data: [DONE]\n\n');
}

it('uses native compaction inside a single tool loop, before the next model request, and restores its checkpoint', async () => {
  const root = await mkdtemp(join(tmpdir(), 'native-pi-'));
  const requests: Array<{ messages: Array<{ role: string; content: unknown; tool_call_id?: string; tool_calls?: unknown[] }> }> = [];
  let mainRequests = 0, summaries = 0, resolveSummary!: () => void;
  const releaseSummary = new Promise<void>(resolve => { resolveSummary = resolve; });
  const snapshots: AIContextSnapshot[] = [], events: AgentSessionEvent[] = [];
  const server = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body); requests.push(payload);
    if (JSON.stringify(payload.messages[0]).includes('context summarization assistant')) {
      summaries++; await releaseSummary; reply(response, 'NATIVE_SUMMARY: preserve current tool result and continue the task.'); return;
    }
    if (++mainRequests === 1) {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write(`data: ${JSON.stringify({ id: 'native', model: 'test', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'native-pair', type: 'function', function: { name: 'large_result', arguments: '{}' } }] }, finish_reason: null }] })}\n\n`);
      response.write(`data: ${JSON.stringify({ id: 'native', model: 'test', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 12000, completion_tokens: 10, total_tokens: 12010 } })}\n\n`);
      response.end('data: [DONE]\n\n');
    } else reply(response, 'NATIVE_FINAL');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  let session: AgentSession | undefined, observer: SdkContextStatus | undefined;
  try {
    const manager = SessionManager.create(root, join(root, 'sessions'));
    const timestamp = Date.now() - 10000;
    manager.appendMessage({ role: 'user', content: 'OLD_HISTORY '.repeat(3000), timestamp });
    manager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'OLD_REPLY' }], api: 'openai-completions', provider: 'todo-list', model: 'test', timestamp: timestamp + 1, stopReason: 'stop',
      usage: { input: 4000, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 4010, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
    manager.appendMessage({ role: 'user', content: 'RECENT_HISTORY '.repeat(600), timestamp: timestamp + 2 });
    manager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'RECENT_REPLY' }], api: 'openai-completions', provider: 'todo-list', model: 'test', timestamp: timestamp + 3, stopReason: 'stop',
      usage: { input: 4000, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 4010, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
    const options = { cwd: root, agentDir: join(root, 'agent'), endpoint: { protocol: 'openai' as const, baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, apiKey: 'fixture', model: 'test' }, userAgent: 'TodoList', systemPrompt: 'Test native compaction',
      tools: [{ name: 'large_result', label: 'Large result', description: 'Read a large result', parameters: Type.Object({}), execute: async () => ({ content: [{ type: 'text' as const, text: 'TOOL_RESULT_PAIR '.repeat(400) }] }) }] };
    ({ session } = await createSdkSession({ ...options, sessionManager: manager }));
    expect(session.autoCompactionEnabled).toBe(true);
    expect(session.settingsManager.getCompactionSettings().reserveTokens).toBe(25600);
    await session.setModel({ ...session.model!, contextWindow: 16000, maxTokens: 1024 });
    session.settingsManager.applyOverrides({ compaction: { reserveTokens: 3200, keepRecentTokens: 2000 }, retry: { enabled: false } });
    observer = new SdkContextStatus(session, snapshot => snapshots.push(snapshot));
    session.subscribe(event => events.push(event));
    const run = runSdkPrompt(session, 'CURRENT_USER: inspect the result then answer', new AbortController().signal, () => {});
    await expect.poll(() => summaries, { timeout: 3000 }).toBeGreaterThan(0);
    expect(mainRequests).toBe(1);
    expect(snapshots.at(-1)?.compaction).toBe('compacting');
    expect(events.findIndex(event => event.type === 'tool_execution_end')).toBeLessThan(events.findIndex(event => event.type === 'compaction_start'));
    resolveSummary();
    await expect(run).resolves.toMatchObject({ content: 'NATIVE_FINAL' });
    expect(mainRequests).toBe(2);
    const wire = JSON.stringify(requests.at(-1));
    expect(wire).toContain('NATIVE_SUMMARY'); expect(wire).not.toContain('OLD_HISTORY');
    expect(wire).toContain('native-pair'); expect(wire).toContain('TOOL_RESULT_PAIR');
    const messages = requests.at(-1)!.messages;
    const resultIndex = messages.findIndex(message => message.tool_call_id === 'native-pair');
    expect(resultIndex).toBeGreaterThan(0); expect(JSON.stringify(messages[resultIndex - 1].tool_calls)).toContain('native-pair');
    expect(manager.getEntries().some(entry => entry.type === 'compaction' && entry.summary.includes('NATIVE_SUMMARY'))).toBe(true);
    expect(snapshots.some(snapshot => snapshot.compaction === 'ready')).toBe(true);
    // Native compaction kept the original transcript and restores the compacted model context.
    observer.dispose(); session.dispose();
    const reopened = await createSdkSession({ ...options, sessionManager: SessionManager.open(manager.getSessionFile()!) });
    session = reopened.session;
    expect(JSON.stringify(session.messages)).toContain('NATIVE_SUMMARY');
    expect(JSON.stringify(session.messages)).not.toContain('OLD_HISTORY');
    expect(JSON.stringify(session.sessionManager.getEntries())).toContain('OLD_HISTORY');
    session.settingsManager.applyOverrides({ compaction: { keepRecentTokens: 1000 } });
    await compactSdkHistory(session, 'MANUAL_NATIVE_INSTRUCTIONS', () => {});
    expect(JSON.stringify(requests)).toContain('MANUAL_NATIVE_INSTRUCTIONS');
    expect(JSON.stringify(requests)).not.toContain('under 800 words');
  } finally { resolveSummary(); observer?.dispose(); session?.dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true }); }
}, 30000);
