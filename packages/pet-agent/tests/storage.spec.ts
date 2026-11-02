import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteRepository } from '../src/storage.js';
import { PetAgent, type PetAgentOptions } from '../src/index.js';
describe('real SQLite storage', () => {
  it('atomically persists inputs and receipts across reopen and rolls back failures', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pet-agent-'));
    try {
      let db = new DatabaseSync(join(dir, 'agent.sqlite'));
      let repository = new SqliteRepository(db);
      repository.update(s => {
        s.messages.m = { id: 'm', text: 'hello', conversationId: 'c' };
        s.outbox.n = { notice: { id: 'n', conversationId: 'c', text: 'ready', kind: 'result' }, sent: false, attempts: 0, nextAt: 0 };
      });
      expect(() => repository.update(s => { delete s.messages.m; throw Error('interrupted'); })).toThrow();
      db.close(); db = new DatabaseSync(join(dir, 'agent.sqlite')); repository = new SqliteRepository(db);
      expect(repository.read().messages.m.text).toBe('hello');
      expect(repository.read().outbox.n.sent).toBe(false);
      db.prepare('UPDATE pet_agent_state SET json=?').run(JSON.stringify({ version: 99 }));
      expect(() => new SqliteRepository(db)).toThrow('schema'); db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('does not redeliver a cancelled result after a real database reopen', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pet-agent-cancel-'));
    let db = new DatabaseSync(join(dir, 'agent.sqlite'));
    let agent: PetAgent | undefined;
    const delivered: string[] = [];
    const make = (offline: boolean) => {
      const options: PetAgentOptions = { repository: new SqliteRepository(db),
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
      agent.cancel(work.id); await agent.close(); db.close();
      db = new DatabaseSync(join(dir, 'agent.sqlite')); agent = make(false); agent.start();
      await new Promise(resolve => setTimeout(resolve, 15));
      expect(delivered).toEqual([]); expect(agent.get(work.id)?.status).toBe('cancelled');
    } finally { await agent?.close(); db.close(); rmSync(dir, { recursive: true, force: true }); }
  });
});
