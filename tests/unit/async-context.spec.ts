import { expect, it, vi } from 'vitest';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { AsyncContextCompactor } from '../../src/main/ai/async-context';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function fixture(percent = 80) {
  const manager = SessionManager.inMemory('.');
  const agent = { state: { messages: [] as AgentMessage[], tools: [] } };
  const add = (label: string) => {
    const message = { role: 'user' as const, content: label.repeat(50), timestamp: Date.now() };
    manager.appendMessage(message); agent.state.messages.push(message);
  };
  for (const label of ['A', 'B', 'C', 'D']) add(label);
  let tokens = percent * 10;
  const session = { agent, model: { id: 'test', api: 'openai-completions', baseUrl: 'http://127.0.0.1', contextWindow: 1000 }, systemPrompt: '', sessionManager: manager, isStreaming: false,
    get messages() { return agent.state.messages; }, getContextUsage: () => ({ tokens }), subscribe: () => () => {} } as unknown as AgentSession;
  return { session, manager, add, usage: (value: number) => { tokens = value; } };
}
it('starts at 80%, never awaits the summary and switches only at the next user boundary', async () => {
  const f = fixture(); let resolve!: (summary: string) => void;
  const summarize = vi.fn(() => new Promise<string>(done => { resolve = done; }));
  const coordinator = new AsyncContextCompactor(f.session, summarize, () => {});
  try {
    coordinator.beforeUserTurn();
    expect(summarize).toHaveBeenCalledOnce();
    f.add('E'); const original = structuredClone(f.session.messages);
    resolve('F'); await tick();
    expect(coordinator.snapshot().compaction).toBe('ready');
    expect(f.session.messages).toEqual(original);
    // These are E's real suffix messages, including an entire tool pair.
    const toolCall = { role: 'assistant', content: [{ type: 'toolCall', id: 't', name: 'echo', arguments: {} }], timestamp: Date.now() } as AgentMessage;
    const toolResult = { role: 'toolResult', toolCallId: 't', toolName: 'echo', content: [{ type: 'text', text: 'E_TOOL_RESULT' }], isError: false, timestamp: Date.now() } as AgentMessage;
    for (const message of [toolCall, toolResult]) { f.manager.appendMessage(message); f.session.agent.state.messages.push(message); }
    f.usage(100); coordinator.beforeUserTurn(); f.add('G');
    const wire = JSON.stringify(f.session.messages);
    expect(wire).toContain('F'); expect(wire).toContain('E'.repeat(50)); expect(wire).toContain('G'.repeat(50));
    expect(wire).toContain('E_TOOL_RESULT'); expect(wire).toContain('"toolCallId":"t"');
    expect(wire).not.toContain('A'.repeat(50));
    expect(f.manager.getEntries().filter(entry => entry.type === 'message')).toHaveLength(8);
  } finally { coordinator.dispose(); }
});
it('does not start below 80% and preserves context after failure without retrying the same prefix', async () => {
  const f = fixture(79.9); const summarize = vi.fn(async () => { throw new Error('fixture failure'); });
  const coordinator = new AsyncContextCompactor(f.session, summarize, () => {});
  try {
    coordinator.beforeUserTurn(); expect(summarize).not.toHaveBeenCalled();
    f.usage(800); coordinator.beforeUserTurn(); await tick();
    expect(coordinator.snapshot()).toMatchObject({ compaction: 'error', message: expect.stringContaining('当前对话继续') });
    const original = structuredClone(f.session.messages);
    coordinator.beforeUserTurn(); expect(summarize).toHaveBeenCalledOnce(); expect(f.session.messages).toEqual(original);
  } finally { coordinator.dispose(); }
});
it('preserves both E and G when the summary finishes after another user turn starts', async () => {
  const f = fixture(); let resolve!: (summary: string) => void;
  const coordinator = new AsyncContextCompactor(f.session, () => new Promise(done => { resolve = done; }), () => {});
  try {
    coordinator.beforeUserTurn(); f.add('E'); coordinator.beforeUserTurn(); f.add('G');
    resolve('F'); await tick(); f.usage(100); coordinator.beforeUserTurn(); f.add('H');
    const wire = JSON.stringify(f.session.messages);
    for (const label of ['E', 'G', 'H']) expect(wire).toContain(label.repeat(50));
    expect(wire).not.toContain('A'.repeat(50));
  } finally { coordinator.dispose(); }
});
it('discards stale branches and cancelled or non-reducing summaries', async () => {
  for (const kind of ['branch', 'cancel', 'larger'] as const) {
    const f = fixture(); let resolve!: (value: string) => void;
    const coordinator = new AsyncContextCompactor(f.session, () => new Promise(done => { resolve = done; }), () => {});
    try {
      coordinator.beforeUserTurn(); f.add('E');
      if (kind === 'cancel') coordinator.cancel();
      resolve(kind === 'larger' ? 'x'.repeat(1000) : 'F'); await tick();
      if (kind === 'branch') f.manager.branch(f.manager.getEntries()[0].id);
      f.usage(100); coordinator.beforeUserTurn();
      expect(f.manager.getEntries().some(entry => entry.type === 'compaction')).toBe(false);
    } finally { coordinator.dispose(); }
  }
});
