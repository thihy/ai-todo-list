import { describe, expect, it } from 'vitest';
import { PetAgent } from '../src/index.js';
import { MemoryRepository } from '../src/storage.js';
import type { Execution, PetAgentOptions, Notice } from '../src/types.js';
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
function fixture(overrides: Partial<PetAgentOptions> = {}) {
  const runs: Execution[] = [], releases: (() => void)[] = [], chat: string[] = [], notices: Notice[] = [];
  const repository = new MemoryRepository();
  const agent = new PetAgent({ repository,
    executor: { run: async execution => {
      runs.push(execution); execution.acknowledge(execution.inputs.map(i => i.id));
      await new Promise<void>(resolve => { releases.push(resolve); execution.signal.addEventListener('abort', () => resolve(), { once: true }); });
    } },
    conversation: { respond: async m => { chat.push(m.text); }, notify: async n => { notices.push(n); } },
    policy: { accept: async r => ({ scope: r.scope, tools: r.tools, reference: r.message.id }), followUp: async () => true },
    ...overrides,
  });
  agent.start();
  const accept = (id: string) => agent.accept({ message: { id, conversationId: 'chat', text: id }, title: id, scope: id });
  return { agent, repository, runs, releases, chat, notices, accept };
}
describe('durable companion coordination', () => {
  it('continues conversation while work runs and deduplicates acceptance', async () => {
    const f = fixture(); const work = await f.accept('long'); await tick();
    await f.agent.receive({ id: 'hi', conversationId: 'chat', text: '你好' }); await f.agent.flushConversation();
    expect(f.chat).toEqual(['你好']); expect(f.agent.get(work.id)?.status).toBe('working');
    expect((await f.accept('long')).id).toBe(work.id); expect(f.runs).toHaveLength(1);
    f.runs[0].report({ kind: 'ready', text: '结果' }); f.releases[0](); await tick();
    expect(f.notices[0].kind).toBe('result'); expect(f.agent.get(work.id)?.status).toBe('ready'); await f.agent.close();
  });
  it('preserves same work for answers, retry and cancelled late reports', async () => {
    const f = fixture(); const work = await f.accept('one'); await tick();
    f.runs[0].report({ kind: 'waiting', text: '等待', question: '使用哪个范围？' }); f.releases[0](); await tick();
    expect(f.agent.get(work.id)?.status).toBe('attention');
    await f.agent.followUp(work.id, { id: 'answer', conversationId: 'chat', text: '最近一年' }); await tick();
    expect(f.runs[1].inputs.map(i => i.id)).toEqual(['answer']);
    f.runs[1].report({ kind: 'failed', text: '网络失败' }); f.releases[1](); await tick();
    f.agent.retry(work.id); await tick(); expect(f.agent.get(work.id)?.attempts).toHaveLength(3);
    f.agent.cancel(work.id); f.runs[2].report({ kind: 'ready', text: '晚到结果' }); await tick();
    expect(f.agent.get(work.id)?.status).toBe('cancelled'); expect(f.notices.some(n => n.text === '晚到结果')).toBe(false);
    await f.agent.close();
  });
  it('uses a reserved slot for human continuation ahead of new work', async () => {
    const f = fixture({ concurrency: 1 }); const first = await f.accept('first'); await tick();
    f.runs[0].report({ kind: 'waiting', text: '等待', question: '问题' }); f.releases[0](); await tick();
    await f.accept('second'); await tick(); await f.accept('third');
    await f.agent.followUp(first.id, { id: 'answer', conversationId: 'chat', text: '继续' }); await tick();
    expect(f.runs.map(r => r.work.title)).toEqual(['first','second','first']); await f.agent.close();
  });
  it('rejects expanded scope and does not guess ambiguous work', async () => {
    const f = fixture({ policy: { accept: async r => ({ scope: r.scope, tools: [], reference: 'user' }), followUp: async () => false } });
    const one = await f.accept('one'), two = await f.accept('two'); await tick();
    await expect(f.agent.followUp(one.id, { id: 'wide', conversationId: 'chat', text: '删除全部文件' })).rejects.toThrow('authorization');
    f.agent.clarify({ id: 'which', conversationId: 'chat', text: '继续' }, [one.id,two.id]); await tick();
    expect(f.notices.at(-1)?.kind).toBe('clarification'); expect(f.agent.get(one.id)?.inputs).toHaveLength(1); await f.agent.close();
  });
  it('recovers queued inputs and retains attempt history after interruption', async () => {
    const repository = new MemoryRepository(); const f = fixture({ repository }); const work = await f.accept('recover'); await tick();
    await f.agent.followUp(work.id, { id: 'pending', conversationId: 'chat', text: '补充' });
    await f.agent.close(); const restored = fixture({ repository }); await tick();
    expect(restored.runs[0].work.id).toBe(work.id); expect(restored.runs[0].inputs.map(i => i.id)).toEqual(['pending']);
    expect(restored.agent.get(work.id)?.attempts.length).toBeGreaterThan(1); await restored.agent.close();
  });
  it('does not commit a failed repository transaction', () => {
    const repo = new MemoryRepository(); expect(() => repo.update(s => { s.messages.x = { id: 'x', conversationId: 'c', text: '' }; throw Error('fail'); })).toThrow();
    expect(repo.read().messages).toEqual({});
  });
});
