// Local files own document names, existence and current content. Git owns history.
import type Database from 'better-sqlite3';
import { copyFileSync, constants, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createHash } from 'node:crypto';
import { newId } from '../db/schema';
import type { TaskFileEntry, TodoLink, ULID } from '../../shared/todo-types';
import type { AppLinkSnapshot, DirectAppLink } from '../../shared/app-links';
import { allocateFileName, DEFAULT_NOTE_TITLE, noteFileName, PROGRESS_FILE_NAME } from './paths';
import { TaskFileIndex } from './task-files';
import { joinVersions, splitVersions } from './document-versions';
interface LinkRow {
  app_link_json?: string | null;
  id: string;
  todo_id: string;
  title: string | null;
  url: string;
  description: string | null;
  created_at: number;
  updated_at: number;
}

function rowToLink(row: LinkRow): TodoLink {
  const metadata = row.app_link_json
    ? JSON.parse(row.app_link_json) as AppLinkSnapshot | { direct: DirectAppLink }
    : null;
  const direct = metadata && 'direct' in metadata ? metadata.direct : undefined;
  return {
    id: row.id,
    todoId: row.todo_id,
    title: row.title,
    url: row.url,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    appLink: metadata && 'app' in metadata ? metadata : null,
    ...(direct ? { directAppLink: direct } : {}),
  };
}

export function fileVersion(content: string): number {
  return parseInt(createHash('sha256').update(content).digest('hex').slice(0, 12), 16);
}
export function assertDocumentName(name: string): void {
  if (!name || basename(name) !== name || /[/\\\\:\x00]/.test(name) || name.startsWith('.') || !/\.(md|excalidraw)$/i.test(name)) {
    throw new Error('仅支持任务目录中的 .md 和 .excalidraw 文件');
  }
}
export class DocumentStore {
  constructor(private files = new TaskFileIndex(),
    private resolveTaskDir?: (id: ULID) => string,
    /** 正文落盘后同步 FTS 镜像（搜索片段用）。镜像归数据库层，文件层不碰 SQLite。 */
    private mirrorBody?: (id: ULID, body: string) => void) {}
  takenNames(dir: string): Set<string> { return this.files.takenNames(dir); }
  listFiles(dir: string): TaskFileEntry[] { return this.files.list(dir); }
  refreshFiles(dir: string): TaskFileEntry[] {
    this.files.invalidate(dir);
    return this.files.list(dir);
  }
  createNoteFile(dir: string, title?: string | null): TaskFileEntry {
    const name = allocateFileName(dir, noteFileName(title?.trim() || DEFAULT_NOTE_TITLE), this.takenNames(dir));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), '', { encoding: 'utf8', flag: 'wx' });
    this.files.invalidate(dir);
    return this.files.find(dir, name)!;
  }
  importFiles(dir: string, sources: string[]): TaskFileEntry[] {
    if (!Array.isArray(sources) || !sources.length) throw new Error('请选择本地文档');
    for (const source of sources) {
      assertDocumentName(basename(source));
      if (!statSync(source).isFile()) throw new Error('只能导入文件');
    }
    mkdirSync(dir, { recursive: true });
    const copied: string[] = [];
    try {
      for (const source of sources) {
        const name = allocateFileName(dir, basename(source), this.takenNames(dir));
        copyFileSync(source, join(dir, name), constants.COPYFILE_EXCL);
        copied.push(name);
        this.files.invalidate(dir);
      }
    } catch (error) {
      for (const name of copied) unlinkSync(join(dir, name));
      this.files.invalidate(dir);
      throw error;
    }
    return copied.map((name) => this.files.find(dir, name)!);
  }
  removeFile(dir: string, name: string): void {
    assertDocumentName(name);
    unlinkSync(join(dir, name));
    this.files.invalidate(dir);
  }
  renameFile(dir: string, name: string, title: string): string {
    assertDocumentName(name);
    if (name === PROGRESS_FILE_NAME) return name;
    const taken = this.takenNames(dir);
    taken.delete(name);
    const target = allocateFileName(dir, noteFileName(title), taken, name);
    if (target === name) return name;
    try { renameSync(join(dir, name), join(dir, target)); } catch { return name; }
    // 版本记录块在文件内部，改名 = 搬文件，记录自己跟着走，不用另搬。
    this.files.invalidate(dir);
    return target;
  }
  writeToFile(dir: string, name: string, content: string): void {
    assertDocumentName(name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), content, 'utf8');
    this.files.invalidate(dir);
  }
  ensureDefaultDocs(_id: ULID, dir: string): void {
    mkdirSync(dir, { recursive: true });
    if (!existsSync(join(dir, PROGRESS_FILE_NAME))) {
      writeFileSync(join(dir, PROGRESS_FILE_NAME), '', { encoding: 'utf8', flag: 'wx' });
      this.files.invalidate(dir);
    }
  }
  read(id: ULID, name: string, dir?: string): { content: string; version: number } {
    assertDocumentName(name);
    const directory = dir ?? this.resolveTaskDir?.(id);
    if (!directory) throw new Error('task_directory_required');
    const raw = readFileSync(join(directory, name), 'utf8');
    // 版本记录块是文件自己的一部分，对上层只暴露正文。
    const { body } = splitVersions(name, raw);
    return { content: body, version: fileVersion(body) };
  }
  saveContent(dir: string, id: ULID, name: string, content: string, expected?: number): { version: number; updatedAt: number } {
    assertDocumentName(name);
    const raw = existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '';
    const { body: currentBody, versions } = splitVersions(name, raw);
    if (expected !== undefined) {
      const current = fileVersion(currentBody);
      if (expected !== current) throw new Error(`version_conflict: expected ${expected}, current ${current}`);
    }
    // 调用方只给正文；版本记录块由文件自己带，写回时原样拼回去。
    const { body } = splitVersions(name, content);
    this.writeToFile(dir, name, joinVersions(name, body, versions));
    const updatedAt = Date.now();
    if (name === PROGRESS_FILE_NAME) this.mirrorBody?.(id, body);
    return { version: fileVersion(body), updatedAt };
  }
}

