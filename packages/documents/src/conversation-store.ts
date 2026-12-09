// 文件化的对话存储 —— v1.1.0 起对话不再住在 SQLite。
//
// 一条对话 = 一个目录 + 一份 conversation.json：
//
//   <workspace>/conversations/<base64url(conversationId)>/
//     conversation.json      列表元数据（唯一权威）
//     sessions/*.jsonl       对话记录（SDK 会话文件，见 ai/sdk-session-storage.ts）
//
// 任务层的 todo.json 是同一套思路：文件是唯一权威，内存索引只是缓存，
// 索引由扫描目录重建（坏文件跳过，不阻断启动）。
//
// 方法名与签名与旧的 ConversationRepo 保持一致 —— 20+ 处调用点（IPC、
// AI 工具、SDK runtime、自动化、桌宠）因此几乎零改动。

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import ulidPkg from 'ulid';
import type {
  Conversation,
  ConversationListOpts,
  StoredConversation,
} from '@ai-todo/contracts';

const { ulid: newId } = ulidPkg;

/** AI 工作区里承载对话的子目录。 */
export const CONVERSATIONS_SUBDIR = 'conversations';
/** 一条对话的元数据文件名。 */
export const CONVERSATION_META_FILENAME = 'conversation.json';
/** 一条对话的记录（transcript）目录名。 */
export const CONVERSATION_SESSIONS_SUBDIR = 'sessions';

/** 对话 id → 目录名。base64url 与 SDK 会话存储保持同一套编码。 */
export function conversationDirName(id: string): string {
  return Buffer.from(id).toString('base64url');
}

/** 工作区里的对话根目录。 */
export function conversationsRoot(workspaceDir: string): string {
  return join(workspaceDir, CONVERSATIONS_SUBDIR);
}

/** 一条对话的目录。 */
export function conversationDir(workspaceDir: string, id: string): string {
  return join(conversationsRoot(workspaceDir), conversationDirName(id));
}

/** 一条对话的记录目录。 */
export function conversationSessionsDir(workspaceDir: string, id: string): string {
  return join(conversationDir(workspaceDir, id), CONVERSATION_SESSIONS_SUBDIR);
}

/** AI 助手侧边栏的「对话列表」默认每页 10 条 —— 初次打开下拉只看到最近 10 条，
 *  用户点「显示更多」再向后翻一页。 */
export const DEFAULT_CONVERSATION_LIST_LIMIT = 10;
/** 安全上限：渲染端即使传来 limit=999，main 也只给 50 条。
 *  防止单次查询撑爆 IPC / 渲染端内存。 */
export const MAX_CONVERSATION_LIST_LIMIT = 50;

/** 取任务标题 —— 任务住在文件里，不再查 `todos` 表。由调用方注入。 */
export type TaskTitleLookup = (todoId: string) => string | null;

function clampLimit(raw: number | undefined): number {
  if (!Number.isFinite(raw) || (raw as number) <= 0) return DEFAULT_CONVERSATION_LIST_LIMIT;
  return Math.min(Math.floor(raw as number), MAX_CONVERSATION_LIST_LIMIT);
}

function toConversation(stored: StoredConversation): Conversation {
  return {
    automationId: stored.automationId,
    id: stored.id,
    title: stored.title,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
    archived: stored.archived,
    permissionPreset: stored.permissionPreset,
    todoId: stored.todoId,
    documentFileName: stored.documentFileName,
    documentKind: stored.documentKind,
  };
}

/** 校验并规整一份从磁盘读到的元数据。坏文件返回 null（调用方跳过并记日志）。 */
function parseStored(raw: unknown): StoredConversation | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const id = value.id;
  const title = value.title;
  const createdAt = value.createdAt;
  const updatedAt = value.updatedAt;
  if (typeof id !== 'string' || !id) return null;
  if (typeof title !== 'string') return null;
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) return null;
  if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return null;
  const preset = value.permissionPreset;
  const automationId = value.automationId;
  const todoId = value.todoId;
  const documentFileName = value.documentFileName;
  const documentKind = value.documentKind;
  return {
    id,
    title,
    createdAt,
    updatedAt,
    archived: value.archived === true,
    permissionPreset: typeof preset === 'string' ? preset : null,
    automationId: typeof automationId === 'string' ? automationId : null,
    todoId: typeof todoId === 'string' && todoId ? todoId : null,
    documentFileName:
      typeof documentFileName === 'string' && documentFileName ? documentFileName : null,
    documentKind: typeof documentKind === 'string' && documentKind ? documentKind : null,
  };
}

