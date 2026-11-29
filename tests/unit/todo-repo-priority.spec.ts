// Quick verification: priority update flow through TodoRepo.update() persists
// every 5-tier priority value, including the extreme values (very-low /
// very-high) the user reported as "not persisting".
//
// Uses the file-backed task repository (same code path the production main
// process uses), without needing IPC/Electron. If this passes, the task data
// layer is fine and any "didn't persist" symptom must come from the UI layer.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TodoRepo } from '../../packages/desktop/app/main/files/todo-repo';
import { PRIORITIES } from '../../packages/desktop/app/shared/todo-types';
import { TaskMetaStore } from '../../packages/desktop/app/main/files/task-meta';

describe('TodoRepo.update priority persistence', () => {
  let dir: string;
  let todosDir: string;
  let repo: TodoRepo;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-prio-'));
    todosDir = join(dir, 'todos');
    repo = new TodoRepo(undefined, { store: new TaskMetaStore(todosDir) });
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  for (const p of PRIORITIES) {
    it(`persists priority=${p}`, () => {
      const t = repo.create({ title: 'T', priority: 'medium' });
      const updated = repo.update(t.id, { priority: p });
      expect(updated.priority).toBe(p);

      // Also confirm by re-reading via repo.get (separate read, no cache).
      const fresh = repo.get(t.id);
      expect(fresh?.priority).toBe(p);
    });
  }
});