// ----- 链接 -----
//
// 链接不是文档:它没有文件,吃不了「文件名 = 标签」那套规则,所以它有自己
// 的表 todo_links(schema v21 从 task_documents 里搬过来的)。数据模型很简单,
// 没有版本历史 —— 改链接就是改这一行。

export class LinkStore {
  constructor(private db: Database.Database) {}

  /** 按添加顺序(旧 → 新)列出任务的所有链接。 */
  list(todoId: ULID): TodoLink[] {
    return this.db
      .prepare<[ULID], LinkRow>(
        'SELECT * FROM todo_links WHERE todo_id = ? ORDER BY created_at ASC, id ASC',
      )
      .all(todoId)
      .map(rowToLink);
  }

  get(id: ULID): TodoLink | null {
    const row = this.db
      .prepare<[ULID], LinkRow>(
        'SELECT * FROM todo_links WHERE id = ?',
      )
      .get(id);
    return row ? rowToLink(row) : null;
  }

  /** 新增一条链接。url 是唯一必填项 —— 标题缺失时调用方(UI)会退回用
   *  hostname，存进来的一定是可读的名字。 */
  add(
    todoId: ULID,
    url: string,
    title?: string | null,
    description?: string | null,
    appLink?: AppLinkSnapshot | null,
    directAppLink?: DirectAppLink,
  ): TodoLink {
    const id = newId();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO todo_links (id, todo_id, title, url, description, created_at, updated_at, app_link_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, todoId, title ?? null, url, description ?? null, now, now,
        appLink ? JSON.stringify(appLink) : directAppLink ? JSON.stringify({ direct: directAppLink }) : null);
    return this.get(id)!;
  }

  remove(id: ULID): void {
    this.db.prepare('DELETE FROM todo_links WHERE id = ?').run(id);
  }
  update(id: string, title: string, description: string, url: string, snapshot?: AppLinkSnapshot): TodoLink {
    if (!this.get(id)) throw Error('链接不存在');
    this.db.prepare('UPDATE todo_links SET title = ?, description = ?, url = ?, app_link_json = ?, updated_at = ? WHERE id = ?')
      .run(title || snapshot?.template.name || url, description || null, url, snapshot ? JSON.stringify(snapshot) : null, Date.now(), id);
    return this.get(id)!;
  }
}
