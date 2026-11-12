import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, LATEST_SCHEMA_VERSION } from '../../src/main/db/schema';
import { TodoRepo } from '../../src/main/db/todo-repo';
import { MarkdownStore } from '../../src/main/files/markdown';
import * as paths from '../../src/main/files/paths';
import { writeTodoJson } from '../../src/main/files/rename-hooks';
import { TaskMetaStore } from '../../src/main/files/task-meta';
import { seedLegacyDb as legacySeedLegacyDb } from './helpers/legacy-db';
import {
  readLegacyTaskArchive,
  importLegacyTaskRows,
} from '../../src/main/db/task-rows-migration';

// better-sqlite3 default export is the constructor function. Used directly
// by the legacy-DB migration tests to lay down an old-shaped DB without going
// through openDb's migration runner.
const DatabaseImport = Database;

/**
 * 一张「老形状」的库 —— 见 tests/unit/helpers/legacy-db.ts。
 *
 * v14 起迁移链会一路跑到 head；v37 会把 todos 表导成归档 JSON 并删表 ——
 * 所以迁移之后任务住在归档里，测试要自己把它并进文件层。
 */
const seedLegacyDb = legacySeedLegacyDb;

describe('TodoRepo + MarkdownStore', () => {
  let dir: string;
  let handle: ReturnType<typeof openDb>;
  let repo: TodoRepo;
  let md: MarkdownStore;
  let todosDir: string;
  let taskMeta: TaskMetaStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-'));
    todosDir = join(dir, 'todos');
    handle = openDb(join(dir, 'db.sqlite'));
    taskMeta = new TaskMetaStore(todosDir);
    repo = new TodoRepo(undefined, undefined, { store: taskMeta });
    md = new MarkdownStore(todosDir, (id) => taskMeta.requireDir(id));
  });
  afterEach(() => {
    handle.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('creates a TODO and reads it back', () => {
    const t = repo.create({ title: 'Test' });
    expect(t.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(t.status).toBe('next');
    expect(t.title).toBe('Test');
    // 任务此刻就是「一个目录 + 一份 todo.json」。
    expect(taskMeta.dirOf(t.id)).not.toBeNull();
    expect(readFileSync(join(taskMeta.requireDir(t.id), 'todo.json'), 'utf8')).toContain('Test');
  });

  it('keeps groups in the tree and outside task tracking', () => {
    const group = repo.create({ title: '材料分组', kind: 'group', status: 'done', dueAt: 1, plannedFor: '2026-11-04' });
    const child = repo.create({ title: '子待办', parentId: group.id, plannedFor: '2026-11-04' });
    expect(() => repo.create({ title: '分组', kind: 'group', parentId: child.id })).toThrow('子分组只能创建在分组下');
    expect(repo.get(group.id)).toMatchObject({ kind: 'group', dueAt: null, doneAt: null, plannedFor: null });
    expect(repo.list({ parentId: group.id }).map(todo => todo.id)).toEqual([child.id]);
    expect(repo.list({ status: ['next'], priority: ['low'] }).map(todo => todo.id)).toEqual([child.id]);
    expect(repo.stats()).toMatchObject({ total: 1, byStatus: { next: 1, done: 0 } });
    expect(repo.countActive()).toBe(1);
    expect(repo.countPlannedFor('2026-11-04')).toBe(1);
    // 批量更新是全有或全无 —— 分组不参与跟踪，所以整批都不落地。
    expect(() => repo.batchUpdate([child.id, group.id], { status: 'done' })).toThrow('分组不参与待办跟踪');
    expect(repo.get(child.id)?.status).toBe('next');
    expect(() => repo.logProgress(group.id, 80)).toThrow('分组不参与待办跟踪');
    expect(repo.update(group.id, { tags: ['资料'] }).tags).toEqual(['资料']);
  });

  it('rejects a duplicate sibling group before inserting a second row', () => {
    const parent = repo.create({ title: '材料分组', kind: 'group' });
    const group = repo.create({ title: '资料', kind: 'group', parentId: parent.id });
    expect(() => repo.create({ title: ' 资料 ', kind: 'group', parentId: parent.id })).toThrow('当前层级已有同名分组');
    expect(repo.list({ parentId: parent.id }).map(todo => todo.id)).toEqual([group.id]);
  });

  it('updates fields and tags', () => {
    const t = repo.create({ title: 'A' });
    const updated = repo.update(t.id, { status: 'doing', priority: 'high', tags: ['x', 'y'] });
    expect(updated.status).toBe('doing');
    expect(updated.priority).toBe('high');
    expect(updated.tags.sort()).toEqual(['x', 'y']);
  });

  it('lists with filter', () => {
    repo.create({ title: 'A', status: 'next' });
    repo.create({ title: 'B', status: 'done', priority: 'high' });
    const all = repo.list();
    expect(all).toHaveLength(2);
    const pending = repo.list({ status: ['next'] });
    expect(pending).toHaveLength(1);
  });

  it('search reads the body back from the file', () => {
    const a = repo.create({ title: '登录页设计' });
    md.writeBody(a.id, '登录流程图与表单状态');
    repo.create({ title: '无关条目' });
    const hits = repo.search('登录');
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0].todo.id).toBe(a.id);
  });

  it('searches literal metadata keys and values without duplicating or returning deleted tasks', () => {
    const indexed = repo.create({ title: 'ACME-42', metadata: { 客户编号: 'ACME-42' } });
    const metadataOnly = repo.create({ title: '准备材料', metadata: { 客户编号: 'ACME-42', 渠道: '100%' } });
    const deleted = repo.create({ title: '旧材料', metadata: { 客户编号: 'ACME-42' } });
    repo.delete(deleted.id);
    const search = (query: string, limit = 10) => repo.search(query, limit, { includeMetadata: true });
    expect(search('acme-42').map(hit => hit.todo.id)).toEqual([indexed.id, metadataOnly.id]);
    expect(search('客户编号').map(hit => hit.todo.id).sort()).toEqual([indexed.id, metadataOnly.id].sort());
    expect(search('100')[0]?.snippet).toBe('渠道：100%');
    expect(search('acme-42', 1).map(hit => hit.todo.id)).toEqual([indexed.id]);
    expect(repo.search('客户编号')).toEqual([]);
  });

  it('writes the markdown body to the file and versions it by content hash', async () => {
    const t = repo.create({ title: 'MD test' });
    let last = 0;
    for (let i = 0; i < 25; i++) {
      last = md.writeBody(t.id, `# v${i}`).version;
    }
    const { markdown, version } = md.readBody(t.id);
    expect(markdown).toContain('v24');
    // 版本号是正文哈希，不再是数据库里的自增列。
    expect(version).toBe(last);
    expect(() => md.writeBody(t.id, '# 冲突', 1)).toThrow('version_conflict');
  });

  it('keeps the file authoritative for the body — there is no second copy', () => {
    const t = repo.create({ title: 'mirror' });
    md.writeBody(t.id, '正文里的关键词');
    expect(repo.get(t.id)?.bodyPath).toBe('progress.md');
    // 正文只存在于文件里 —— 没有数据库镜像，也没有索引文件。
    expect(
      handle.db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('todos','todos_fts')",
        )
        .all(),
    ).toEqual([]);
    const raw = readFileSync(join(taskMeta.requireDir(t.id), 'progress.md'), 'utf8');
    expect(raw).toContain('正文里的关键词');
  });

  it('auto-archives stale done tasks and excludes them from the default list', () => {
    // A done task finished long ago (well past the threshold).
    const old = repo.create({ title: 'finished last week', status: 'done' });
    // Pin done_at into the past so it's "older than 1 day".
    taskMeta.update(old.id, (meta) => {
      meta.doneAt = Date.now() - 7 * 86_400_000;
    });
    // A done task finished just now — should stay active.
    const fresh = repo.create({ title: 'finished now', status: 'done' });
    // A pending task (default status 未完成) — never archived regardless of age.
    const pending = repo.create({ title: 'still pending' });

    // Default list excludes archived (none yet) and shows all three.
    expect(repo.list().map((t) => t.id).sort()).toEqual([fresh.id, pending.id, old.id].sort());

    // Sweep with a 1-day cutoff: only `old` qualifies.
    const cutoff = Date.now() - 1 * 86_400_000;
    expect(repo.archiveStale(cutoff)).toBe(1);

    // `old` is now archived; default list hides it.
    expect(repo.list().map((t) => t.id).sort()).toEqual([fresh.id, pending.id].sort());
    // archivedOnly surfaces it; archivedAt is stamped.
    const bin = repo.list({ archivedOnly: true });
    expect(bin).toHaveLength(1);
    expect(bin[0].id).toBe(old.id);
    expect(bin[0].archivedAt).not.toBeNull();
    // includeArchived returns everything.
    expect(repo.list({ includeArchived: true })).toHaveLength(3);

    // Idempotent: re-running the sweep archives nothing new.
    expect(repo.archiveStale(cutoff)).toBe(0);

    // Restore via update({ archivedAt: null }) returns it to the active list.
    repo.update(old.id, { archivedAt: null });
    expect(repo.list().map((t) => t.id)).toContain(old.id);
    expect(repo.list({ archivedOnly: true })).toHaveLength(0);
  });

  it('archives cancelled tasks by cancellation time and keeps fresh and deleted tasks out of the sweep', () => {
    const stale = repo.create({ title: '取消已超过一天' });
    repo.update(stale.id, { status: 'cancelled' });
    const cutoff = Date.now() - 86_400_000;
    taskMeta.update(stale.id, (meta) => {
      meta.cancelledAt = cutoff - 1;
    });
    repo.update(stale.id, { title: '取消后改过标题', status: 'cancelled' });
    const fresh = repo.create({ title: '刚取消', status: 'cancelled' });
    const deleted = repo.create({ title: '回收站任务', status: 'cancelled' });
    repo.delete(deleted.id);
    taskMeta.update(deleted.id, (meta) => {
      meta.cancelledAt = cutoff - 1;
    });

    expect(repo.archiveStale(cutoff)).toBe(1);
    expect(repo.list({ archivedOnly: true }).map(task => task.id)).toEqual([stale.id]);
    expect(repo.get(stale.id)?.cancelledAt).toBe(cutoff - 1);
    expect(repo.get(fresh.id)?.archivedAt).toBeNull();
    expect(repo.get(deleted.id)?.archivedAt).toBeNull();
    repo.update(stale.id, { archivedAt: null, status: 'next' });
    repo.update(stale.id, { status: 'cancelled' });
    expect(repo.archiveStale(cutoff)).toBe(0);
  });

  it('includes active tasks and only archives at or after the selected cutoff', () => {
    const active = repo.create({ title: '未归档' });
    const older = repo.create({ title: '早于范围', status: 'done' });
    const recent = repo.create({ title: '范围边界', status: 'cancelled' });
    const deleted = repo.create({ title: '已删除', status: 'cancelled' });
    const cutoff = Date.now() - 7 * 86_400_000;
    repo.update(older.id, { archivedAt: cutoff - 1 });
    repo.update(recent.id, { archivedAt: cutoff });
    repo.update(deleted.id, { archivedAt: cutoff });
    repo.delete(deleted.id);

    expect(new Set(repo.list({ includeArchived: true, archivedSince: cutoff }).map(task => task.id)))
      .toEqual(new Set([active.id, recent.id]));
    expect(new Set(repo.list({ includeArchived: true }).map(task => task.id)))
      .toEqual(new Set([active.id, recent.id, older.id]));
  });

  it('soft-deletes a task (and its subtree) and restores it', () => {
    // A parent with two subtasks; the second subtask has its own child to
    // verify the cascade goes >1 level deep.
    const parent = repo.create({ title: 'parent' });
    const child1 = repo.create({ title: 'child1', parentId: parent.id });
    const child2 = repo.create({ title: 'child2', parentId: parent.id });
    const grand = repo.create({ title: 'grand', parentId: child2.id });
    // An unrelated task that must NOT be touched.
    const other = repo.create({ title: 'unrelated' });

    // Default list shows all five (none deleted).
    expect(repo.list().map((t) => t.id).sort()).toEqual(
      [parent.id, child1.id, child2.id, grand.id, other.id].sort(),
    );

    // Soft-delete the parent — the whole subtree (child1, child2, grand)
    // cascades to deleted_at; `other` is untouched.
    repo.delete(parent.id);

    // Active list now only has `other`.
    expect(repo.list().map((t) => t.id)).toEqual([other.id]);

    // deletedOnly surfaces the subtree, newest-deletion-first is irrelevant
    // here (all stamped in the same UPDATE). Every deleted row carries
    // deletedAt.
    const bin = repo.list({ deletedOnly: true });
    expect(bin.map((t) => t.id).sort()).toEqual(
      [parent.id, child1.id, child2.id, grand.id].sort(),
    );
    for (const t of bin) expect(t.deletedAt).not.toBeNull();
    // `other` is NOT in the bin.
    expect(bin.find((t) => t.id === other.id)).toBeUndefined();

    // Restoring the parent clears deleted_at on the WHOLE subtree.
    repo.restore(parent.id);
    const back = repo.list();
    expect(back.map((t) => t.id).sort()).toEqual(
      [parent.id, child1.id, child2.id, grand.id, other.id].sort(),
    );
    for (const t of back) expect(t.deletedAt).toBeNull();
    expect(repo.list({ deletedOnly: true })).toHaveLength(0);
  });

  it('excludes soft-deleted tasks from search and stats', () => {
    const keep = repo.create({ title: 'keepme searchable', status: 'done' });
    const gone = repo.create({ title: 'goneme searchable', status: 'done' });
    repo.delete(gone.id);

    // Search for the shared substring — only the live task hits.
    const hits = repo.search('searchable');
    expect(hits.map((h) => h.todo.id)).toEqual([keep.id]);

    // Stats count only live tasks: total=1, done=1.
    const s = repo.stats();
    expect(s.total).toBe(1);
    expect(s.byStatus.done).toBe(1);
  });

  describe('progress log burst-merge', () => {
    it('collapses rapid no-note writes within 60s into a single row', () => {
      const t = repo.create({ title: 'Merge me' });
      repo.logProgress(t.id, 10);
      repo.logProgress(t.id, 25);
      const last = repo.logProgress(t.id, 40);
      const rows = repo.listProgress(t.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe(last.entry.id);
      expect(rows[0].percent).toBe(40);
      expect(rows[0].note).toBeNull();
    });

    it('does not merge across a real note (note ends the burst)', () => {
      // Date.now() can return the same ms across rapid calls — that would
      // collapse rows whose order is then arbitrary. Force monotonic
      // timestamps here so the merge logic sees a real ordering.
      const t = repo.create({ title: 'Noted' });
      const base = Date.now();
      const realNow = Date.now;
      let cursor = base;
      Date.now = (): number => {
        cursor += 100; // 100ms apart, all within the 60s window
        return cursor;
      };
      try {
        repo.logProgress(t.id, 10);                       // burst 1: no note
        repo.logProgress(t.id, 25, 'completed first step'); // new row: with note
        repo.logProgress(t.id, 35);                       // null note, INSERT
      } finally {
        Date.now = realNow;
      }
      const rows = repo.listProgress(t.id);
      // Three rows: collapsed burst-1 (10), the noted row (25), the
      // subsequent no-note row (35 — its own burst).
      expect(rows).toHaveLength(3);
      const noted = rows.find((r) => r.note !== null);
      expect(noted?.percent).toBe(25);
      expect(noted?.note).toBe('completed first step');
      const noNotes = rows.filter((r) => r.note === null).map((r) => r.percent).sort((a, b) => a - b);
      expect(noNotes).toEqual([10, 35]);
    });

    it('update({progress}) path also burst-merges', () => {
      const t = repo.create({ title: 'Update path' });
      repo.update(t.id, { progress: 10 });
      repo.update(t.id, { progress: 25 });
      repo.update(t.id, { progress: 40 });
      const rows = repo.listProgress(t.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].percent).toBe(40);
    });
  });

  describe('planned_for (今日待办 stamp)', () => {
    // planned_for is a local-date 'YYYY-MM-DD' string (not ms) — tz-stable
    // and human-grokkable. Tests below use a fixed reference date so they
    // don't depend on the wall clock at test time.
    const todayKey = (() => {
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    })();

    it('defaults to null on create and is reflected through list/get', () => {
      const t = repo.create({ title: 'plain' });
      expect(t.plannedFor).toBeNull();
      expect(repo.get(t.id)?.plannedFor).toBeNull();
      expect(repo.list().every((x) => x.plannedFor === null)).toBe(true);
    });

    it('accepts an initial plannedFor at create time', () => {
      const t = repo.create({ title: 'planned at birth', plannedFor: todayKey });
      expect(t.plannedFor).toBe(todayKey);
    });

    it('update({plannedFor}) sets and clears the stamp', () => {
      const t = repo.create({ title: 'stamped' });
      const planned = repo.update(t.id, { plannedFor: todayKey });
      expect(planned.plannedFor).toBe(todayKey);
      // Re-read via get() — the stamp is persisted, not just mutated in memory.
      expect(repo.get(t.id)?.plannedFor).toBe(todayKey);

      // Clearing with explicit null returns it to the un-planned state.
      const cleared = repo.update(t.id, { plannedFor: null });
      expect(cleared.plannedFor).toBeNull();
      expect(repo.get(t.id)?.plannedFor).toBeNull();
    });

    it('countPlannedFor(todayKey) returns only matching active rows', () => {
      const a = repo.create({ title: 'planned A', plannedFor: todayKey });
      repo.create({ title: 'unplanned B' });
      const c = repo.create({ title: 'planned C', plannedFor: todayKey });
      // Use the repo's actual delete + archive flows (not raw column updates)
      // — same paths production code goes through.
      repo.delete(c.id);                          // soft-deleted → excluded
      const d = repo.create({ title: 'planned D', plannedFor: todayKey });
      repo.update(d.id, { archivedAt: Date.now() }); // archived → excluded
      repo.delete(a.id);                          // soft-deleted → excluded
      expect(repo.countPlannedFor(todayKey)).toBe(0);
      // Add one more live planned-for-today row to confirm the count tracks
      // only the live (non-deleted, non-archived) set.
      const e = repo.create({ title: 'planned E', plannedFor: todayKey });
      expect(repo.countPlannedFor(todayKey)).toBe(1);
      expect(e.plannedFor).toBe(todayKey);
    });

    it('countActive() returns live tasks, excluding soft-deleted and archived', () => {
      // 库里一个活跃任务都没有时，plan-reminder 应抑制——countActive 是那个闸门。
      expect(repo.countActive()).toBe(0);
      const a = repo.create({ title: 'A' });
      const b = repo.create({ title: 'B' });
      expect(repo.countActive()).toBe(2);
      repo.delete(a.id); // soft-deleted → excluded
      expect(repo.countActive()).toBe(1);
      repo.update(b.id, { archivedAt: Date.now() }); // archived → excluded
      expect(repo.countActive()).toBe(0);
      // 新建一条又活过来
      repo.create({ title: 'C' });
      expect(repo.countActive()).toBe(1);
    });

    it('update({plannedFor}) also writes the per-task todo.json snapshot', () => {
      // Mirror the production call site — IPC handlers always go through
      // the repo + writeTodoJson pair, so the JSON mirror has to include the
      // new stamp.
      const t = repo.create({ title: 'snapshot me', plannedFor: todayKey });
      const taskDir = taskMeta.requireDir(t.id);
      const fresh = repo.get(t.id)!;
      writeTodoJson(taskDir, {
        id: fresh.id,
        title: fresh.title,
        status: fresh.status,
        priority: fresh.priority,
        tags: fresh.tags,
        dueAt: fresh.dueAt,
        createdAt: fresh.createdAt,
        updatedAt: fresh.updatedAt,
        doneAt: fresh.doneAt,
        plannedFor: fresh.plannedFor,
      });
      const json = JSON.parse(readFileSync(join(taskDir, 'todo.json'), 'utf8'));
      expect(json.plannedFor).toBe(todayKey);
    });
  });

  it('migrates v13 → v14 by converting planned_for from INTEGER to TEXT', () => {
    // Lay down a v13-shaped DB in its OWN tempdir (so we don't fight the
    // outer rmSync in afterEach for an SQLite file we want to keep around
    // long enough for openDb to reopen).
    //
    // We seed TWO rows:
    //   - row A with planned_for set to today's local-midnight ms (the
    //     common case from real v13 production data).
    //   - row B with planned_for NULL (must stay NULL after migration).
    // Both must survive the column rebuild — and then survive the v37
    // hand-off from the database into the task's todo.json.
    const v13Dir = mkdtempSync(join(tmpdir(), 'todo-list-v13-'));
    const v13DbPath = join(v13Dir, 'db.sqlite');
    const v13Handle = seedLegacyDb(v13DbPath, 13);
    // Row A: planned_for stamped with today's local-midnight ms. We compute
    // the same value the v13 code path did: setHours(0,0,0,0) in local tz.
    const stampMs = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); })();
    v13Handle
      .prepare(
        'INSERT INTO todos (id, title, status, priority, body_path, created_at, updated_at, planned_for) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run('01ABCDEFGHJKMNPQRSTVWXYZAA', 'planned task', 'next', 'none', 'a.md', 1, 1, stampMs);
    // Row B: null planned_for — must stay null after migration.
    v13Handle
      .prepare(
        'INSERT INTO todos (id, title, status, priority, body_path, created_at, updated_at, planned_for) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run('01ABCDEFGHJKMNPQRSTVWXYZBB', 'unplanned task', 'next', 'none', 'b.md', 1, 1, null);
    v13Handle.close();

    // Re-open via the production migration pipeline; v14 should run cleanly.
    const migrated = openDb(v13DbPath);
    try {
      const meta = migrated.db
        .prepare<[], { version: number }>('SELECT MAX(version) as version FROM schema_meta')
        .get();
      // 断言"迁移跑到了最新"而不是硬编码某个版本号 —— 这个测试关心的是
      // v13 库能一路升到 head 且数据完好，不是 head 恰好是几。硬编码会让
      // 每次加 migration 都得改这里（之前就是这么过期的）。
      expect(meta?.version).toBe(LATEST_SCHEMA_VERSION);

      // v37 把 todos 表退休了 —— 数据在归档里，等着并进文件层。
      expect(
        migrated.db
          .prepare<[], { name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('todos','todos_fts')",
          )
          .all(),
      ).toEqual([]);

      // bootstrap 期：归档 → 任务目录。
      const rows = readLegacyTaskArchive(v13Dir);
      expect(rows).toHaveLength(2);
      const store = new TaskMetaStore(join(v13Dir, 'todos'));
      expect(importLegacyTaskRows(store, rows)).toBe(2);
      const all = store.all();
      expect(all).toHaveLength(2);

      const a = all.find((t) => t.id === '01ABCDEFGHJKMNPQRSTVWXYZAA')!;
      const b = all.find((t) => t.id === '01ABCDEFGHJKMNPQRSTVWXYZBB')!;

      // A's stamp is now the local-date string for today.
      const pad = (n: number) => String(n).padStart(2, '0');
      const todayKey = `${new Date().getFullYear()}-${pad(new Date().getMonth() + 1)}-${pad(new Date().getDate())}`;
      expect(typeof a.plannedFor).toBe('string');
      expect(a.plannedFor).toBe(todayKey);

      // B's stamp stayed null.
      expect(b.plannedFor).toBeNull();
    } finally {
      migrated.close();
      rmSync(v13Dir, { recursive: true, force: true });
    }
  });

  it('backfills missing terminal status timestamps from the last modification', () => {
    // v30 / v31 补齐缺失的 done_at / cancelled_at —— 但那是在 SQL 层做的，
    // 所以要断言的是「归档里的时间戳被补上了」，而不是数据库里的一列。
    const legacyDir = mkdtempSync(join(tmpdir(), 'todo-list-backfill-'));
    const legacyPath = join(legacyDir, 'db.sqlite');
    const legacy = seedLegacyDb(legacyPath, 29);
    const stamp = Date.now() - 86_400_000;
    legacy
      .prepare(
        'INSERT INTO todos (id, title, status, priority, body_path, created_at, updated_at, done_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run('01ABCDEFGHJKMNPQRSTVWXYZCC', '旧版取消任务', 'cancelled', 'none', 'c.md', stamp, stamp, null);
    legacy
      .prepare(
        'INSERT INTO todos (id, title, status, priority, body_path, created_at, updated_at, done_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run('01ABCDEFGHJKMNPQRSTVWXYZDD', '旧版完成任务', 'done', 'none', 'd.md', stamp, stamp, null);
    legacy.close();

    const migrated = openDb(legacyPath);
    try {
      const rows = readLegacyTaskArchive(legacyDir);
      const cancelled = rows.find((row) => row.id === '01ABCDEFGHJKMNPQRSTVWXYZCC')!;
      const done = rows.find((row) => row.id === '01ABCDEFGHJKMNPQRSTVWXYZDD')!;
      // cancelled_at / done_at 都从 updated_at 补齐了。
      expect(cancelled.cancelledAt).toBe(stamp);
      expect(done.doneAt).toBe(stamp);
    } finally {
      migrated.close();
      rmSync(legacyDir, { recursive: true, force: true });
    }
  });

  it('migrations never issue synchronous FTS5 full-table rebuilds', () => {
    // `INSERT INTO todos_fts(todos_fts) VALUES('rebuild')` tokenizes every
    // row's title+body on the main thread during boot, before any window
    // paints. On databases with hundreds of todos + bodies, that turns into
    // a multi-second "未响应" hang right after launch. The v8 migration
    // shipped with one because v8 rebuilt the content table; v14 and any
    // future migrations that don't touch title/body must NOT include it.
    //
    // Read the migration source and assert no migration script issues the
    // rebuild command. This is a static check — catches a regression at
    // test time before users hit it at boot time.
    const schemaSrc = readFileSync(
      new URL('../../src/main/db/schema.ts', import.meta.url),
      'utf8',
    );
    // Walk each migration's SQL block. Migrations are `{ version, sql }`
    // literals; isolate each block by version number.
    const migrations = [...schemaSrc.matchAll(/version:\s*(\d+),[\s\S]*?sql:\s*`([\s\S]*?)`/g)];
    expect(migrations.length).toBeGreaterThan(0);
    for (const m of migrations) {
      const version = Number(m[1]);
      const sql = m[2];
      const hasRebuild = /INSERT\s+INTO\s+todos_fts\s*\(\s*todos_fts\s*\)\s*VALUES\s*\(\s*'rebuild'\s*\)/i.test(sql);
      // v8 is the only exception: it had to rebuild because it rebuilt the
      // content table. All later migrations leave title/body untouched, so
      // they must not include the rebuild.
      if (version === 8) {
        expect(hasRebuild, `v8 should still include FTS rebuild`).toBe(true);
      } else {
        expect(
          hasRebuild,
          `migration v${version} must NOT include 'INSERT INTO todos_fts VALUES(''rebuild'')' — ` +
            `it tokenizes every row synchronously on first boot and hangs the window`,
        ).toBe(false);
      }
    }
  });

  it('v33 retires the dead tables that no code ever read or wrote', () => {
    // link_index / ai_memory / ai_cost_log / memos 都是「建了但没人用」的早期
    // 设计：查遍 src/ 与 tests/ 只有建表语句本身。留着它们只会让人以为这些
    // 功能还在用 —— 而且新建库时也不该再创建它们。
    const dead = ['link_index', 'ai_memory', 'ai_cost_log', 'memos'];
    const rows = handle.db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('link_index','ai_memory','ai_cost_log','memos')",
      )
      .all();
    expect(rows.map(row => row.name)).toEqual([]);

    // 老库里这些表可能还在 —— 迁移必须真的把它们删掉，而不是留着不管。
    const legacy = new Database(join(dir, 'legacy.db'));
    legacy.exec(`
      CREATE TABLE schema_meta (version INTEGER PRIMARY KEY);
      INSERT INTO schema_meta(version) VALUES (32);
      CREATE TABLE link_index (from_id TEXT NOT NULL, to_id TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY(from_id, to_id, kind));
      CREATE TABLE ai_memory (id TEXT PRIMARY KEY, kind TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL, source_invocation_id TEXT);
      CREATE TABLE ai_cost_log (id INTEGER PRIMARY KEY AUTOINCREMENT, invocation_id TEXT NOT NULL, skill_id TEXT NOT NULL, model TEXT NOT NULL, duration_ms INTEGER NOT NULL, tokens_in INTEGER, tokens_out INTEGER, cost_usd REAL NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE memos (id TEXT PRIMARY KEY, todo_id TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
    `);
    legacy.close();
    const migrated = openDb(join(dir, 'legacy.db'));
    try {
      const leftover = migrated.db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('link_index','ai_memory','ai_cost_log','memos')",
        )
        .all();
      expect(leftover).toEqual([]);
      expect(migrated.db.prepare('SELECT MAX(version) AS version FROM schema_meta').get()).toEqual({ version: LATEST_SCHEMA_VERSION });
    } finally { migrated.close(); }
  });
});
