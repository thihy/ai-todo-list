// 进展描述（progress note）的落盘回归。
//
// 用户流程：拖动进度条 → 弹层里写一句描述 → 回车。界面当场显示了描述，
// 但重新打开任务就没了 —— 「添加进展描述好像录入不成功」。
//
// 根因在 FileProgressLog.updateNote：它算出了带新备注的条目，却把**旧**
// 条目写回 todo.json，于是返回值是对的、文件是错的。

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TodoRepo } from '../../packages/desktop/app/main/files/todo-repo';
import { FileProgressLog, TaskMetaStore } from '../../packages/desktop/app/main/files/task-meta';
import { newId } from '../../packages/desktop/app/main/ids';

describe('进展描述落盘', () => {
  let directory: string;
  let todosDir: string;
  let repo: TodoRepo;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'progress-note-'));
    todosDir = join(directory, 'todos');
    repo = open();
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  /** 打开一个仓储 —— 必须注入文件版 progressLog，否则时间线只活在内存里。 */
  function open(): TodoRepo {
    const store = new TaskMetaStore(todosDir);
    return new TodoRepo(undefined, { store, progressLog: new FileProgressLog(store, newId) });
  }

  /** 重新打开 store —— 描述必须真的写进了 todo.json，而不是只在内存里。 */
  function reopen(): TodoRepo {
    return open();
  }

  it('给已有进展条目补写描述后，重新打开任务描述还在', () => {
    const todo = repo.create({ title: '任务' });
    const entry = repo.logProgress(todo.id, 40).entry;
    expect(entry.note).toBeNull();

    const updated = repo.updateProgressNote(entry.id, '把登录页的表单校验补上');
    expect(updated?.note).toBe('把登录页的表单校验补上');

    const reopened = reopen();
    expect(reopened.listProgress(todo.id)[0]?.note).toBe('把登录页的表单校验补上');
  });

  it('带备注记录进展时，描述同样写进 todo.json', () => {
    const todo = repo.create({ title: '任务' });
    repo.logProgress(todo.id, 30, '先把接口调通');
    expect(reopen().listProgress(todo.id)[0]?.note).toBe('先把接口调通');
  });

  it('清空描述会把备注置空并落盘', () => {
    const todo = repo.create({ title: '任务' });
    const entry = repo.logProgress(todo.id, 30, '先把接口调通').entry;
    expect(repo.updateProgressNote(entry.id, null)?.note).toBeNull();
    expect(reopen().listProgress(todo.id)[0]?.note).toBeNull();
  });

  it('改描述不会动到百分比和时间戳', () => {
    const todo = repo.create({ title: '任务' });
    const entry = repo.logProgress(todo.id, 30, '先把接口调通').entry;
    const updated = repo.updateProgressNote(entry.id, '改过的描述');
    expect(updated?.percent).toBe(entry.percent);
    expect(updated?.createdAt).toBe(entry.createdAt);
  });
});
