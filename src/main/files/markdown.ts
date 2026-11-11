// Progress doc file storage. Per-task layout (post-refactor):
//
//   {dataDir}/todos/{slug}/progress.md      ← 正文 + 末尾的版本记录块
//
// 这一层不依赖 SQLite：正文在文件里，历史在 Git 里。搜索用的正文镜像由 DB 层
// 通过 mirrorBody 回调同步 —— 文件存储只管文件，数据库只管任务元数据。

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { relative, sep } from 'node:path';
import type { ULID } from '../../shared/todo-types';
import { PROGRESS_FILE_NAME, progressFile } from './paths';
import { fileVersion } from './documents';
import { joinVersions, splitVersions } from './document-versions';

export class MarkdownStore {
  constructor(
    private todosDir: string,
    /** Resolve the per-task directory for a given TODO id. Injected at
     *  construction time so this store stays file-only. */
    private resolveTaskDir: (id: ULID) => string,
    /** 正文落盘后同步 FTS 镜像（搜索片段用）。镜像归数据库层，文件层不碰 SQLite。 */
    private mirrorBody?: (id: ULID, body: string) => void,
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
    const { body } = splitVersions(PROGRESS_FILE_NAME, raw);
    // 版本号 = 正文内容的哈希。跟文档存储用同一把尺子，不依赖数据库自增列。
    return { markdown: body, version: fileVersion(body) };
  }

  writeBody(id: ULID, markdown: string, expectVersion?: number): { version: number; updatedAt: number } {
    const taskDir = this.resolveTaskDir(id);
    const path = progressFile(taskDir);
    const raw = existsSync(path) ? readFileSync(path, 'utf8') : '';
    const { body: currentBody, versions } = splitVersions(PROGRESS_FILE_NAME, raw);
    if (expectVersion != null) {
      const current = fileVersion(currentBody);
      if (current !== expectVersion) {
        throw new Error(`version_conflict: expected ${expectVersion}, current ${current}`);
      }
    }
    // 调用方只给正文；版本记录块由文件自己带，写回时原样拼回去。
    const { body } = splitVersions(PROGRESS_FILE_NAME, markdown);
    mkdirSync(taskDir, { recursive: true });
    writeFileSync(path, joinVersions(PROGRESS_FILE_NAME, body, versions), 'utf8');
    const updatedAt = Date.now();
    this.mirrorBody?.(id, body);
    return { version: fileVersion(body), updatedAt };
  }
}