function documentKey(todoId: string, fileName: string): string {
  return `${todoId}\0${fileName}`;
}

/**
 * 对话列表与对话记录的存储。
 *
 * 与旧 SQLite 实现相比，唯一的行为差异是「删除对话」会连同对话目录
 * （含记录）一起删掉 —— 记录本来就住在同一个目录里。
 */
export class ConversationStore {
  private readonly root: string;
  private readonly index = new Map<string, StoredConversation>();
  /** todoId → conversationId（一个任务最多一个对话）。 */
  private readonly byTodo = new Map<string, string>();
  /** todoId + exact file name → detached document conversation. */
  private readonly byDocument = new Map<string, string>();

  constructor(private readonly workspaceDir: string, private readonly taskTitle?: TaskTitleLookup) {
    this.root = conversationsRoot(workspaceDir);
    mkdirSync(this.root, { recursive: true });
    this.reindex();
  }

  /** 扫目录重建内存索引。坏文件跳过 —— 一个坏对话不该让整个应用起不来。 */
  reindex(): void {
    this.index.clear();
    this.byTodo.clear();
    this.byDocument.clear();
    let entries: string[];
    try {
      entries = readdirSync(this.root, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
        .map(entry => entry.name);
    } catch {
      return;
    }
    for (const name of entries) {
      const stored = this.readMeta(join(this.root, name));
      if (!stored) continue;
      this.index.set(stored.id, stored);
      if (stored.todoId && !stored.documentFileName) this.byTodo.set(stored.todoId, stored.id);
      if (stored.todoId && stored.documentFileName) {
        this.byDocument.set(documentKey(stored.todoId, stored.documentFileName), stored.id);
      }
    }
  }

  /** 读一份 conversation.json；不存在或损坏时返回 null。 */
  private readMeta(dir: string): StoredConversation | null {
    try {
      const text = readFileSync(join(dir, CONVERSATION_META_FILENAME), 'utf8');
      return parseStored(JSON.parse(text));
    } catch {
      return null;
    }
  }

  /** 原子写：临时文件 + rename。进程中断最多留下一个临时文件。 */
  private writeMeta(stored: StoredConversation): void {
    const dir = conversationDir(this.workspaceDir, stored.id);
    mkdirSync(dir, { recursive: true });
    const target = join(dir, CONVERSATION_META_FILENAME);
    const temporary = `${target}.${randomUUID()}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(stored, null, 2)}\r\n`, 'utf8');
    renameSync(temporary, target);
  }

  private store(stored: StoredConversation): void {
    this.writeMeta(stored);
    this.index.set(stored.id, stored);
    if (stored.todoId && !stored.documentFileName) this.byTodo.set(stored.todoId, stored.id);
    if (stored.todoId && stored.documentFileName) {
      this.byDocument.set(documentKey(stored.todoId, stored.documentFileName), stored.id);
    }
  }

  /** 命中行数；{@link ConversationListOpts.includeArchived} 与 `list()` 一致。 */
  count(includeArchived = false): number {
    let total = 0;
    for (const stored of this.index.values()) {
      if (includeArchived || !stored.archived) total++;
    }
    return total;
  }

