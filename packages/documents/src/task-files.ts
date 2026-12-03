// TaskFileIndex —— 任务目录里的文件清单,tab 列表的唯一真相。
//
// 文档清单、文件名和当前内容均以文件系统为准。数据库不维护文档或绘图索引。
//
// IO:list() 会真读磁盘,所以加了缓存。缓存按 taskDir 分桶,写入路径上
// 主动 invalidate,外部改动靠刷新按钮清缓存后重读。

import { readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import type {
  DocumentFileType,
  DocumentKind,
  TaskFileEntry,
} from '@ai-todo/contracts';
import { PROGRESS_FILE_NAME } from './document-paths.js';

export type { DocumentKind, TaskFileEntry };

export const BUILTIN_DOCUMENT_FILE_TYPES: readonly DocumentFileType[] = [
  {
    kind: 'progress',
    label: '进展',
    fileExtensions: [],
    exactFileNames: [PROGRESS_FILE_NAME],
    order: 0,
  },
  {
    kind: 'note_md',
    label: '文档',
    fileExtensions: ['.md'],
    order: 10,
  },
];

export interface TaskFileListing {
  files: TaskFileEntry[];
  /** Directory mtime at scan time; 0 when the dir itself is unreadable. */
  scannedAtMs: number;
}

/** 非用户文档的文件/目录,直接忽略。 */
function isIgnored(name: string, isDir: boolean): boolean {
  if (name.startsWith('.')) return true; // .git / .DS_Store
  if (name.startsWith('~$')) return true; // Office owner/lock files
  if (isDir) return true; // thumbs/ attachments/
  if (name === 'todo.json') return true; // 任务元数据快照,不是文档
  return false;
}

function normalizeFileTypes(
  contributions: readonly DocumentFileType[],
): readonly DocumentFileType[] {
  const builtinKinds = new Set(
    BUILTIN_DOCUMENT_FILE_TYPES.map(fileType => fileType.kind),
  );
  const kinds = new Set<string>();
  const extensions = new Map<string, string>();
  const exactNames = new Map<string, string>();
  return [
    ...BUILTIN_DOCUMENT_FILE_TYPES,
    ...contributions.filter(contribution => !builtinKinds.has(contribution.kind)),
  ]
    .map((contribution, index) => {
      if (!contribution.kind.trim() || !contribution.label.trim()) {
        throw new Error('Document file types require a stable kind and label');
      }
      if (kinds.has(contribution.kind)) {
        throw new Error(`Duplicate document kind: ${contribution.kind}`);
      }
      kinds.add(contribution.kind);
      const normalizedExtensions = contribution.fileExtensions.map(extension => {
        const normalized = extension.toLowerCase();
        if (!/^\.[a-z0-9][a-z0-9._-]*$/.test(normalized)) {
          throw new Error(`Invalid document extension: ${extension}`);
        }
        const owner = extensions.get(normalized);
        if (owner) {
          throw new Error(
            `Document extension ${normalized} is owned by ${owner} and ${contribution.kind}`,
          );
        }
        extensions.set(normalized, contribution.kind);
        return normalized;
      });
      const normalizedExactNames = (contribution.exactFileNames ?? []).map(name => {
        const normalized = name.toLowerCase();
        const owner = exactNames.get(normalized);
        if (owner) {
          throw new Error(
            `Document filename ${normalized} is owned by ${owner} and ${contribution.kind}`,
          );
        }
        exactNames.set(normalized, contribution.kind);
        return normalized;
      });
      return {
        ...contribution,
        order: contribution.order ?? index * 10,
        fileExtensions: normalizedExtensions,
        exactFileNames: normalizedExactNames,
      };
    })
    .sort((left, right) => (
      (left.order ?? 0) - (right.order ?? 0) ||
      left.kind.localeCompare(right.kind)
    ));
}

function classifyWithTypes(
  fileName: string,
  fileTypes: readonly DocumentFileType[],
): { type: DocumentFileType; kind: DocumentKind; label: string } | null {
  const normalized = fileName.toLowerCase();
  for (const type of fileTypes) {
    if (!type.exactFileNames?.includes(normalized)) continue;
    return { type, kind: type.kind, label: type.label };
  }
  for (const type of fileTypes) {
    const extension = type.fileExtensions.find(value => normalized.endsWith(value));
    if (!extension) continue;
    return {
      type,
      kind: type.kind,
      label: fileName.slice(0, -extension.length),
    };
  }
  return null;
}

export class TaskFileIndex {
  /** taskDir → 扫描结果。null 值表示「扫过但目录读不到」。 */
  private cache = new Map<string, TaskFileListing | null>();
  private readonly fileTypes: () => readonly DocumentFileType[];

  constructor(
    /** 扫描结果最多活多久(ms)。写入路径会主动 invalidate,所以这个 TTL
     *  只用来兜住「用户在应用外改了目录」的情况。默认 5s。 */
    private ttlMs = 5_000,
    private now: () => number = Date.now,
    fileTypes:
      | readonly DocumentFileType[]
      | (() => readonly DocumentFileType[]) = [],
  ) {
    this.fileTypes = typeof fileTypes === 'function'
      ? fileTypes
      : () => fileTypes;
  }

  private types(): readonly DocumentFileType[] {
    return normalizeFileTypes(this.fileTypes());
  }

  fileTypeForFileName(fileName: string): DocumentFileType | null {
    return classifyWithTypes(fileName, this.types())?.type ?? null;
  }

  fileTypeByKind(kind: DocumentKind): DocumentFileType | null {
    return this.types().find(type => type.kind === kind) ?? null;
  }

  labelForFileName(fileName: string): string {
    return classifyWithTypes(fileName, this.types())?.label ?? basename(fileName);
  }

  supportsFileName(fileName: string): boolean {
    return classifyWithTypes(fileName, this.types()) !== null;
  }

  /** 任务目录里的文档清单(缓存)。 */
  list(taskDir: string): TaskFileEntry[] {
    return this.read(taskDir)?.files ?? [];
  }

  /** 按文件名取一条,找不到返回 null。 */
  find(taskDir: string, fileName: string): TaskFileEntry | null {
    return this.list(taskDir).find((f) => f.fileName === fileName) ?? null;
  }

  /** 目录里已被占用的文件名。分配新文件名时传给 allocateFileName() 的
   *  `taken` —— 它会再和文件系统的实况取交集,所以**用户在应用外丢进来的
   *  文件同样不会被覆盖**。 */
  takenNames(taskDir: string): Set<string> {
    return new Set(this.list(taskDir).map((f) => f.fileName));
  }

  /** 让一个任务目录的缓存失效。写入 / 删除文件后必须调用。 */
  invalidate(taskDir: string): void {
    this.cache.delete(taskDir);
  }

  /** 清掉全部缓存 —— 刷新按钮走这条。 */
  invalidateAll(): void {
    this.cache.clear();
  }

  private read(taskDir: string): TaskFileListing | null {
    const hit = this.cache.get(taskDir);
    const t = this.now();
    if (hit !== undefined && hit !== null && t - hit.scannedAtMs < this.ttlMs) return hit;

    const listing = this.scan(taskDir);
    this.cache.set(taskDir, listing);
    return listing;
  }

  private scan(taskDir: string): TaskFileListing | null {
    let dirents;
    try {
      dirents = readdirSync(taskDir, { withFileTypes: true });
    } catch {
      // 目录还不存在(新建任务第一次打开)或读不了。当作空清单,
      // 调用方照常创建文件即可。
      this.cache.set(taskDir, null);
      return null;
    }
    const fileTypes = this.types();
    const files: TaskFileEntry[] = [];
    for (const dirent of dirents) {
      if (isIgnored(dirent.name, dirent.isDirectory())) continue;
      const kind = classifyWithTypes(dirent.name, fileTypes);
      if (!kind) continue;
      let sizeBytes: number;
      let mtimeMs: number;
      try {
        const st = statSync(join(taskDir, dirent.name));
        sizeBytes = st.size;
        mtimeMs = st.mtimeMs;
      } catch {
        // 扫描途中被删掉了(另一个进程/同步软件),跳过即可。
        continue;
      }
      files.push({ fileName: dirent.name, label: kind.label, kind: kind.kind, sizeBytes, mtimeMs });
    }
    // 排序让 tab 顺序稳定:进展第一(ord 0),其余按标签名。
    files.sort((a, b) => {
      if (a.kind === 'progress') return -1;
      if (b.kind === 'progress') return 1;
      return a.label.localeCompare(b.label, 'zh-Hans-CN');
    });
    return { files, scannedAtMs: this.now() };
  }

  fileExtensions(): readonly string[] {
    return [...new Set(
      this.types().flatMap(type => type.fileExtensions),
    )].sort();
  }
}

/** 文件名 → 标签(和 classify 保持一致,供分配器复用)。 */
export function labelForFileName(
  fileName: string,
  fileTypes: readonly DocumentFileType[] = BUILTIN_DOCUMENT_FILE_TYPES,
): string {
  return classifyWithTypes(fileName, normalizeFileTypes(
    fileTypes.filter(type => (
      !BUILTIN_DOCUMENT_FILE_TYPES.some(builtin => builtin.kind === type.kind)
    )),
  ))?.label ?? basename(fileName);
}
