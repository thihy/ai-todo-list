// Markdown store: 文件就是正文，历史归 Git —— 这一层不碰 SQLite。
// Post-refactor: writes to {todosDir}/{slug}/progress.md.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ulid } from 'ulid';
import { MarkdownStore } from '../../packages/desktop/app/main/files/markdown';
import * as paths from '../../packages/desktop/app/main/files/paths';

let dir: string;
let md: MarkdownStore;
let todosDir: string;
let resolveTaskDir: (id: string) => string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'todo-list-md-'));
  todosDir = join(dir, 'todos');
  resolveTaskDir = (id: string) => paths.todoDir(todosDir, 'test', id);
  md = new MarkdownStore(todosDir, resolveTaskDir);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('MarkdownStore', () => {
  it('writes a body to {slug}/progress.md and reads it back', () => {
    const res = md.writeBody('todo1', '# Hello', undefined);
    expect(res.version).toBeGreaterThan(0);
    expect(md.readBody('todo1').markdown.trimEnd()).toBe('# Hello');
    const taskDir = md.filePathFor('todo1' as never);
    expect(existsSync(join(taskDir, 'progress.md'))).toBe(true);
  });

  it('versions the body by content hash', () => {
    const first = md.writeBody('todo1', 'a', undefined);
    expect(md.readBody('todo1').version).toBe(first.version);
    const second = md.writeBody('todo1', 'b', undefined);
    expect(second.version).not.toBe(first.version);
    expect(() => md.writeBody('todo1', 'c', first.version)).toThrow('version_conflict');
  });

  it('keeps no second copy of the body — the file is the only truth', () => {
    md.writeBody('todo1', '# 正文', undefined);
    const taskDir = md.filePathFor('todo1' as never);
    const entries = readdirSync(taskDir);
    // 只有正文文件 —— 没有数据库镜像，也没有索引文件。
    expect(entries).toEqual(['progress.md']);
    expect(readFileSync(join(taskDir, 'progress.md'), 'utf8')).toContain('# 正文');
  });

  it('keeps the version records inside the file when the body is rewritten', () => {
    const file = join(md.filePathFor('todo1' as never), 'progress.md');
    writeFileSync(file, '# 正文\n\n<!-- todo-list-versions\n1 | 2026-01-01T00:00:00.000Z | 初稿\n-->\n', 'utf8');
    // 上层只看到正文（块前那个换行是用户自己的内容，保留）。
    expect(md.readBody('todo1').markdown).toBe('# 正文\n');
    md.writeBody('todo1', '# 新正文', undefined);
    // 写回正文时版本记录原样带回，不会被抹掉。
    expect(readFileSync(file, 'utf8')).toContain('1 | 2026-01-01T00:00:00.000Z | 初稿');
    expect(md.readBody('todo1').markdown).toBe('# 新正文');
  });

  it('filePathFor returns the per-task dir', () => {
    const id = ulid();
    const p = md.filePathFor(id as never);
    expect(existsSync(p)).toBe(true);
    expect(p).toBe(md.filePathFor(id as never));
  });
});
