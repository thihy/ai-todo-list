// migrate-v1-layout tests — locks the v1→v2 layout migration contract.
//
// The sweep runs once per process and is gated by a marker file, so these
// tests exercise the function directly with hand-built v1 fixtures and assert:
//   1. flat {todosDir}/{ulid}.md bodies land in {todosDir}/{slug}/progress.md
//   2. todo.json snapshots are written from the DB row
//   3. drawings/{todoId}/{drawingId}.excalidraw + thumbs move into per-task dirs
//   4. inbox_attachments flat files move + DB file_path rows update
//   5. re-running is a no-op (marker file short-circuits)
//   6. a clean (post-migration) data dir produces zero work but still writes the marker
//
// Per-task dirs carry a 6-char ULID prefix (TaskDirectoryStore contract):
//   {todosDir}/{ulid6}-{slug}/...
// All path expectations go through paths.todoDir(...) so a future layout
// change can't drift tests and source apart again.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../../src/main/db/schema';
import { TodoRepo } from '../../src/main/db/todo-repo';
import { migrateV1Layout } from '../../src/main/files/migrate-v1-layout';
import * as paths from '../../src/main/files/paths';
import { TaskMetaStore } from '../../src/main/files/task-meta';

interface Fixture {
  rootDir: string;
  dataDir: string;
  todosDir: string;
  drawingsDir: string;
  attachmentsDir: string;
  handle: ReturnType<typeof openDb>;
  repo: TodoRepo;
  taskMeta: TaskMetaStore;
}

function makeFixture(): Fixture {
  const rootDir = mkdtempSync(join(tmpdir(), 'todo-list-migrate-'));
  const dataDir = rootDir;
  const todosDir = join(rootDir, 'todos');
  const drawingsDir = join(rootDir, 'drawings');
  const attachmentsDir = join(rootDir, 'inbox-attachments');
  mkdirSync(todosDir, { recursive: true });
  mkdirSync(drawingsDir, { recursive: true });
  mkdirSync(attachmentsDir, { recursive: true });
  const handle = openDb(join(rootDir, 'db.sqlite'));
  const taskMeta = new TaskMetaStore(todosDir);
  const repo = new TodoRepo(undefined, undefined, { store: taskMeta });
  return { rootDir, dataDir, todosDir, drawingsDir, attachmentsDir, handle, repo, taskMeta };
}

