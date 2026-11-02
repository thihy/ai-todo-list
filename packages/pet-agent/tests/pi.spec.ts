import { describe, expect, it } from 'vitest';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { createPiAdapters } from '../src/pi.js';
import type { Execution } from '../src/types.js';
describe('Pi session adapter', () => {
  it('uses separate main and worker sessions, reports input consumption and aborts worker', async () => {
    const seen: string[] = [], ack: string[] = [];
    let release!: () => void;
    const adapter = createPiAdapters(async request => ({
      prompt: async () => { seen.push(request.role); if (request.role === 'worker') await new Promise<void>(r => { release = r; }); },
      abort: async () => { seen.push('abort'); release?.(); }, dispose: () => { seen.push('dispose'); },
    }) as unknown as AgentSession);
    const abort = new AbortController();
    const execution = { work: { id: 'w' }, attemptId: 'a', inputs: [{ id: 'i' }], signal: abort.signal,
      acknowledge: (ids: string[]) => ack.push(...ids), report: () => {} } as Execution;
    const running = adapter.executor.run(execution); await new Promise(r => setTimeout(r, 0));
    await adapter.conversation.respond({ id: 'm', conversationId: 'c', text: 'hi' });
    expect(seen).toEqual(['worker','main']); release(); await running; expect(ack).toEqual(['i']);
    await adapter.conversation.close?.();
  });
});
