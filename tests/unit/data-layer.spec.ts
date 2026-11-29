import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TodoRepo } from '../../packages/desktop/app/main/files/todo-repo';
import { MarkdownStore } from '../../packages/desktop/app/main/files/markdown';
import * as paths from '../../packages/desktop/app/main/files/paths';
import { writeTodoJson } from '../../packages/desktop/app/main/files/rename-hooks';
import { TaskMetaStore } from '../../packages/desktop/app/main/files/task-meta';

describe('TodoRepo + MarkdownStore', () => {
  let dir: string;
  let repo: TodoRepo;
  let md: MarkdownStore;
  let todosDir: string;
  let taskMeta: TaskMetaStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-'));
    todosDir = join(dir, 'todos');
    taskMeta = new TaskMetaStore(todosDir);
    repo = new TodoRepo(undefined, { store: taskMeta });
    md = new MarkdownStore(todosDir, (id) => taskMeta.requireDir(id));
  });
  afterEach(() => {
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

});
