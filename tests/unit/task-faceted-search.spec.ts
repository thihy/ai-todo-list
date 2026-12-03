import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TodoRepo } from '../../packages/desktop/app/main/files/todo-repo';
import { MarkdownStore } from '../../packages/desktop/app/main/files/markdown';
import { TaskMetaStore } from '../../packages/desktop/app/main/files/task-meta';

function packagedRipgrepPath(): string | undefined {
  if (process.platform !== 'win32' || process.arch !== 'x64') return undefined;
  try {
    const require = createRequire(import.meta.url);
    const packagePath = require.resolve('@vscode/ripgrep-win32-x64/package.json');
    const rgPath = join(packagePath, '..', 'bin', 'rg.exe');
    return existsSync(rgPath) ? rgPath : undefined;
  } catch {
    return undefined;
  }
}

describe('faceted task search', () => {
  let root: string;
  let todosDir: string;
  let taskMeta: TaskMetaStore;
  let repo: TodoRepo;
  let md: MarkdownStore;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'todo-list-search-'));
    todosDir = join(root, 'todos');
    taskMeta = new TaskMetaStore(todosDir);
    repo = new TodoRepo(undefined, { store: taskMeta, rgPath: packagedRipgrepPath() });
    md = new MarkdownStore(todosDir, (id) => taskMeta.requireDir(id));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('returns facets, searches document bodies, and finds archived tasks', async () => {
    const title = repo.create({ title: '季度复盘计划', tags: ['工作'] });
    const body = repo.create({ title: '准备材料', tags: ['工作'] });
    const drawing = repo.create({ title: '架构图', tags: ['学习'] });
    const archived = repo.create({ title: '旧季度复盘', tags: ['历史'] });

    md.writeBody(title.id, 'OKR 决议与负责人');
    md.writeBody(body.id, '整理 OKR 进度和风险项');
    md.writeBody(archived.id, '历史 OKR 数据');
    const taskDir = taskMeta.requireDir(drawing.id);
    writeFileSync(
      join(taskDir, '架构图.excalidraw'),
      JSON.stringify({ elements: [{ text: 'OKR 风险链路' }] }),
      'utf8',
    );
    repo.update(archived.id, { archivedAt: Date.now() });
    taskMeta.update(title.id, (meta) => {
      meta.links = [{
        id: 'link-1',
        todoId: title.id,
        title: 'OKR 文档链接',
        url: 'https://example.com/okr',
        description: '季度复盘资料',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }];
    });

    const result = await repo.searchDetailed('OKR', 20, {
      filters: { scope: 'all' },
    });

    expect(result.total).toBe(4);
    expect(result.groups).toEqual([
      { kind: 'document', count: 4 },
      { kind: 'link', count: 1 },
    ]);
    expect(result.hits.filter((hit) => hit.kind === 'document').map((hit) => hit.todo.id).sort())
      .toEqual([archived.id, body.id, drawing.id, title.id].sort());
    const linkHit = result.hits.find((hit) => hit.kind === 'link');
    expect(linkHit?.todo.id).toBe(title.id);
    expect(linkHit?.linkId).toBe('link-1');
    expect(linkHit?.linkUrl).toBe('https://example.com/okr');
    expect(result.facets.scope).toEqual([
      { value: 'active', count: 3 },
      { value: 'archived', count: 1 },
      { value: 'all', count: 4 },
    ]);

    const activeOnly = await repo.searchDetailed('OKR', 20, {
      filters: { scope: 'active' },
    });
    expect(activeOnly.total).toBe(3);

    const archivedOnly = await repo.searchDetailed('季度', 20, {
      filters: { scope: 'archived', tags: ['历史'] },
    });
    expect(archivedOnly.total).toBe(1);
    expect(archivedOnly.hits[0]?.todo.id).toBe(archived.id);
    expect(archivedOnly.hits[0]?.todo.title).toBe('旧季度复盘');
  });

  it('matches document file names and shows the source without body content', async () => {
    const task = repo.create({ title: '演示汇报', tags: ['工作'] });
    const taskDir = taskMeta.requireDir(task.id);
    writeFileSync(join(taskDir, 'PowerPoint_演示文稿.pptx'), 'not-indexed-body', 'utf8');
    taskMeta.refresh(task.id, [{
      fileName: 'PowerPoint_演示文稿.pptx',
      kind: 'presentation',
    }]);

    const result = await repo.searchDetailed('文稿', 20, {
      filters: { scope: 'all' },
    });

    expect(result.total).toBe(1);
    expect(result.hits[0]?.todo.id).toBe(task.id);
    expect(result.hits[0]?.contentHit).toBe(false);
    expect(result.hits[0]?.documentName).toBe('PowerPoint_演示文稿.pptx');
    expect(result.hits[0]?.snippet).toBe('');
  });

  it('keeps an empty query empty and recomputes conditional facet counts', async () => {
    const workLow = repo.create({
      title: '季度检索 A',
      status: 'doing',
      priority: 'low',
      tags: ['工作'],
    });
    const workHigh = repo.create({
      title: '季度检索 B',
      status: 'doing',
      priority: 'high',
      tags: ['工作'],
    });
    const learningHigh = repo.create({
      title: '季度检索 C',
      status: 'next',
      priority: 'high',
      tags: ['学习'],
    });
    md.writeBody(workLow.id, '共同检索词');
    md.writeBody(workHigh.id, '共同检索词');
    md.writeBody(learningHigh.id, '共同检索词');

    const empty = await repo.searchDetailed('', 20, {
      filters: { scope: 'all' },
    });
    expect(empty.total).toBe(0);
    expect(empty.hits).toEqual([]);
    expect(empty.facets.scope.every((facet) => facet.count === 0)).toBe(true);
    expect(empty.facets.status.every((facet) => facet.count === 0)).toBe(true);
    expect(empty.facets.priority.every((facet) => facet.count === 0)).toBe(true);

    const doing = await repo.searchDetailed('共同检索词', 20, {
      filters: { scope: 'all', status: ['doing'] },
    });
    expect(doing.facets.status).toEqual([
      { value: 'next', count: 1 },
      { value: 'doing', count: 2 },
      { value: 'done', count: 0 },
      { value: 'cancelled', count: 0 },
      { value: 'blocked', count: 0 },
    ]);
    expect(doing.facets.priority).toEqual([
      { value: 'very-low', count: 0 },
      { value: 'low', count: 1 },
      { value: 'medium', count: 0 },
      { value: 'high', count: 1 },
      { value: 'very-high', count: 0 },
    ]);
    expect(doing.facets.tags).toEqual([
      { value: '工作', count: 2 },
    ]);
    expect(doing.facets.scope).toEqual([
      { value: 'active', count: 2 },
      { value: 'archived', count: 0 },
      { value: 'all', count: 2 },
    ]);

    const learning = await repo.searchDetailed('共同检索词', 20, {
      filters: { scope: 'all', tags: ['学习'] },
    });
    expect(learning.total).toBe(1);
    expect(learning.facets.status.find((facet) => facet.value === 'next')?.count).toBe(1);
    expect(learning.facets.status.find((facet) => facet.value === 'doing')?.count).toBe(0);
    expect(learning.facets.priority.find((facet) => facet.value === 'high')?.count).toBe(1);
    expect(learning.facets.tags).toEqual([
      { value: '工作', count: 2 },
      { value: '学习', count: 1 },
    ]);
  });

  it('classifies attachment filename matches separately from tasks', async () => {
    const task = repo.create({ title: '设计评审' });
    const attachmentDir = taskMeta.requireDir(task.id);
    mkdirSync(join(attachmentDir, 'attachments'), { recursive: true });
    const attachmentId = '01M8VM34HQGMTZD03G0AM9SP1V';
    const attachmentPath = join(
      attachmentDir,
      'attachments',
      `${attachmentId}-设计评审资料.pdf.bin`,
    );
    writeFileSync(attachmentPath, 'attachment', 'utf8');
    taskMeta.update(task.id, (meta) => {
      meta.attachments = [{
        id: attachmentId,
        todoId: task.id,
        filePath: attachmentPath,
        mime: 'application/pdf',
        createdAt: Date.now(),
      }];
    });

    const result = await repo.searchDetailed('评审资料', 20, {
      filters: { scope: 'all' },
    });

    expect(result.total).toBe(1);
    expect(result.groups).toEqual([{ kind: 'attachment', count: 1 }]);
    expect(result.hits[0]?.kind).toBe('attachment');
    expect(result.hits[0]?.attachmentId).toBe(attachmentId);
    expect(result.hits[0]?.sourceTitle).toBe('设计评审资料.pdf');
    expect(result.hits[0]?.sourceSubtitle).toBe('application/pdf');
  });
});