  /** 按 `updatedAt` 降序取一页对话。 */
  list(opts: ConversationListOpts = {}): Conversation[] {
    const includeArchived = opts.includeArchived === true;
    const limit = clampLimit(opts.limit);
    const offset = Number.isFinite(opts.offset) && (opts.offset as number) >= 0
      ? Math.floor(opts.offset as number)
      : 0;
    const all = [...this.index.values()]
      .filter(stored => includeArchived || !stored.archived)
      .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1));
    return all.slice(offset, offset + limit).map(toConversation);
  }

  get(id: string): Conversation | undefined {
    const stored = this.index.get(id);
    return stored ? toConversation(stored) : undefined;
  }

  /**
   * Create a new conversation. Default title is "新对话" with the current
   * timestamp suffix so two consecutive creates don't look identical in the
   * sidebar before the user renames either. The caller can pass an explicit
   * title to skip the default.
   */
  create(opts?: {
    title?: string;
    automationId?: string;
    todoId?: string;
    documentFileName?: string;
    documentKind?: string;
  }): Conversation {
    const id = newId();
    const now = Date.now();
    const title = opts?.title ?? `新对话 ${new Date(now).toLocaleString('zh-CN', { hour12: false })}`;
    const stored: StoredConversation = {
      id,
      title,
      createdAt: now,
      updatedAt: now,
      archived: false,
      permissionPreset: null,
      automationId: opts?.automationId ?? null,
      todoId: opts?.todoId ?? null,
      documentFileName: opts?.documentFileName ?? null,
      documentKind: opts?.documentKind ?? null,
    };
    this.store(stored);
    return toConversation(stored);
  }

  /** 任务绑定的对话：一个任务最多一个对话（旧的 todo_id 唯一索引语义）。 */
  forTodo(todoId: string): Conversation {
    const existingId = this.byTodo.get(todoId);
    const existing = existingId ? this.index.get(existingId) : undefined;
    if (existing) {
      if (!existing.archived) return toConversation(existing);
      this.unarchive(existing.id);
      return toConversation(this.index.get(existing.id)!);
    }
    // 任务标题来自文件层。拿不到标题就按 id 兜底 —— 对话本身照常建立。
    const title = this.taskTitle?.(todoId) ?? todoId;
    return this.create({ title, todoId });
  }

  /** One stable conversation per task document, independent of task-level chat. */
  forDocument(
    todoId: string,
    documentFileName: string,
    documentKind: string,
  ): Conversation {
    const key = documentKey(todoId, documentFileName);
    const existingId = this.byDocument.get(key);
    const existing = existingId ? this.index.get(existingId) : undefined;
    if (existing) {
      if (!existing.archived) return toConversation(existing);
      this.unarchive(existing.id);
      return toConversation(this.index.get(existing.id)!);
    }
    const task = this.taskTitle?.(todoId) ?? todoId;
    return this.create({
      title: `${task} · ${documentFileName}`,
      todoId,
      documentFileName,
      documentKind,
    });
  }

  rename(id: string, title: string): boolean {
    const trimmed = title.trim();
    if (!trimmed) throw new Error('conversation title cannot be empty');
    const stored = this.index.get(id);
    if (!stored || stored.archived) return false;
    this.store({ ...stored, title: trimmed, updatedAt: Date.now() });
    return true;
  }

  /** Restore an actual transcript identity; never replace an existing conversation. */
  restoreFromHistory(input: { id: string; title: string; createdAt: number }): boolean {
    if (!input.id || !input.title.trim() || !Number.isFinite(input.createdAt) || input.createdAt < 0) {
      throw new Error('Invalid historical conversation metadata');
    }
    if (this.index.has(input.id)) return false;
    const createdAt = Math.trunc(input.createdAt);
    this.store({
      id: input.id,
      title: input.title.trim(),
      createdAt,
      updatedAt: createdAt,
      archived: false,
      permissionPreset: null,
      automationId: null,
      todoId: null,
      documentFileName: null,
      documentKind: null,
    });
    return true;
  }

  /** Bump updatedAt — called when a new turn lands on this conversation. */
  touch(id: string): void {
    const stored = this.index.get(id);
    if (!stored) return;
    this.store({ ...stored, updatedAt: Date.now() });
  }

  setPermissionPreset(id: string, preset: string | null): boolean {
    const stored = this.index.get(id);
    if (!stored) return false;
    this.store({ ...stored, permissionPreset: preset });
    return true;
  }

  /** Backfill only explicit run references; never infer ownership from titles. */
  associateAutomation(id: string, automationId: string): void {
    const stored = this.index.get(id);
    if (!stored || stored.automationId) return;
    this.store({ ...stored, automationId });
  }

  archive(id: string): boolean {
    const stored = this.index.get(id);
    if (!stored || stored.archived) return false;
    this.store({ ...stored, archived: true, updatedAt: Date.now() });
    return true;
  }

  unarchive(id: string): boolean {
    const stored = this.index.get(id);
    if (!stored || !stored.archived) return false;
    this.store({ ...stored, archived: false, updatedAt: Date.now() });
    return true;
  }

  /**
   * 迁移导入用：把旧表行里剩下的状态一次补齐（归档标记 / 权限预设 /
   *  自动化关联 / 任务绑定 / 更新时间）。
   */
  applyImportedState(
    id: string,
    patch: {
      archived?: boolean;
      permissionPreset?: string | null;
      automationId?: string | null;
      todoId?: string | null;
      documentFileName?: string | null;
      documentKind?: string | null;
      updatedAt?: number;
    },
  ): void {
    const stored = this.index.get(id);
    if (!stored) return;
    const next: StoredConversation = {
      ...stored,
      archived: patch.archived ?? stored.archived,
      permissionPreset:
        patch.permissionPreset !== undefined ? patch.permissionPreset : stored.permissionPreset,
      automationId: patch.automationId !== undefined ? patch.automationId : stored.automationId,
      todoId: patch.todoId !== undefined ? patch.todoId : stored.todoId,
      documentFileName:
        patch.documentFileName !== undefined
          ? patch.documentFileName
          : stored.documentFileName,
      documentKind:
        patch.documentKind !== undefined ? patch.documentKind : stored.documentKind,
      updatedAt: patch.updatedAt ?? stored.updatedAt,
    };
    if (stored.todoId && stored.todoId !== next.todoId && this.byTodo.get(stored.todoId) === id) {
      this.byTodo.delete(stored.todoId);
    }
    if (
      stored.todoId &&
      stored.documentFileName &&
      (
        stored.todoId !== next.todoId ||
        stored.documentFileName !== next.documentFileName
      ) &&
      this.byDocument.get(documentKey(stored.todoId, stored.documentFileName)) === id
    ) {
      this.byDocument.delete(documentKey(stored.todoId, stored.documentFileName));
    }
    this.store(next);
  }

  /** 硬删除：连同对话目录（含记录）一起删。 */
  delete(id: string): boolean {
    const stored = this.index.get(id);
    if (!stored) return false;
    this.index.delete(id);
    if (stored.todoId && this.byTodo.get(stored.todoId) === id) this.byTodo.delete(stored.todoId);
    if (
      stored.todoId &&
      stored.documentFileName &&
      this.byDocument.get(documentKey(stored.todoId, stored.documentFileName)) === id
    ) {
      this.byDocument.delete(documentKey(stored.todoId, stored.documentFileName));
    }
    try {
      rmSync(conversationDir(this.workspaceDir, id), { recursive: true, force: true });
    } catch {
      // 目录删不掉不代表对话没了 —— 索引已经更新，重启后按目录重建。
    }
    return true;
  }

  /** 批量硬删。返回真正被移除的条数（永远 ≤ ids.length）。 */
  deleteMany(ids: string[]): number {
    if (!Array.isArray(ids) || ids.length === 0) return 0;
    let removed = 0;
    for (const id of ids) if (this.delete(id)) removed++;
    return removed;
  }

  /**
   * Cap enforcement: when the active (unarchived) count exceeds `maxCount`,
   * hard-delete the oldest conversations by `updatedAt` ASC until we're back
   * under the cap. `maxCount <= 0` means "unlimited" → no-op. Archived
   * conversations and task-bound ones are never swept.
   */
  sweep(maxCount: number): string[] {
    if (!Number.isFinite(maxCount) || maxCount <= 0) return [];
    const active = [...this.index.values()]
      .filter(stored => !stored.archived && !stored.todoId)
      .sort((a, b) => a.updatedAt - b.updatedAt);
    if (active.length <= maxCount) return [];
    const overflow = active.length - maxCount;
    const ids = active.slice(0, overflow).map(stored => stored.id);
    for (const id of ids) this.delete(id);
    return ids;
  }

  /** 对话目录是否存在（诊断 / 测试用）。 */
  hasDir(id: string): boolean {
    return existsSync(conversationDir(this.workspaceDir, id));
  }
}
