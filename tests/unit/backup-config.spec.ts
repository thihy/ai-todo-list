// backup-service —— 配置文件必须随备份一起带走。
//
// 应用链接配置（应用 + 模板定义）住在 config.json，不在数据目录里。备份
// 只拷数据目录的话，还原后这些用户配置就全丢了 —— 所以 createBackup()
// 必须把配置文件也复制进备份目录，并在 manifest 里如实记录。
//
// 2.0 起没有数据库：清单记录的是数据布局版本（dataLayoutVersion）与各
// 文件段的字节数，sizes 里没有 db 这一段。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DATA_LAYOUT_VERSION } from '../../packages/desktop/app/shared/constants';
import { TodoRepo } from '../../packages/desktop/app/main/files/todo-repo';
import { TaskMetaStore } from '../../packages/desktop/app/main/files/task-meta';
import { DocumentStore } from '../../packages/desktop/app/main/files/documents';
import { TaskFileIndex } from '../../packages/desktop/app/main/files/task-files';
import {
  mindMapDocumentFileType,
  mindMapVersionCodec,
} from '@ai-todo/plugin-editor-mindmap/main';

vi.mock('electron', () => ({ app: { getVersion: () => '1.0.0-test' } }));

const { createBackup } = await import('../../packages/desktop/app/main/backup/backup-service');

describe('backup carries the user config file', () => {
  let root: string;
  let dest: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'todo-backup-src-'));
    dest = mkdtempSync(join(tmpdir(), 'todo-backup-dest-'));
    mkdirSync(join(root, 'todos'), { recursive: true });
    writeFileSync(join(root, 'todos', 'a.md'), '# 一条任务');
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(dest, { recursive: true, force: true });
  });

  it('reopens and edits a backed-up mind map with its original UUID', async () => {
    const todos = new TaskMetaStore(join(root, 'todos'));
    const task = new TodoRepo(undefined, { store: todos }).create({ title: '导图备份' });
    const files = new TaskFileIndex(5_000, Date.now, [mindMapDocumentFileType]);
    const docs = new DocumentStore(
      files,
      undefined,
      fileName => files.fileTypeForFileName(fileName)?.kind === 'mindmap'
        ? mindMapVersionCodec
        : null,
    );
    const taskDir = todos.requireDir(task.id);
    const file = docs.createFileOfKind(taskDir, 'mindmap', '思维导图');
    const id = todos.ensureDocumentId(task.id, file.fileName, file.kind);
    const backup = await createBackup({ rootDir: root, destDir: dest });
    const restored = new TaskMetaStore(join(backup.path, 'todos'));
    const restoredDir = restored.requireDir(task.id);
    expect(restored.documentIdOf(task.id, file.fileName)).toBe(id);
    const original = docs.read(task.id, file.fileName, restoredDir);
    const edited = '{"data":{"text":"恢复后编辑"},"children":[]}';
    docs.saveContent(restoredDir, task.id, file.fileName, edited, original.version);
    expect(docs.read(task.id, file.fileName, restoredDir).content).toBe(edited);
  });

  it('copies config.json into the backup and reports it in the manifest', async () => {
    const configPath = join(root, 'config.json');
    writeFileSync(
      configPath,
      JSON.stringify({ linkApplications: [{ id: 'obsidian', name: 'Obsidian' }] }),
    );

    const result = await createBackup({ rootDir: root, destDir: dest, configPath });
    const backedUp = join(result.path, 'config.json');

    expect(existsSync(backedUp)).toBe(true);
    // 内容原样带过去 —— 应用链接配置不能丢。
    expect(JSON.parse(readFileSync(backedUp, 'utf8')).linkApplications[0].id).toBe('obsidian');
    expect(result.manifest.sections.config).toBe(true);
    expect(result.manifest.sizes.config).toBeGreaterThan(0);
    // 2.0 的清单标记数据布局版本，而不是数据库 schema 版本。
    expect(result.manifest.dataLayoutVersion).toBe(DATA_LAYOUT_VERSION);
    expect(result.manifest).not.toHaveProperty('schemaVersion');
    // 没有数据库这一段。
    expect(result.manifest.sizes).not.toHaveProperty('db');
    // 总大小必须把配置算进去，否则 manifest 报告的字节数对不上磁盘。
    // 2.0 的备份只有三段：任务数据、AI 工作区、用户配置。
    expect(result.manifest.sizes).not.toHaveProperty('drawings');
    expect(result.manifest.sizes).not.toHaveProperty('attachments');
    expect(result.manifest.sizes.total).toBe(
      result.manifest.sizes.todos +
        result.manifest.sizes.config +
        result.manifest.sizes.aiWorkspace,
    );
    expect(result.manifest.sizes.todos).toBeGreaterThan(0);
  });

  it('reports the config section as absent when there is no config file', async () => {
    const result = await createBackup({
      rootDir: root,
      destDir: dest,
      configPath: join(root, 'missing-config.json'),
    });
    expect(result.manifest.sections.config).toBe(false);
    expect(result.manifest.sizes.config).toBe(0);
  });
});
