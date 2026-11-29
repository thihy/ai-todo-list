// Inbox attachment storage. Each attachment is a file on disk plus a record
// in the task's todo.json.
//
// Layout (2.0):
//
//   {dataDir}/todos/{slug}/attachments/{id}-{name}
//
// The record stores the absolute on-disk path (so the `attachment://`
// protocol handler can stream bytes without re-resolving anything).
// Attachments are NOT documents: they have no task-directory file of their
// own beyond the bytes.

import {
  copyFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import ulidPkg from 'ulid';
import type { InboxAttachment, ULID } from '@ai-todo/contracts';
import { attachmentFile } from './document-paths.js';
import type { TaskDocumentRecords, TaskMetaPort } from './task-meta-port.js';

const { ulid: newId } = ulidPkg;

export interface DocumentLogger {
  info(message: string): void;
  warn(message: string): void;
}

const silentLogger: DocumentLogger = {
  info: () => undefined,
  warn: () => undefined,
};

function mimeExt(mime: string): string {
  const match = /image\/([a-z0-9.+-]+)/i.exec(mime);
  if (!match) return 'bin';
  if (match[1] === 'jpeg') return 'jpg';
  return match[1]!;
}

const WINDOWS_RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

function sanitizeName(value: string): string {
  const cleaned = value
    .replace(/[\x00-\x1f<>:"/\\|?*[\]]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const capped = Array.from(cleaned).slice(0, 60).join('').replace(/[.\s]+$/g, '');
  if (!capped) return '';
  const dot = capped.lastIndexOf('.');
  const stem = dot > 0 ? capped.slice(0, dot) : capped;
  return WINDOWS_RESERVED.test(stem) ? `${capped}_` : capped;
}

export class InboxStore<
  TSnapshot extends TaskDocumentRecords = TaskDocumentRecords,
> {
  constructor(
    private readonly store: TaskMetaPort<TSnapshot>,
    private resolveTaskDir: (todoId: ULID) => string,
    private readonly logger: DocumentLogger = silentLogger,
  ) {}

  private taskDirFor(todoId: ULID): string {
    return this.resolveTaskDir(todoId);
  }

  /** List a task's attachments in upload order (oldest first). */
  list(todoId: ULID): InboxAttachment[] {
    return [...this.store.read(todoId).attachments].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    );
  }

  /** Look up a single attachment record (no file read). */
  get(id: ULID): InboxAttachment | null {
    const owner = this.store.attachmentOwner(id);
    if (!owner) return null;
    return this.store.read(owner).attachments.find((item) => item.id === id) ?? null;
  }

  /** Copy a file from `filePath` into the per-task attachments dir + record
   *  it. `id` param is the todoId (matches the legacy `inbox.attach`
   *  arg shape). */
  attach(todoId: ULID, filePath: string, mime: string): InboxAttachment {
    const id = newId();
    const taskDir = this.taskDirFor(todoId);
    const filename = `${id}-${basename(filePath)}`;
    const target = attachmentFile(taskDir, filename);
    copyFileSync(filePath, target);
    const now = Date.now();
    const record: InboxAttachment = { id, todoId, filePath: target, mime, createdAt: now };
    this.store.update(todoId, (meta) => {
      meta.attachments.push(record);
    });
    return record;
  }

  /** Decode a data: URL (base64 or percent-encoded) into a file + record.
   *  Used for pasted/dropped images from the renderer. */
  attachBlob(todoId: ULID, dataUrl: string, filename: string, mime: string): InboxAttachment {
    const id = newId();
    const comma = dataUrl.indexOf(',');
    const header = dataUrl.slice(0, comma);
    const isBase64 = /;base64/i.test(header);
    const payload = dataUrl.slice(comma + 1);
    const buf = isBase64
      ? Buffer.from(payload, 'base64')
      : Buffer.from(decodeURIComponent(payload), 'utf8');
    const ext = mimeExt(mime);
    const fname = `${id}-${sanitizeName(filename) || 'pasted'}.${ext}`;
    const taskDir = this.taskDirFor(todoId);
    const target = attachmentFile(taskDir, fname);
    writeFileSync(target, buf);
    const now = Date.now();
    const record: InboxAttachment = { id, todoId, filePath: target, mime, createdAt: now };
    this.store.update(todoId, (meta) => {
      meta.attachments.push(record);
    });
    return record;
  }

  /** Read an attachment's bytes back as a data: URL so the renderer can embed
   *  it (e.g. an <img src>) without learning the absolute path. The display
   *  name is derived from the file path (the `${id}-` prefix stripped). */
  read(id: ULID): { dataUrl: string; mime: string; filename: string } {
    const row = this.get(id);
    if (!row) throw new Error(`attachment_not_found: ${id}`);
    if (!existsSync(row.filePath)) throw new Error(`attachment_file_missing: ${row.id}`);
    const buf = readFileSync(row.filePath);
    const b64 = buf.toString('base64');
    // Strip the `${id}-` prefix to recover a human-facing filename.
    const raw = basename(row.filePath);
    const dash = raw.indexOf('-');
    const filename = dash >= 0 ? raw.slice(dash + 1) : raw;
    return { dataUrl: `data:${row.mime};base64,${b64}`, mime: row.mime, filename };
  }

  /** Delete the file + the record. Idempotent — a missing file is not an
   *  error (the record is still removed). */
  remove(id: ULID): void {
    const row = this.get(id);
    if (row && existsSync(row.filePath)) {
      try {
        unlinkSync(row.filePath);
      } catch {
        // best-effort; the record is the source of truth and will be removed.
      }
    }
    const owner = this.store.attachmentOwner(id);
    if (!owner) return;
    this.store.update(owner, (meta) => {
      meta.attachments = meta.attachments.filter((item) => item.id !== id);
    });
  }

  /**
   * Rename an attachment. Five things happen in order:
   *
   *   1. Locate the attachment record (throws if missing).
   *   2. Rename the on-disk file from `{ulid}-{oldName}.{ext}` to
   *      `{ulid}-{newName}.{ext}`. The ulid stays at the front so the file
   *      is still findable by id (InboxStore.read strips it on read-back);
   *      only the human-facing portion of the filename changes.
   *   3. Update the record's filePath to the new absolute path so the
   *      `attachment://<id>` protocol handler keeps serving bytes from the
   *      same id.
   *   4. Sweep every progress / note_md file belonging to this task and
   *      replace `![oldAlt](attachment://<id>)` with
   *      `![newTitle](attachment://<id>)` so inline images stay in sync. The
   *      sweep hands each affected file back through the injected callback so
   *      the caller owns the write + version bump + content broadcast.
   *
   * The disk rename is best-effort: if it fails (e.g. cross-platform path
   * collision, read-only FS) the record still updates — the user-visible
   * name change survives even when the file basename can't be touched, and
   * the protocol handler still streams from the new path on the next
   * read-back attempt.
   */
  rename(
    id: ULID,
    newName: string,
    /** Called once per progress / note_md file whose content was rewritten.
     *  Receives the task-relative file name + the new full content; throws to
     *  abort the rename if a write fails. */
    onRewriteDoc: (fileName: string, content: string) => void,
  ): InboxAttachment {
    const trimmed = newName.trim();
    if (!trimmed) throw new Error('attachment_name_empty');
    const row = this.get(id);
    if (!row) throw new Error(`attachment_not_found: ${id}`);

    // --- (2) rename the on-disk file, preserving the ulid prefix ---
    const oldBase = basename(row.filePath);
    const ext = oldBase.includes('.') ? oldBase.slice(oldBase.lastIndexOf('.')) : '';
    const sanitized = sanitizeName(trimmed) || 'attachment';
    const newBase = `${id}-${sanitized}${ext}`;
    const newPath = attachmentFile(dirname(row.filePath), newBase);
    if (newPath !== row.filePath) {
      try {
        if (existsSync(row.filePath)) renameSync(row.filePath, newPath);
        else this.logger.warn(`inbox.rename: source missing on disk, skip fs rename: ${row.filePath}`);
      } catch (err) {
        this.logger.warn(`inbox.rename: filesystem rename failed, keeping record update: ${(err as Error).message}`);
      }
    }

    // --- (3) update the record's file path ---
    this.store.update(row.todoId, (meta) => {
      meta.attachments = meta.attachments.map((item) =>
        item.id === id ? { ...item, filePath: newPath } : item,
      );
    });

    // --- (4) sweep progress / note_md files, rewrite inline image alts ---
    const taskDir = this.taskDirFor(row.todoId);
    const docs = readdirSync(taskDir, { withFileTypes: true })
      .filter((file) => file.isFile() && /\.md$/i.test(file.name))
      .map((file) => ({ file_name: file.name, content: readFileSync(join(taskDir, file.name), 'utf8') }));
    // 用一个保守的占位替代原 alt：先把命中区间整体替换成 `\0ULID<i>...<br>`，
    // 全部替换完成后再把占位换回新 title —— 这样新 title 里出现 `[` `]` `(` `)`
    // 等 markdown 元字符时不会二次破坏语法。
    const placeholder = `\x00ATT${id}\x00`;
    const re = new RegExp(`!\\[([^\\]]*)\\]\\(attachment://${id}\\)`, 'g');
    let touched = 0;
    for (const doc of docs) {
      const original = doc.content ?? '';
      if (!re.test(original)) {
        re.lastIndex = 0;
        continue;
      }
      re.lastIndex = 0;
      const replaced = original.replace(re, `![${placeholder}](attachment://${id})`);
      const finalContent = replaced.replaceAll(placeholder, trimmed);
      if (finalContent === original) continue;
      onRewriteDoc(doc.file_name, finalContent);
      touched++;
    }
    if (touched > 0) {
      this.logger.info(`inbox.rename: rewrote ${touched} doc(s) for attachment ${id}`);
    }
    return { ...row, filePath: newPath };
  }
}
