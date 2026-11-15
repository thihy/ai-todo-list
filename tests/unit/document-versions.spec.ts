// 文档版本记录：住在原文档里（Markdown 尾部注释块 / 绘图顶层字段），
// 不再另存 JSON 信封，也不再存正文副本 —— 正文由 Git 历史承载。

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  hasWorkingCopy,
  joinVersions,
  nextVersionNumber,
  readDocumentVersions,
  sameBody,
  splitVersions,
  writeDocumentVersions,
} from '../../src/main/files/document-versions';

const V1 = { version: 1, createdAt: Date.parse('2026-01-01T00:00:00.000Z'), description: '第一阶段' };

describe('document version records live inside the document', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'doc-versions-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('round-trips markdown records through the file tail block', () => {
    const body = '# 初稿\n';
    const file = joinVersions('progress.md', body, [V1]);
    expect(file).toContain('<!-- todo-list-versions');
    expect(file).toContain('1 | 2026-01-01T00:00:00.000Z | 第一阶段');
    const split = splitVersions('progress.md', file);
    expect(split.body).toBe(body);
    expect(split.versions).toEqual([V1]);
  });

  it('round-trips drawing records through the top-level field', () => {
    const scene = '{"elements":[],"appState":{}}';
    const file = joinVersions('绘图.excalidraw', scene, [V1]);
    expect(JSON.parse(file).versions).toHaveLength(1);
    const split = splitVersions('绘图.excalidraw', file);
    expect(JSON.parse(split.body)).toEqual(JSON.parse(scene));
    expect(split.versions).toEqual([V1]);
  });

  it('leaves a body that merely mentions the marker alone', () => {
    const body = '正文里提到 <!-- todo-list-versions 但不是版本块\n';
    const split = splitVersions('progress.md', body);
    expect(split.body).toBe(body);
    expect(split.versions).toEqual([]);
  });

  it('escapes separators and newlines in descriptions', () => {
    const versions = [{ version: 1, createdAt: 0, description: 'a | b\nc --> d' }];
    const file = joinVersions('progress.md', 'body', versions);
    expect(splitVersions('progress.md', file).versions[0]!.description).toBe('a | b\nc --> d');
  });

  it('numbers versions automatically', () => {
    expect(nextVersionNumber([])).toBe(1);
    expect(nextVersionNumber([V1, { ...V1, version: 3 }])).toBe(4);
  });

  it('stores and reads records from the task directory file', () => {
    writeFileSync(join(dir, 'progress.md'), '# 正文\n', 'utf8');
    expect(readDocumentVersions(dir, 'progress.md').versions).toEqual([]);
    writeDocumentVersions(dir, 'progress.md', '# 正文', [V1]);
    const file = readFileSync(join(dir, 'progress.md'), 'utf8');
    expect(file).toContain('第一阶段');
    expect(readDocumentVersions(dir, 'progress.md')).toEqual({ body: '# 正文', versions: [V1] });
  });

  it('compares bodies structurally for drawings', () => {
    expect(sameBody('绘图.excalidraw', '{"elements":[]}', '{"elements":[]}')).toBe(true);
    expect(sameBody('progress.md', 'a', 'b')).toBe(false);
  });

  it('reports a working copy only when the body differs from the latest version', () => {
    expect(hasWorkingCopy('progress.md', 'body', 'body')).toBe(false);
    expect(hasWorkingCopy('progress.md', 'body', 'other')).toBe(true);
    // 基线取不到（Git 不可用）就判断不了有没有改动 —— 不显示工作副本。
    expect(hasWorkingCopy('progress.md', 'body', null)).toBe(false);
    // 绘图按 JSON 结构比：键序不同也算没改。
    expect(hasWorkingCopy('绘图.excalidraw', '{"elements":[]}', '{"elements":[]}')).toBe(false);
  });
});
