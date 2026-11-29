// 文档版本记录：住在原文档里（Markdown 尾部注释块 / 绘图顶层字段），
// 不再另存 JSON 信封，也不再存正文副本 —— 正文由 Git 历史承载。

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  hasWorkingCopy,
  joinVersions,
  markdownVersionCodec,
  nextVersionNumber,
  readDocumentVersions,
  sameBody,
  splitVersions,
  writeDocumentVersions,
} from '../../packages/desktop/app/main/files/document-versions';
import { drawingVersionCodec } from '@ai-todo/plugin-editor-drawing/main';
import { mindMapVersionCodec } from '@ai-todo/plugin-editor-mindmap/main';

const V1 = { version: 1, createdAt: Date.parse('2026-01-01T00:00:00.000Z'), description: '第一阶段' };

describe('document version records live inside the document', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'doc-versions-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('round-trips markdown records through the file tail block', () => {
    const body = '# 初稿\n';
    const file = joinVersions(body, [V1], markdownVersionCodec);
    expect(file).toContain('<!-- todo-list-versions');
    expect(file).toContain('1 | 2026-01-01T00:00:00.000Z | 第一阶段');
    const split = splitVersions(file, markdownVersionCodec);
    expect(split.body).toBe(body);
    expect(split.versions).toEqual([V1]);
  });

  it('round-trips drawing records through the top-level field', () => {
    const scene = '{"elements":[],"appState":{}}';
    const file = joinVersions(scene, [V1], drawingVersionCodec);
    expect(JSON.parse(file).versions).toHaveLength(1);
    const split = splitVersions(file, drawingVersionCodec);
    expect(JSON.parse(split.body)).toEqual(JSON.parse(scene));
    expect(split.versions).toEqual([V1]);
  });

  it('keeps the mind map version ledger outside the editable node tree', () => {
    const body = '{"data":{"text":"中心主题"},"children":[]}';
    const file = joinVersions(body, [V1], mindMapVersionCodec);
    expect(JSON.parse(file).versions).toHaveLength(1);
    expect(splitVersions(file, mindMapVersionCodec)).toEqual({ body, versions: [V1] });
  });

  it('leaves a body that merely mentions the marker alone', () => {
    const body = '正文里提到 <!-- todo-list-versions 但不是版本块\n';
    const split = splitVersions(body, markdownVersionCodec);
    expect(split.body).toBe(body);
    expect(split.versions).toEqual([]);
  });

  it('escapes separators and newlines in descriptions', () => {
    const versions = [{ version: 1, createdAt: 0, description: 'a | b\nc --> d' }];
    const file = joinVersions('body', versions, markdownVersionCodec);
    expect(
      splitVersions(file, markdownVersionCodec).versions[0]!.description,
    ).toBe('a | b\nc --> d');
  });

  it('numbers versions automatically', () => {
    expect(nextVersionNumber([])).toBe(1);
    expect(nextVersionNumber([V1, { ...V1, version: 3 }])).toBe(4);
  });

  it('stores and reads records from the task directory file', () => {
    writeFileSync(join(dir, 'progress.md'), '# 正文\n', 'utf8');
    expect(
      readDocumentVersions(dir, 'progress.md', markdownVersionCodec).versions,
    ).toEqual([]);
    writeDocumentVersions(
      dir,
      'progress.md',
      '# 正文',
      [V1],
      markdownVersionCodec,
    );
    const file = readFileSync(join(dir, 'progress.md'), 'utf8');
    expect(file).toContain('第一阶段');
    expect(
      readDocumentVersions(dir, 'progress.md', markdownVersionCodec),
    ).toEqual({ body: '# 正文', versions: [V1] });
  });

  it('compares bodies structurally for drawings', () => {
    expect(
      sameBody('{"elements":[]}', '{"elements":[]}', drawingVersionCodec),
    ).toBe(true);
    expect(sameBody('a', 'b', markdownVersionCodec)).toBe(false);
  });

  it('reports a working copy only when the body differs from the latest version', () => {
    expect(hasWorkingCopy('body', 'body', markdownVersionCodec)).toBe(false);
    expect(hasWorkingCopy('body', 'other', markdownVersionCodec)).toBe(true);
    // 基线取不到（Git 不可用）就判断不了有没有改动 —— 不显示工作副本。
    expect(hasWorkingCopy('body', null, markdownVersionCodec)).toBe(false);
    // 绘图按 JSON 结构比：键序不同也算没改。
    expect(
      hasWorkingCopy(
        '{"elements":[]}',
        '{"elements":[]}',
        drawingVersionCodec,
      ),
    ).toBe(false);
  });
});
