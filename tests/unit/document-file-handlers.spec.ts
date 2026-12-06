import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import {
  createOfficeTemplate,
  officeFileTypes,
} from '../../packages/desktop/app/main/files/office-templates';
import { TodoRepo } from '../../packages/desktop/app/main/files/todo-repo';
import { TaskDirectoryStore } from '../../packages/desktop/app/main/files/task-directories';
import {
  DocumentEditorBackendRegistry,
  DocumentImportRegistry,
  DocumentStore,
  LinkStore,
  TaskFileIndex,
} from '../../packages/desktop/app/main/files/documents';
import { TaskMetaStore } from '../../packages/desktop/app/main/files/task-meta';
import { registerDocumentHandlers } from '../../packages/desktop/app/main/ipc/document-handlers';
import {
  joinVersions,
  markdownVersionCodec,
} from '../../packages/desktop/app/main/files/document-versions';
import {
  drawingDocumentFileType,
  drawingVersionCodec,
  drawingVersionDescription,
} from '@ai-todo/plugin-editor-drawing/main';
import {
  mindMapDocumentFileType,
  mindMapImportConverter,
  mindMapVersionCodec,
} from '@ai-todo/plugin-editor-mindmap/main';

const harness = vi.hoisted(() => ({ handlers: new Map<string, (event: unknown, req: any) => any>(),
  pick: vi.fn(), open: vi.fn(), openWeb: vi.fn(), reveal: vi.fn(), broadcast: vi.fn(),
  /** Git 里那一份正文（版本基线）；null = 取不到基线。 */
  baseline: null as string | null }));
vi.mock('../../packages/desktop/app/main/ipc/router', () => ({
  register: (name: string, handler: any) => harness.handlers.set(name, handler),
  okResult: (data: unknown) => ({ ok: true, data }), failResult: (code: string, message: string) => ({ ok: false, code, message }),
}));
vi.mock('electron', () => ({ dialog: { showOpenDialog: harness.pick },
  BrowserWindow: { fromWebContents: () => null },
  shell: { openPath: harness.open, openExternal: harness.openWeb, showItemInFolder: harness.reveal } }));
vi.mock('../../packages/desktop/app/main/ipc/broadcast', () => ({ broadcastDataChanged: harness.broadcast }));
vi.mock('../../packages/desktop/app/main/git-history', () => ({ ensureGitRepo: async () => {}, commitAll: async () => null,
  findVersionCommit: async () => 'sha', findFileCommitAt: async () => 'sha',
  getFileAtSha: async () => harness.baseline }));
