// Local files own document names, existence and current content. Git owns history.
import { copyFileSync, constants, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createHash } from 'node:crypto';
import { newId } from '../ids';
import type { TaskFileEntry, TodoLink, ULID } from '../../shared/todo-types';
import type { AppLinkSnapshot, DirectAppLink } from '../../shared/app-links';
import { allocateFileName, DEFAULT_NOTE_TITLE, noteFileName, PROGRESS_FILE_NAME } from './paths';
import { TaskFileIndex } from './task-files';
import { joinVersions, splitVersions } from './document-versions';
import type { TaskMetaStore } from './task-meta';

export function fileVersion(content: string): number {
  return parseInt(createHash('sha256').update(content).digest('hex').slice(0, 12), 16);
}

/** 乐观并发检查失败时的用户可读提示。
 *
 *  磁盘内容被别的途径（AI 工具、外部编辑器、另一个窗口）改过了，编辑手上
 *  拿的是旧的一份。原始报错里的 expected / current 是正文哈希，给用户看
 *  没有意义 —— 换成「怎么办」。
 */
export const VERSION_CONFLICT_MESSAGE = '文档已被其他途径修改，请重新载入后再保存';
export function assertDocumentName(name: string): void {
  if (!name || basename(name) !== name || /[/\\:\x00]/.test(name) || name.startsWith('.') || !/\.(md|excalidraw)$/i.test(name)) {
    throw new Error('仅支持任务目录中的 .md 和 .excalidraw 文件');
  }
}
export class DocumentStore {
  constructor(private files = new TaskFileIndex(),
    private resolveTaskDir?: (id: ULID) => string) {}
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
  saveContent(dir: string, _id: ULID, name: string, content: string, expected?: number): { version: number; updatedAt: number } {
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
    return { version: fileVersion(body), updatedAt };
  }
}

// ----- 链接 -----
//
// 链接不是文档:它没有文件,吃不了「文件名 = 标签」那套规则。v36 起它住在
// 任务目录的 todo.json 里(以前是 todo_links 表)。数据模型很简单,
// 没有版本历史 —— 改链接就是改这一条记录。

export class LinkStore {
  constructor(private readonly store: TaskMetaStore) {}

  /** 按添加顺序(旧 → 新)列出任务的所有链接。 */
  list(todoId: ULID): TodoLink[] {
    return [...this.store.read(todoId).links].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    );
  }

  get(id: ULID): TodoLink | null {
    const owner = this.store.linkOwner(id);
    if (!owner) return null;
    return this.store.read(owner).links.find((link) => link.id === id) ?? null;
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
    const link: TodoLink = {
      id,
      todoId,
      title: title ?? null,
      url,
      description: description ?? null,
      createdAt: now,
      updatedAt: now,
      appLink: appLink ?? null,
      ...(directAppLink ? { directAppLink } : {}),
    };
    this.store.update(todoId, (meta) => {
      meta.links.push(link);
    });
    return link;
  }

  remove(id: ULID): void {
    const owner = this.store.linkOwner(id);
    if (!owner) return;
    this.store.update(owner, (meta) => {
      meta.links = meta.links.filter((link) => link.id !== id);
    });
  }

  update(id: string, title: string, description: string, url: string, snapshot?: AppLinkSnapshot): TodoLink {
    const owner = this.store.linkOwner(id);
    if (!owner) throw Error('链接不存在');
    let updated: TodoLink | null = null;
    this.store.update(owner, (meta) => {
      meta.links = meta.links.map((link) => {
        if (link.id !== id) return link;
        updated = {
          ...link,
          title: title || snapshot?.template.name || url,
          description: description || null,
          url,
          updatedAt: Date.now(),
          ...(snapshot ? { appLink: snapshot } : {}),
        };
        return updated;
      });
    });
    if (!updated) throw Error('链接不存在');
    return updated;
  }
}
