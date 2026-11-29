import { it, expect, vi } from 'vitest';
import { PetAgent, type PetAgentOptions, type Execution } from '../src/index.js';
import { MemoryRepository } from '../src/storage.js';
const options = (repository: MemoryRepository, overrides: Partial<PetAgentOptions> = {}): PetAgentOptions => ({ repository,
  executor: { run: async execution => { execution.acknowledge(execution.inputs.map(i => i.id)); execution.report({ kind: 'ready', text: 'ready' }); } },
  conversation: { respond: async () => {}, notify: async () => {} },
  policy: { accept: async r => ({ scope: r.scope, tools: [], reference: r.message.id }), followUp: async () => true }, ...overrides });
const request = { title: 'work', scope: 'work', message: { id: 'request', text: 'work', conversationId: 'c' } };
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
it('retries failed outbound delivery with its stable identifier and a bounded attempt count', async () => {
  vi.useFakeTimers();
  const repository = new MemoryRepository(), ids: string[] = [];
  const agent = new PetAgent(options(repository, { maxDeliveryAttempts: 2,
    conversation: { respond: async () => {}, notify: async n => { ids.push(n.id); throw Error('offline'); } } }));
  try {
    agent.start(); await agent.accept(request); await vi.advanceTimersByTimeAsync(10000);
    expect(ids).toHaveLength(2); expect(new Set(ids).size).toBe(1);
    expect(Object.values(repository.read().outbox)[0]).toMatchObject({ attempts: 2, sent: false });
    await vi.advanceTimersByTimeAsync(60000); expect(ids).toHaveLength(2);
    await agent.close();
  } finally { vi.useRealTimers(); }
});
it('restores a committed notice when the host stopped before delivery', async () => {
  const repository = new MemoryRepository();
  repository.update(s => { s.outbox.result = { notice: { id: 'result', conversationId: 'c', kind: 'result', text: 'finished' }, attempts: 0, sent: false, nextAt: 0 }; });
  const delivered: string[] = [];
  const agent = new PetAgent(options(repository, { conversation: { respond: async () => {}, notify: async n => { delivered.push(n.id); } } }));
  agent.start(); await tick(); expect(delivered).toEqual(['result']); expect(repository.read().outbox.result.sent).toBe(true); await agent.close();
});
it('recovers acknowledged but interrupted execution and fences its old report callback', async () => {
  const repository = new MemoryRepository(); let old!: Execution;
  const first = new PetAgent(options(repository, { executor: { run: async e => {
    old = e; e.acknowledge(e.inputs.map(i => i.id)); await new Promise<void>(resolve => e.signal.addEventListener('abort', () => resolve(), { once: true }));
  } } }));
  first.start(); const work = await first.accept(request); await tick(); await first.close();
  expect(repository.read().works[work.id].status).toBe('working');
  const delivered: string[] = [];
  const second = new PetAgent(options(repository, { conversation: { respond: async () => {}, notify: async n => { delivered.push(n.text); } } }));
  second.start(); await tick(); old.report({ kind: 'ready', text: 'stale' }); await tick();
  expect(delivered).toEqual(['ready']); expect(second.get(work.id)?.attempts).toHaveLength(2); await second.close();
});
it('closes a main session waiting for an interaction before waiting for its response', async () => {
  const repository = new MemoryRepository(); let release!: () => void;
  const agent = new PetAgent(options(repository, { conversation: {
    respond: async () => new Promise<void>(resolve => { release = resolve; }), notify: async () => {}, close: async () => release(),
  } }));
  agent.start(); await agent.receive({ id: 'chat', conversationId: 'c', text: 'hello' }); await tick(); await agent.close();
  expect(repository.read().pendingChat).toEqual({});
});
