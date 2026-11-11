import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocumentVersionStore, renameVersionHistory } from '../../src/main/files/document-versions';

describe('named document versions', () => {
  let dir: string;
  let versions: DocumentVersionStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'named-versions-'));
    versions = new DocumentVersionStore(() => dir);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it.each(['progress.md', '说明.md', '绘图.excalidraw'])('keeps immutable snapshots of %s without Git', fileName => {
    const first = fileName.endsWith('.md') ? '# 初稿' : '{"elements":[]}';
    writeFileSync(join(dir, fileName), first);
    const version = versions.create('task', fileName, '初稿', '完成第一阶段');
    writeFileSync(join(dir, fileName), 'later edits');
    expect(versions.read('task', fileName, version.id).content).toBe(first);
    expect(versions.list('task', fileName)).toEqual([version]);
    expect(versions.list('task', '其他.md')).toEqual([]);
  });

  it('moves history with the document name', () => {
    writeFileSync(join(dir, '旧名.md'), 'saved');
    const version = versions.create('task', '旧名.md', '阶段成果', '');
    renameVersionHistory(dir, '旧名.md', '新名.md');
    expect(versions.list('task', '旧名.md')).toEqual([]);
    expect(versions.read('task', '新名.md', version.id)).toMatchObject({ content: 'saved', fileName: '新名.md' });
  });

  it('rejects a concurrently changed document instead of snapshotting unexpected content', () => {
    writeFileSync(join(dir, 'progress.md'), 'external update');
    expect(() => versions.create('task', 'progress.md', '当前版本', '', 'my draft')).toThrow('已发生变化');
    expect(versions.list('task', 'progress.md')).toEqual([]);
  });

  it('rejects unsafe references and leaves no version after a missing document error', () => {
    expect(() => versions.create('task', '../outside.md', '名称', '')).toThrow();
    expect(() => versions.create('task', 'missing.md', '名称', '')).toThrow();
    expect(versions.list('task', 'missing.md')).toEqual([]);
    expect(() => versions.read('task', 'progress.md', '../x')).toThrow();
  });
});
