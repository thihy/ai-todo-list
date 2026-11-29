// 标签服务（v35 之后）：目录住在配置文件，任务↔标签关联住在 todo.json。
//
// 这里钉住跨存储边界的那些行为：
//   - 目录写进 config.json（重开还在），关联留在任务的 todo.json 里；
//   - 重命名只改有效任务，历史任务保留旧名字；
//   - 合并把源标签的有效关联搬走，并把源标签停用；
//   - 用量统计区分有效 / 历史任务，没人用的标签计数是 0。

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TodoRepo } from '../../packages/desktop/app/main/files/todo-repo';
import { SettingsStore } from '../../packages/desktop/app/main/settings/store';
import { TagService } from '../../packages/desktop/app/main/tags/tag-service';
import { TaskMetaStore } from '../../packages/desktop/app/main/files/task-meta';

let dataDir: string;
let todosDir: string;
let configDir: string;
let repo: TodoRepo;
let settings: SettingsStore;
let tags: TagService;
let taskMeta: TaskMetaStore;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'todo-tag-svc-data-'));
  todosDir = join(dataDir, 'todos');
  configDir = mkdtempSync(join(tmpdir(), 'todo-tag-svc-cfg-'));
  taskMeta = new TaskMetaStore(todosDir);
  repo = new TodoRepo(undefined, { store: taskMeta });
  settings = new SettingsStore(configDir);
  tags = new TagService(settings, taskMeta);
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(configDir, { recursive: true, force: true });
});

function tagNamesOf(todoId: string): string[] {
  return [...taskMeta.read(todoId).tags].sort();
}

describe('TagService', () => {
  it('stores the catalog in the config file and the associations in todo.json', () => {
    repo.create({ title: '写周报', tags: ['工作'] });

    // 目录里还没有 —— 任务上用过的名字要补进去。
    expect(settings.getTagCatalog()).toEqual([]);
    expect(tags.ensureFromTagsTable()).toEqual(['工作']);
    expect(settings.getTagCatalog().map((entry) => entry.name)).toEqual(['工作']);

    // 真的落盘了 —— 重开一个 store 还在。
    expect(new SettingsStore(configDir).getTagCatalog().map((entry) => entry.name)).toEqual([
      '工作',
    ]);

    // 关联住在任务自己的文件里。
    const todo = repo.list()[0]!;
    expect(tagNamesOf(todo.id)).toEqual(['工作']);
    expect(taskMeta.read(todo.id).tags).toEqual(['工作']);
  });

  it('renames a tag for valid tasks only and leaves historical tasks untouched', () => {
    const valid = repo.create({ title: '有效任务', tags: ['工作'] });
    const archived = repo.create({ title: '历史任务', tags: ['工作'] });
    repo.delete(archived.id);
    settings.setTagCatalog([{ name: '工作', color: '#112233', retiredAt: null }]);

    tags.rename('工作', '项目');

    // 有效任务的关联跟着改名，历史任务保留旧名字。
    expect(tagNamesOf(valid.id)).toEqual(['项目']);
    expect(tagNamesOf(archived.id)).toEqual(['工作']);

    // 目录：旧名消失、新名继承颜色。
    const catalog = settings.getTagCatalog();
    expect(catalog.map((entry) => entry.name)).toEqual(['项目']);
    expect(catalog[0]!.color).toBe('#112233');
  });

  it('refuses to rename onto an existing name', () => {
    settings.setTagCatalog([
      { name: '工作', color: '#111111', retiredAt: null },
      { name: '项目', color: '#222222', retiredAt: null },
    ]);
    expect(() => tags.rename('工作', '项目')).toThrow('已存在');
    // 目录没被动过。
    expect(settings.getTagCatalog().map((entry) => entry.name)).toEqual(['工作', '项目']);
  });

  it('merges tags into a target and retires the sources', () => {
    const todo = repo.create({ title: '任务', tags: ['旧', '目标'] });
    settings.setTagCatalog([
      { name: '旧', color: '#111111', retiredAt: null },
      { name: '目标', color: '#222222', retiredAt: null },
    ]);

    const result = tags.merge(['旧'], '目标');
    expect(result.affectedTodoIds).toEqual([todo.id]);
    expect(tagNamesOf(todo.id)).toEqual(['目标']);

    const catalog = settings.getTagCatalog();
    expect(catalog.find((entry) => entry.name === '目标')!.retiredAt).toBeNull();
    expect(catalog.find((entry) => entry.name === '旧')!.retiredAt).not.toBeNull();
  });

  it('recolors a tag and rejects invalid input', () => {
    settings.setTagCatalog([{ name: '工作', color: '#111111', retiredAt: null }]);
    tags.recolor('工作', '#ABCDEF');
    expect(settings.getTagCatalog()[0]!.color).toBe('#abcdef');
    expect(() => tags.recolor('工作', 'red')).toThrow('标签颜色格式无效');
    expect(() => tags.recolor('不存在', '#abcdef')).toThrow('不存在');
  });

  it('counts valid and historical usage and reports zero for unused tags', () => {
    const valid = repo.create({ title: '有效', tags: ['工作'] });
    const archived = repo.create({ title: '历史', tags: ['工作'] });
    repo.delete(archived.id);
    settings.setTagCatalog([
      { name: '工作', color: '#111111', retiredAt: null },
      { name: '没人用', color: '#222222', retiredAt: null },
    ]);

    const rows = tags.list();
    const work = rows.find((row) => row.name === '工作')!;
    expect(work.activeCount).toBe(1);
    expect(work.historicalCount).toBe(1);
    // 没人用的标签计数是 0（不是 1）。
    expect(rows.find((row) => row.name === '没人用')!.activeCount).toBe(0);
    expect(valid.id).toBeTruthy();
  });

  it('previews unused tags and skips a retire that gained a task meanwhile', () => {
    repo.create({ title: '任务', tags: ['用过'] });
    settings.setTagCatalog([
      { name: '用过', color: '#111111', retiredAt: null },
      { name: '没人用', color: '#222222', retiredAt: null },
    ]);

    const preview = tags.previewCleanup();
    expect(preview.unused.map((entry) => entry.name)).toEqual(['没人用']);

    // 预览之后这个标签又被用上了 → 停用动作必须跳过。
    repo.create({ title: '又一个任务', tags: ['没人用'] });
    const applied = tags.applyCleanup({ retire: ['没人用'] });
    expect(applied.skipped).toEqual([
      { name: '没人用', reason: 'stale_preview_has_valid_tasks' },
    ]);
    expect(settings.getTagCatalog().find((entry) => entry.name === '没人用')!.retiredAt).toBeNull();
  });

  it('reactivates a retired tag', () => {
    settings.setTagCatalog([{ name: '工作', color: '#111111', retiredAt: 1700000000000 }]);
    tags.reactivate('工作');
    expect(settings.getTagCatalog()[0]!.retiredAt).toBeNull();
  });
});