vi.mock('../../packages/desktop/app/main/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }));

describe('local document and link IPC', () => {
  let root: string; let taskId: string; let taskDir: string; let links: LinkStore;
  let taskMeta: TaskMetaStore;
  let pptTemplatePath: string | null;
  const describeVersion = vi.fn();
  const officeAvailable = vi.fn(() => true);
  const call = (name: string, req: any) => harness.handlers.get(name)!({ sender: {} }, req);
  it('hands only valid web URLs over to the system browser', async () => {
    expect(await call('link.openWeb', { url: 'https://example.test/文档?q=1#章节' })).toMatchObject({ ok: true });
    expect(harness.openWeb).toHaveBeenCalledWith('https://example.test/%E6%96%87%E6%A1%A3?q=1#%E7%AB%A0%E8%8A%82');
    for (const url of ['file:///C:/temp/a.html', 'javascript:alert(1)', 'https://user:pass@example.test/', 'https://']) {
      expect(await call('link.openWeb', { url })).toMatchObject({ ok: false, code: 'invalid_web_link' });
    }
    expect(harness.openWeb).toHaveBeenCalledTimes(1);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    harness.baseline = null;
    pptTemplatePath = null;
    root = mkdtempSync(join(tmpdir(), 'document-ipc-'));
    const todosDir = join(root, 'todos');
    taskMeta = new TaskMetaStore(todosDir);
    taskId = new TodoRepo(undefined, { store: taskMeta }).create({ title: '本地文件' }).id;
    const dirs = new TaskDirectoryStore(todosDir, taskMeta);
    taskDir = dirs.resolve(taskId);
    links = new LinkStore(taskMeta);
    const documentEditors = new DocumentEditorBackendRegistry();
    for (const type of officeFileTypes) documentEditors.registerCatalog(type);
    documentEditors.register({
      id: 'mindmap',
      kinds: ['mindmap'],
      fileTypes: [mindMapDocumentFileType],
      versionCodec: mindMapVersionCodec,
    });
    documentEditors.register({
      id: 'drawing',
      kinds: ['drawing'],
      fileTypes: [drawingDocumentFileType],
      versionCodec: drawingVersionCodec,
      versionDescription: drawingVersionDescription,
    });
    const importers = new DocumentImportRegistry();
    importers.register(mindMapImportConverter);
    const files = new TaskFileIndex(
      0,
      Date.now,
      () => documentEditors.catalogFileTypes(),
    );
    const documents = new DocumentStore(
      files,
      undefined,
      fileName => documentEditors.versionCodecForFileName(fileName),
    );
    registerDocumentHandlers(
      documents,
      links,
      id => dirs.resolve(id),
      todosDir,
      undefined,
      describeVersion,
      taskMeta,
      importers,
      documentEditors,
      officeAvailable,
      undefined,
      undefined,
      () => pptTemplatePath,
    );
  });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });
  it('creates Office files as task documents with unique names and IDs', async () => {
    for (const [kind, mainPart] of [
      ['docx', 'word/document.xml'],
      ['xlsx', 'xl/workbook.xml'],
      ['pptx', 'ppt/presentation.xml'],
    ]) {
      const request = { todoId: taskId, kind };
      const first = await call('document.create', request);
      const second = await call('document.create', request);
      expect(first.ok && second.ok).toBe(true);
      expect(second.data.fileName).not.toBe(first.data.fileName);
      const path = join(taskDir, first.data.fileName);
      const pack = await JSZip.loadAsync(readFileSync(path));
      expect(pack.file(mainPart)).not.toBeNull();
      expect(taskMeta.documentIdOf(taskId, first.data.fileName)).toBeTruthy();
      const document = { todoId: taskId, fileName: first.data.fileName };
      const opened = await call('document.read', document);
      expect(Buffer.from(opened.data.content, 'base64')).toEqual(readFileSync(path));
      const xml = await pack.file(mainPart)!.async('string');
      pack.file(mainPart, xml + '<!-- edited -->');
      const content = await pack.generateAsync({ type: 'base64' });
      expect(await call('document.write', { ...document, content, expectVersion: opened.data.version })).toMatchObject({ ok: true });
      expect((await call('document.read', document)).data.content).toBe(content);
      expect(await call('document.write', { ...document, content: opened.data.content, expectVersion: opened.data.version })).toMatchObject({ ok: false, code: 'version_conflict' });
    }
    officeAvailable.mockReturnValueOnce(false);
    const files = readdirSync(taskDir);
    expect(await call('document.create', { todoId: taskId, kind: 'docx' })).toMatchObject({ ok: false });
    expect(readdirSync(taskDir)).toEqual(files);
  });
  it('copies the selected PowerPoint template when creating a PPTX document', async () => {
    const templatePath = join(root, '品牌模板.pptx');
    const template = await JSZip.loadAsync(await createOfficeTemplate('pptx'));
    const presentationPath = 'ppt/presentation.xml';
    const presentation = await template.file(presentationPath)!.async('string');
    template.file(
      presentationPath,
      presentation.replace('</p:presentation>', '<!-- custom-template --></p:presentation>'),
    );
    const templateBytes = await template.generateAsync({ type: 'nodebuffer' });
    writeFileSync(templatePath, templateBytes);
    pptTemplatePath = templatePath;

    const created = await call('document.create', { todoId: taskId, kind: 'pptx' });
    expect(created).toMatchObject({ ok: true });
    const createdPath = join(taskDir, created.data.fileName);
    expect(readFileSync(createdPath).equals(templateBytes)).toBe(true);
    const pack = await JSZip.loadAsync(readFileSync(createdPath));
    expect(await pack.file(presentationPath)!.async('string')).toContain('custom-template');

    pptTemplatePath = join(root, 'missing.pptx');
    const before = readdirSync(taskDir);
    const failed = await call('document.create', { todoId: taskId, kind: 'pptx' });
    expect(failed).toMatchObject({ ok: false, code: 'document_create_failed' });
    expect(failed.message).toContain('PPT 模板不存在');
    expect(readdirSync(taskDir)).toEqual(before);
  });
  it('keeps the mind map UUID through a rename and rejects online version descriptions', async () => {
    const created = await call('document.create', { todoId: taskId, kind: 'mindmap' });
    const original = taskMeta.documentIdOf(taskId, created.data.fileName);
    expect(original).toBeTruthy();
    const renamed = await call('document.rename', { todoId: taskId, fileName: created.data.fileName, title: '新导图' });
    expect(taskMeta.documentIdOf(taskId, renamed.data.fileName)).toBe(original);
    const description = await call('document.versionSuggestDescription', { todoId: taskId, fileName: renamed.data.fileName });
    expect(description).toMatchObject({ ok: false, code: 'ai_unavailable' });
    expect(describeVersion).not.toHaveBeenCalled();
  });
  it('asks the installed drawing editor to prepare its own AI version context', async () => {
    describeVersion.mockResolvedValueOnce('新增了一个矩形');
    const created = await call('document.create', {
      todoId: taskId,
      kind: 'drawing',
      title: '架构图',
    });
    expect(created.ok).toBe(true);
    const result = await call('document.versionSuggestDescription', {
      todoId: taskId,
      fileName: created.data.fileName,
    });
    expect(result).toEqual({ ok: true, data: '新增了一个矩形' });
    expect(describeVersion).toHaveBeenCalledWith(expect.objectContaining({
      fileName: created.data.fileName,
      format: 'Excalidraw',
      firstVersion: true,
      instructions: expect.stringContaining('实际元素'),
    }));
  });
  it('refresh invalidates lists and open content after external edits without DB documents', async () => {
    await call('document.list', { todoId: taskId });
    writeFileSync(join(taskDir, '外部.md'), 'first');
    let result = await call('document.refresh', { todoId: taskId });
    expect(result.data.files.map((f: any) => f.fileName)).toContain('外部.md');
    expect(harness.broadcast).toHaveBeenCalledWith('content');
    expect(harness.broadcast).toHaveBeenCalledWith('drawings');
    writeFileSync(join(taskDir, '外部.md'), 'latest');
    result = await call('document.read', { todoId: taskId, fileName: '外部.md' });
    expect(result.data.content).toBe('latest');
  });
  it('picker and drag import copy files with collision protection and cancellation is a no-op', async () => {
    const path = join(root, '原文.md'); writeFileSync(path, '# source');
    harness.pick.mockResolvedValueOnce({ canceled: false, filePaths: [path] });
    const first = await call('document.import', { todoId: taskId });
    expect(first.data.files[0].fileName).toBe('原文.md');
    expect(harness.pick.mock.calls[0][0].filters[0].extensions).toEqual(['md', 'excalidraw', 'mindmap', 'xmind', 'opml']);
    const second = await call('document.import', { todoId: taskId, paths: [path] });
    expect(second.data.files[0].fileName).toBe('原文_1.md');
    expect(readFileSync(path, 'utf8')).toBe('# source');
    harness.pick.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect((await call('document.import', { todoId: taskId })).data.files).toEqual([]);
  });
  it('lists the current working copy only when the document changed after the latest version', async () => {
    const fileName = '笔记.md';
    const file = join(taskDir, fileName);
    const record = { version: 1, createdAt: Date.parse('2026-01-01T00:00:00.000Z'), description: '第一版' };
    // Git 里 v1 那一份正文。
    harness.baseline = joinVersions('第一版正文', [record], markdownVersionCodec);
    writeFileSync(file, joinVersions('第一版正文', [record], markdownVersionCodec));

    // 没改过 → 没有工作副本，面板里不该多出一条跟 v1 重复的条目。
    let list = await call('document.versionList', { todoId: taskId, fileName });
    expect(list.data.versions.map((v: { version: number }) => v.version)).toEqual([1]);
    expect(list.data.workingCopy).toBeNull();

    const draft = await call('document.versionList', { todoId: taskId, fileName, draftContent: '' });
    expect(draft.data.workingCopy.version).toBe(0);
    const unchanged = await call('document.versionList', { todoId: taskId, fileName });
    expect(unchanged.data.workingCopy).toBeNull();

    // 改了 → 出现工作副本，版本号 0，能读出当前正文。
    writeFileSync(file, joinVersions('改过的正文', [record], markdownVersionCodec));
    list = await call('document.versionList', { todoId: taskId, fileName });
    expect(list.data.workingCopy.version).toBe(0);
    expect(list.data.workingCopy.description).toBe('当前工作副本');
    const working = await call('document.versionRead', { todoId: taskId, fileName, version: 0 });
    expect(working.data.content).toBe('改过的正文');
    expect(working.data.available).toBe(true);
  });

  it('hides the working copy when the baseline cannot be read', async () => {
    const fileName = '笔记.md';
    const record = { version: 1, createdAt: Date.parse('2026-01-01T00:00:00.000Z'), description: '第一版' };
    writeFileSync(
      join(taskDir, fileName),
      joinVersions('正文', [record], markdownVersionCodec),
    );
    harness.baseline = null;
    const list = await call('document.versionList', { todoId: taskId, fileName });
    expect(list.data.workingCopy).toBeNull();
  });

  it('reports a version conflict as a readable failure instead of the raw expected/current pair', async () => {
    const fileName = '冲突.md';
    const file = join(taskDir, fileName);
    writeFileSync(file, '原始正文');
    const read = await call('document.read', { todoId: taskId, fileName });
    // 文件在应用外被改过 —— 编辑器手上的 expectVersion 过期了。
    writeFileSync(file, '外部改过的正文');
    const result = await call('document.write', {
      todoId: taskId, fileName, content: '编辑器正文', expectVersion: read.data.version,
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('version_conflict');
    // 原始串里的 expected / current 是正文哈希，给用户看没有意义。
    expect(result.message).not.toMatch(/expected \d+/);
    expect(result.message).not.toMatch(/version_conflict:/);
    expect(result.message).not.toMatch(/current \d+/);
    // 冲突时不能把编辑器的内容盖上去 —— 磁盘上的外部改动得留着。
    expect(readFileSync(file, 'utf8')).toBe('外部改过的正文');
  });

  it('refuses to record a version whose expected content no longer matches the file', async () => {
    const fileName = '笔记.md';
    writeFileSync(join(taskDir, fileName), '磁盘正文');
    const result = await call('document.versionCreate', {
      todoId: taskId, fileName, description: '第一版', expectedContent: '编辑器里的旧正文',
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('version_conflict');
  });

  it('local links reference source files and invoke the requested OS action without copying', async () => {
    const path = join(root, '外部 PDF.pdf'); writeFileSync(path, 'pdf');
    harness.pick.mockResolvedValueOnce({ canceled: false, filePaths: [path] });
    const selected = await call('link.pickFile', {});
    expect(selected.data.url).toBe(pathToFileURL(path).href);
    const link = links.add(taskId, selected.data.url, selected.data.title);
    harness.open.mockResolvedValue('');
    expect((await call('link.openLocal', { id: link.id, action: 'open' })).ok).toBe(true);
    expect(harness.open).toHaveBeenCalledWith(path);
    expect((await call('link.openLocal', { id: link.id, action: 'reveal' })).ok).toBe(true);
    expect(harness.reveal).toHaveBeenCalledWith(path);
    const directory = join(root, '资料目录');
    mkdirSync(directory);
    harness.pick.mockResolvedValueOnce({ canceled: false, filePaths: [directory] });
    const selectedDirectory = await call('link.pickFile', { kind: 'directory' });
    expect(harness.pick).toHaveBeenLastCalledWith(expect.objectContaining({ properties: ['openDirectory'] }));
    expect(selectedDirectory.data).toMatchObject({
      url: pathToFileURL(directory).href,
      title: '资料目录',
      localKind: 'directory',
    });
    const directoryLink = await call('link.add', {
      todoId: taskId,
      url: selectedDirectory.data.url,
      title: selectedDirectory.data.title,
      localKind: selectedDirectory.data.localKind,
    });
    expect(directoryLink.data.localKind).toBe('directory');
    expect((await call('link.openLocal', { id: directoryLink.data.id, action: 'open' })).ok).toBe(true);
    expect(harness.open).toHaveBeenLastCalledWith(directory);
    // 链接记录住在任务目录的 todo.json 里（v36 起），但它不是文档 ——
    // 目录里除了 todo.json 不该多出任何文件。
    expect(readdirSync(taskDir)).toEqual(['todo.json']);
    const web = links.add(taskId, 'https://example.com');
    expect((await call('link.openLocal', { id: web.id, action: 'open' })).ok).toBe(false);
    expect((await call('link.openLocal', { id: link.id, action: 'bad' })).ok).toBe(false);
  });
});