describe('migrateV1Layout', () => {
  let f: Fixture;

  beforeEach(() => {
    f = makeFixture();
  });
  afterEach(() => {
    f.handle.close();
    rmSync(f.rootDir, { recursive: true, force: true });
  });

  it('migrates flat {todosDir}/{ulid}.md → {todosDir}/{ulid6-slug}/progress.md', async () => {
    // v1 fixture: a task with a body file written as `{ulid}.md`.
    const todo = f.repo.create({ title: '工作笔记' });
    const legacyBodyPath = join(f.todosDir, `${todo.id}.md`);
    writeFileSync(legacyBodyPath, '<p>hello v1</p>', 'utf8');

    const result = await migrateV1Layout({
      dataDir: f.dataDir,
      todosDir: f.todosDir,
      drawingsDir: f.drawingsDir,
      attachmentsDir: f.attachmentsDir,
      db: f.handle.db,
      taskMeta: f.taskMeta,
    });

    expect(result.migrated).toBeGreaterThanOrEqual(1);
    expect(existsSync(legacyBodyPath)).toBe(false);
    const newDir = paths.todoDir(f.todosDir, '工作笔记', todo.id);
    expect(existsSync(join(newDir, 'progress.md'))).toBe(true);
    expect(readFileSync(join(newDir, 'progress.md'), 'utf8')).toBe('<p>hello v1</p>');
  });

  it('writes todo.json from the DB row', async () => {
    const todo = f.repo.create({ title: 'Snap' });
    writeFileSync(join(f.todosDir, `${todo.id}.md`), 'body', 'utf8');

    await migrateV1Layout({
      dataDir: f.dataDir,
      todosDir: f.todosDir,
      drawingsDir: f.drawingsDir,
      attachmentsDir: f.attachmentsDir,
      db: f.handle.db,
      taskMeta: f.taskMeta,
    });

    const taskDir = paths.todoDir(f.todosDir, 'Snap', todo.id);
    const json = JSON.parse(readFileSync(paths.todoJsonPath(taskDir), 'utf8'));
    expect(json.id).toBe(todo.id);
    expect(json.title).toBe('Snap');
  });

  it('moves drawings/{todoId}/{drawingId}.excalidraw into per-task dir', async () => {
    const todo = f.repo.create({ title: '画图' });
    // Seed a drawing row so the sweep can resolve its title.
    const legacy = join(f.drawingsDir, todo.id, 'draw1.excalidraw');
    mkdirSync(join(f.drawingsDir, todo.id), { recursive: true });
    writeFileSync(legacy, '{"elements":[]}', 'utf8');

    await migrateV1Layout({
      dataDir: f.dataDir,
      todosDir: f.todosDir,
      drawingsDir: f.drawingsDir,
      attachmentsDir: f.attachmentsDir,
      db: f.handle.db,
      taskMeta: f.taskMeta,
    });

    expect(existsSync(legacy)).toBe(false);
    const newDir = paths.todoDir(f.todosDir, '画图', todo.id);
    const moved = join(newDir, 'draw1.excalidraw');
    expect(existsSync(moved)).toBe(true);
  });

  it('moves thumbs into {taskDir}/thumbs/', async () => {
    const todo = f.repo.create({ title: 'ThumbTask' });
    const legacyThumb = join(f.drawingsDir, todo.id, 'draw1.thumb.png');
    mkdirSync(join(f.drawingsDir, todo.id), { recursive: true });
    writeFileSync(legacyThumb, 'png-bytes', 'utf8');

    await migrateV1Layout({
      dataDir: f.dataDir,
      todosDir: f.todosDir,
      drawingsDir: f.drawingsDir,
      attachmentsDir: f.attachmentsDir,
      db: f.handle.db,
      taskMeta: f.taskMeta,
    });

    expect(existsSync(legacyThumb)).toBe(false);
    const newDir = paths.todoDir(f.todosDir, 'ThumbTask', todo.id);
    expect(existsSync(paths.thumbFile(newDir, 'draw1'))).toBe(true);
  });

  it('skips the flat attachment sweep once inbox_attachments is retired (v36)', async () => {
    f.repo.create({ title: 'Attach' });
    const legacyAtt = join(f.attachmentsDir, '01abcdef-note.txt');
    writeFileSync(legacyAtt, 'att-data', 'utf8');

    await migrateV1Layout({
      dataDir: f.dataDir,
      todosDir: f.todosDir,
      drawingsDir: f.drawingsDir,
      attachmentsDir: f.attachmentsDir,
      db: f.handle.db,
      taskMeta: f.taskMeta,
    });

    // v36 起附件记录住在任务的 todo.json 里 —— 没有表就查不出「这个文件属于
    // 哪个任务」，这一步只能跳过：文件留在原地，不搬也不删。
    expect(existsSync(legacyAtt)).toBe(true);
  });

  it('writes the marker file so re-runs are no-ops', async () => {
    const todo = f.repo.create({ title: 'Once' });
    writeFileSync(join(f.todosDir, `${todo.id}.md`), 'body', 'utf8');

    const first = await migrateV1Layout({
      dataDir: f.dataDir,
      todosDir: f.todosDir,
      drawingsDir: f.drawingsDir,
      attachmentsDir: f.attachmentsDir,
      db: f.handle.db,
      taskMeta: f.taskMeta,
    });
    expect(first.didWork).toBe(true);

    const second = await migrateV1Layout({
      dataDir: f.dataDir,
      todosDir: f.todosDir,
      drawingsDir: f.drawingsDir,
      attachmentsDir: f.attachmentsDir,
      db: f.handle.db,
      taskMeta: f.taskMeta,
    });
    expect(second.migrated).toBe(0);
    expect(second.didWork).toBe(false);
  });

  it('writes the marker file even when no v1 data exists', async () => {
    const result = await migrateV1Layout({
      dataDir: f.dataDir,
      todosDir: f.todosDir,
      drawingsDir: f.drawingsDir,
      attachmentsDir: f.attachmentsDir,
      db: f.handle.db,
      taskMeta: f.taskMeta,
    });
    expect(result.migrated).toBe(0);
    expect(result.didWork).toBe(false);
    // Marker should still be present so subsequent boots skip the sweep.
    expect(existsSync(join(f.dataDir, '.layout-migration-v1'))).toBe(true);
  });

  it('skips a task whose body was already migrated into the task dir', async () => {
    const todo = f.repo.create({ title: 'PreMig' });
    // 正文已经在任务目录里了 —— 这一步只搬正文，不该把它盖掉。
    const targetDir = paths.todoDir(f.todosDir, 'PreMig', todo.id);
    writeFileSync(paths.progressFile(targetDir), '本地正文', 'utf8');
    writeFileSync(join(f.todosDir, `${todo.id}.md`), 'body', 'utf8');

    const result = await migrateV1Layout({
      dataDir: f.dataDir,
      todosDir: f.todosDir,
      drawingsDir: f.drawingsDir,
      attachmentsDir: f.attachmentsDir,
      db: f.handle.db,
      taskMeta: f.taskMeta,
    });
    expect(result.skipped).toBeGreaterThanOrEqual(1);
    // 本地正文没被动过。
    expect(readFileSync(paths.progressFile(targetDir), 'utf8')).toBe('本地正文');
  });
});
