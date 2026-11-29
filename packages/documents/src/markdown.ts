// Progress doc file storage. Per-task layout (post-refactor):
//
//   {dataDir}/todos/{slug}/progress.md      ← 正文 + 末尾的版本记录块
//
// 这一层不依赖 SQLite：正文在文件里，历史在 Git 里。搜索在查询时回文件读片段
// （见 files/task-search.ts），不需要任何正文镜像。

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { relative, sep } from 'node:path';
import type { ULID } from '@ai-todo/contracts';
import { progressFile } from './document-paths.js';
import { fileVersion } from './documents.js';
import {
  joinVersions,
  markdownVersionCodec,
  splitVersions,
} from './document-versions.js';

export class MarkdownStore {
  constructor(
    private todosDir: string,
    /** Resolve the per-task directory for a given TODO id. Injected at
     *  construction time so this store stays file-only. */
    private resolveTaskDir: (id: ULID) => string,
  ) {
    mkdirSync(todosDir, { recursive: true });
  }

  /** Absolute path to the folder that holds the per-task sub-directories.
   *  Used by git-history wiring (commitOnSave, getFileLog, …) as the `.git/`
   *  parent. */
  get todosDirPath(): string {
    return this.todosDir;
  }

  /** The per-task dir for a given id. */
  filePathFor(id: ULID): string {
    return this.resolveTaskDir(id);
  }

  /** 正文相对 todos/ 仓库根的路径（git 用，正斜杠）。 */
  relPathFor(id: ULID): string {
    return relative(this.todosDir, progressFile(this.resolveTaskDir(id))).split(sep).join('/');
  }

  readBody(id: ULID): { markdown: string; version: number } {
    const path = progressFile(this.resolveTaskDir(id));
    const raw = existsSync(path) ? readFileSync(path, 'utf8') : '';
    const { body } = splitVersions(raw, markdownVersionCodec);
    // 版本号 = 正文内容的哈希。跟文档存储用同一把尺子，不依赖数据库自增列。
    return { markdown: body, version: fileVersion(body) };
  }

  writeBody(id: ULID, markdown: string, expectVersion?: number): { version: number; updatedAt: number } {
    const taskDir = this.resolveTaskDir(id);
    const path = progressFile(taskDir);
    const raw = existsSync(path) ? readFileSync(path, 'utf8') : '';
    const { body: currentBody, versions } = splitVersions(
      raw,
      markdownVersionCodec,
    );
    if (expectVersion != null) {
      const current = fileVersion(currentBody);
      if (current !== expectVersion) {
        throw new Error(`version_conflict: expected ${expectVersion}, current ${current}`);
      }
    }
    // 调用方只给正文；版本记录块由文件自己带，写回时原样拼回去。
    const { body } = splitVersions(markdown, markdownVersionCodec);
    mkdirSync(taskDir, { recursive: true });
    writeFileSync(
      path,
      joinVersions(body, versions, markdownVersionCodec),
      'utf8',
    );
    const updatedAt = Date.now();
    return { version: fileVersion(body), updatedAt };
  }
}
