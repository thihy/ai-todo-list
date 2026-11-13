import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileRepository, MemoryRepository } from '../src/storage.js';
import { PetAgent, type PetAgentOptions } from '../src/index.js';

describe('in-memory storage', () => {
  it('keeps state private and rejects a failed transaction', () => {
    const repository = new MemoryRepository();
    repository.update(s => { s.messages.m = { id: 'm', text: 'hello', conversationId: 'c' }; });
    const snapshot = repository.read();
    snapshot.messages.m.text = 'mutated';
    expect(repository.read().messages.m.text).toBe('hello');
    expect(() => repository.update(s => { delete s.messages.m; throw Error('interrupted'); })).toThrow('interrupted');
    expect(repository.read().messages.m.text).toBe('hello');
  });
});

describe('file storage', () => {
  it('atomically persists inputs and receipts across reopen and rolls back failures', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pet-agent-'));
    const file = join(dir, 'agent.json');
    try {
      const repository = new FileRepository(file);
      repository.update(s => {
        s.messages.m = { id: 'm', text: 'hello', conversationId: 'c' };
        s.outbox.n = { notice: { id: 'n', conversationId: 'c', text: 'ready', kind: 'result' }, sent: false, attempts: 0, nextAt: 0 };
      });
      expect(() => repository.update(s => { delete s.messages.m; throw Error('interrupted'); })).toThrow('interrupted');
      // 重新打开同一个文件 —— 落盘内容还在。
      const reopened = new FileRepository(file);
      expect(reopened.read().messages.m.text).toBe('hello');
      expect(reopened.read().outbox.n.sent).toBe(false);
      // schema 版本不匹配时拒绝启动。
      writeFileSync(file, JSON.stringify({ version: 99 }), 'utf8');
      expect(() => new FileRepository(file).read()).toThrow('schema');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('starts from an empty state when the file does not exist yet', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pet-agent-empty-'));
    try {
      const repository = new FileRepository(join(dir, 'nested', 'agent.json'));
      expect(repository.read()).toEqual({ version: 1, works: {}, messages: {}, outbox: {} });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('does not redeliver a cancelled result after a real file reopen', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pet-agent-cancel-'));
    const file = join(dir, 'agent.json');
    let agent: PetAgent | undefined;
    const delivered: string[] = [];
    const make = (offline: boolean) => {
      const options: PetAgentOptions = { repository: new FileRepository(file),
        policy: { accept: async r => ({ scope: r.scope, tools: [], reference: 'user' }), followUp: async () => true },
        executor: { run: async e => { e.acknowledge(e.inputs.map(i => i.id)); e.report({ kind: 'ready', text: 'result' }); } },
        conversation: { respond: async () => {}, notify: async n => { if (offline) throw Error('offline'); delivered.push(n.text); } },
      };
      return new PetAgent(options);
    };
    try {
      agent = make(true); agent.start();
      const work = await agent.accept({ message: { id: 'm', conversationId: 'c', text: 'work' }, title: 'work', scope: 'work' });
      await new Promise(resolve => setTimeout(resolve, 15));
      agent.cancel(work.id); await agent.close();
      agent = make(false); agent.start();
      await new Promise(resolve => setTimeout(resolve, 15));
      expect(delivered).toEqual([]); expect(agent.get(work.id)?.status).toBe('cancelled');
    } finally { await agent?.close(); rmSync(dir, { recursive: true, force: true }); }
  });
});
