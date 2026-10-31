import { describe, it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PiSessionStore } from '../../src/main/ai/pi-session-store';

describe('Pi session persistence', () => {
  it('restores messages after reopening, isolates ids and removes a session', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pi-session-'));
    try {
      const store = new PiSessionStore(root);
      expect(await store.load('missing')).toEqual([]);
      const messages = [{ role: 'user' as const, content: 'hello', timestamp: 1 }];
      await store.save('../session', messages);
      await store.saveCompaction('../session', { through: 1, summary: 'saved summary' });
      expect(await new PiSessionStore(root).load('../session')).toEqual(messages);
      expect(await new PiSessionStore(root).loadCompaction('../session')).toEqual({ through: 1, summary: 'saved summary' });
      expect(await store.load('session')).toEqual([]);
      await store.remove('../session');
      expect(await store.load('../session')).toEqual([]);
      expect(await store.loadCompaction('../session')).toBeUndefined();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
