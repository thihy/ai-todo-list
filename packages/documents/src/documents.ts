// Local files own document names, existence and current content. Git owns history.
import { closeSync, copyFileSync, constants, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import ulidPkg from 'ulid';
import type {
  DocumentFileType,
  DocumentKind,
  DocumentVersionCodec,
  LocalLinkKind,
  TaskAppLinkSnapshot,
  TaskDirectAppLink,
  TaskFileEntry,
  TodoLink,
  ULID,
} from '@ai-todo/contracts';
import {
  allocateFileName,
  DEFAULT_NOTE_TITLE,
  noteFileName,
  PROGRESS_FILE_NAME,
} from './document-paths.js';
import {
  BUILTIN_DOCUMENT_FILE_TYPES,
  TaskFileIndex,
} from './task-files.js';
import {
  joinVersions,
  markdownVersionCodec,
  splitVersions,
} from './document-versions.js';
import type { TaskDocumentRecords, TaskMetaPort } from './task-meta-port.js';

const { ulid: newId } = ulidPkg;

export interface ImportedDocument {
  fileName: string;
  content: string;
}

export function fileVersion(content: string | Uint8Array): number {
  return parseInt(createHash('sha256').update(content).digest('hex').slice(0, 12), 16);
}

/** 乐观并发检查失败时的用户可读提示。
 *
 *  磁盘内容被别的途径（AI 工具、外部编辑器、另一个窗口）改过了，编辑手上
 *  拿的是旧的一份。原始报错里的 expected / current 是正文哈希，给用户看
 *  没有意义 —— 换成「怎么办」。
 */
export const VERSION_CONFLICT_MESSAGE = '文档已被其他途径修改，请重新载入后再保存';
export function assertDocumentName(
  name: string,
  fileTypes: readonly DocumentFileType[] = BUILTIN_DOCUMENT_FILE_TYPES,
): void {
  if (
    !name ||
    basename(name) !== name ||
    /[/\\:\x00]/.test(name) ||
    name.startsWith('.') ||
    !new TaskFileIndex(0, Date.now, fileTypes).supportsFileName(name)
  ) {
    throw new Error('文件类型没有已注册的文档编辑器');
  }
}
export class DocumentStore {
  constructor(
    private files = new TaskFileIndex(),
    private resolveTaskDir?: (id: ULID) => string,
    private versionCodecForFileName?:
      (fileName: string) => DocumentVersionCodec | null,
  ) {}
  private codecFor(name: string): DocumentVersionCodec {
    const codec = this.versionCodecForFileName?.(name);
    if (codec) return codec;
    const kind = this.files.fileTypeForFileName(name)?.kind;
    if (kind === 'progress' || kind === 'note_md') {
      return markdownVersionCodec;
    }
    throw new Error(`文档 ${name} 没有可用的版本格式`);
  }
  private assertName(name: string): void {
    if (
      !name ||
      basename(name) !== name ||
      /[/\\:\x00]/.test(name) ||
      name.startsWith('.') ||
      !this.files.supportsFileName(name)
    ) {
      throw new Error('文件类型没有已注册的文档编辑器');
    }
  }
  takenNames(dir: string): Set<string> { return this.files.takenNames(dir); }
  listFiles(dir: string): TaskFileEntry[] { return this.files.list(dir); }
  assertFileName(name: string): void { this.assertName(name); }
  kindForFileName(name: string): DocumentKind | null {
    return this.files.fileTypeForFileName(name)?.kind ?? null;
  }
  labelForFileName(name: string): string { return this.files.labelForFileName(name); }
  supportsVersionDescription(name: string): boolean {
    return this.files.fileTypeForFileName(name)
      ?.supportsVersionDescription !== false;
  }
  fileExtensions(): readonly string[] {
    return this.files.fileExtensions();
  }
  refreshFiles(dir: string): TaskFileEntry[] {
    this.files.invalidate(dir);
    return this.files.list(dir);
  }
  createNoteFile(dir: string, title?: string | null): TaskFileEntry {
    return this.createFile(dir, noteFileName(title?.trim() || DEFAULT_NOTE_TITLE), '');
  }
  createFileOfKind(
    dir: string,
    kind: string,
    title?: string | null,
    initialBytes?: Uint8Array,
  ): TaskFileEntry {
    const descriptor = this.files.fileTypeByKind(kind);
    if (!descriptor) throw new Error(`文档类型 ${kind} 未注册`);
    const extension = descriptor.fileExtensions[0];
    if (!extension) throw new Error(`文档类型 ${kind} 不能通过此入口创建`);
    const label = title?.trim() || descriptor.label;
    return this.createFile(
      dir,
      noteFileName(label).replace(/\.md$/i, extension),
      initialBytes ?? descriptor.initialContent?.(label) ?? '',
    );
  }
  private createFile(dir: string, requestedName: string, content: string | Uint8Array): TaskFileEntry {
    const name = allocateFileName(dir, requestedName, this.takenNames(dir));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), content, { encoding: 'utf8', flag: 'wx' });
    this.files.invalidate(dir);
    return this.files.find(dir, name)!;
  }
  importFiles(
    dir: string,
    sources: string[],
    conversions: readonly ImportedDocument[] = [],
  ): TaskFileEntry[] {
    if (!Array.isArray(sources) || (!sources.length && !conversions.length)) throw new Error('请选择本地文档');
    for (const source of sources) {
      try {
        this.assertName(basename(source));
      } catch {
        throw new Error(`仅支持已注册的文档文件：${basename(source)}`);
      }
      if (!statSync(source).isFile()) throw new Error('只能导入文件');
    }
    for (const converted of conversions) {
      try {
        this.assertName(converted.fileName);
      } catch {
        throw new Error(`仅支持已注册的文档文件：${converted.fileName}`);
      }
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
      for (const converted of conversions) {
        const name = allocateFileName(dir, converted.fileName, this.takenNames(dir));
        const handle = openSync(join(dir, name), 'wx');
        copied.push(name);
        try {
          writeFileSync(handle, converted.content, 'utf8');
        } finally {
          closeSync(handle);
        }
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
    this.assertName(name);
    unlinkSync(join(dir, name));
    this.files.invalidate(dir);
  }
  renameFile(dir: string, name: string, title: string, afterRename?: (fileName: string) => void): string {
    this.assertName(name);
    if (name === PROGRESS_FILE_NAME) return name;
    const taken = this.takenNames(dir);
    taken.delete(name);
    const fileType = this.files.fileTypeForFileName(name);
    const extension = fileType?.fileExtensions.find(
      value => name.toLowerCase().endsWith(value),
    );
    if (!extension) throw new Error(`文件 ${name} 没有已注册的文档编辑器`);
    const desired = noteFileName(title).replace(/\.md$/i, extension);
    const target = allocateFileName(dir, desired, taken, name);
    if (target === name) return name;
    try { renameSync(join(dir, name), join(dir, target)); } catch { return name; }
    try {
      afterRename?.(target);
    } catch (error) {
      renameSync(join(dir, target), join(dir, name));
      throw error;
    } finally {
      this.files.invalidate(dir);
    }
    // 版本记录块在文件内部，改名 = 搬文件，记录自己跟着走，不用另搬。
    return target;
  }
  writeToFile(dir: string, name: string, content: string | Uint8Array): void {
    this.assertName(name);
    mkdirSync(dir, { recursive: true });
    const target = join(dir, name);
    if (this.files.fileTypeForFileName(name)?.atomicWrite) {
      const temp = join(dir, `.document-${randomUUID()}.tmp`);
      try {
        writeFileSync(temp, content, { encoding: 'utf8', flag: 'wx' });
        renameSync(temp, target);
      } finally {
        if (existsSync(temp)) unlinkSync(temp);
      }
    } else {
      writeFileSync(target, content, 'utf8');
    }
    this.files.invalidate(dir);
  }
  ensureDefaultDocs(_id: ULID, dir: string): void {
    mkdirSync(dir, { recursive: true });
    if (!existsSync(join(dir, PROGRESS_FILE_NAME))) {
      writeFileSync(join(dir, PROGRESS_FILE_NAME), '', { encoding: 'utf8', flag: 'wx' });
      this.files.invalidate(dir);
    }
  }
  listTaskFiles(id: ULID): TaskFileEntry[] {
    const directory = this.resolveTaskDir?.(id);
    if (!directory) throw new Error('task_directory_required');
    this.ensureDefaultDocs(id, directory);
    return this.listFiles(directory);
  }
  taskDirFor(id: ULID): string {
    const directory = this.resolveTaskDir?.(id);
    if (!directory) throw new Error('task_directory_required');
    return directory;
  }
  createNoteForTask(id: ULID, title?: string | null): TaskFileEntry {
    const directory = this.resolveTaskDir?.(id);
    if (!directory) throw new Error('task_directory_required');
    return this.createNoteFile(directory, title);
  }
  removeTaskFile(id: ULID, name: string): void {
    const directory = this.resolveTaskDir?.(id);
    if (!directory) throw new Error('task_directory_required');
    this.removeFile(directory, name);
  }
  read(id: ULID, name: string, dir?: string): { content: string; version: number } {
    this.assertName(name);
    const codec = this.codecFor(name);
    const directory = dir ?? this.resolveTaskDir?.(id);
    if (!directory) throw new Error('task_directory_required');
    const raw = readFileSync(join(directory, name), 'utf8');
    // 版本记录块是文件自己的一部分，对上层只暴露正文。
    const { body } = splitVersions(raw, codec);
    return { content: body, version: fileVersion(body) };
  }
  readBinary(dir: string, name: string): { bytes: Buffer; version: number } {
    this.assertName(name);
    const bytes = readFileSync(join(dir, name));
    return { bytes, version: fileVersion(bytes) };
  }
  saveBinary(dir: string, name: string, bytes: Uint8Array, expected: number): { version: number; updatedAt: number } {
    const current = this.readBinary(dir, name).version;
    // 在同一次主进程操作中检查磁盘版本并写回，避免覆盖其他编辑会话的修改。
    if (expected !== current) throw new Error(`version_conflict: expected ${expected}, current ${current}`);
    this.writeToFile(dir, name, bytes);
    return { version: fileVersion(bytes), updatedAt: Date.now() };
  }
  saveContent(dir: string, _id: ULID, name: string, content: string, expected?: number): { version: number; updatedAt: number } {
    this.assertName(name);
    const codec = this.codecFor(name);
    this.files.fileTypeForFileName(name)?.validateContent?.(content);
    const raw = existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '';
    const { body: currentBody, versions } = splitVersions(raw, codec);
    if (expected !== undefined) {
      const current = fileVersion(currentBody);
      if (expected !== current) throw new Error(`version_conflict: expected ${expected}, current ${current}`);
    }
    // 调用方只给正文；版本记录块由文件自己带，写回时原样拼回去。
    const { body } = splitVersions(content, codec);
    this.writeToFile(dir, name, joinVersions(body, versions, codec));
    const updatedAt = Date.now();
    return { version: fileVersion(body), updatedAt };
  }
  saveTaskContent(id: ULID, name: string, content: string, expected?: number): { version: number; updatedAt: number } {
    const directory = this.resolveTaskDir?.(id);
    if (!directory) throw new Error('task_directory_required');
    return this.saveContent(directory, id, name, content, expected);
  }
}

// ----- 链接 -----
//
// 链接不是文档:它没有文件,吃不了「文件名 = 标签」那套规则。v36 起它住在
// 任务目录的 todo.json 里(以前是 todo_links 表)。数据模型很简单,
// 没有版本历史 —— 改链接就是改这一条记录。

export class LinkStore<
  TSnapshot extends TaskDocumentRecords = TaskDocumentRecords,
> {
  constructor(private readonly store: TaskMetaPort<TSnapshot>) {}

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
    appLink?: TaskAppLinkSnapshot | null,
    directAppLink?: TaskDirectAppLink,
    localKind?: LocalLinkKind,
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
      ...(localKind ? { localKind } : {}),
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

  update(
    id: string,
    title: string,
    description: string,
    url: string,
    snapshot?: TaskAppLinkSnapshot,
  ): TodoLink {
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
