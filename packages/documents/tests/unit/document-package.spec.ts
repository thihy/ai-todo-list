import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  InboxAttachment,
  TodoLink,
} from '@ai-todo/contracts';
import {
  ConversationStore,
  DocumentStore,
  InboxStore,
  TaskFileIndex,
} from '../../src/index.js';
import type {
  TaskDocumentRecords,
  TaskMetaPort,
} from '../../src/index.js';

interface MemorySnapshot extends TaskDocumentRecords {
  id: string;
}

class MemoryTaskMeta implements TaskMetaPort<MemorySnapshot> {
  private readonly byId = new Map<string, MemorySnapshot>();

  constructor(public readonly taskDir: string) {
    this.byId.set('todo-1', {
      id: 'todo-1',
      links: [],
      attachments: [],
      documents: [],
    });
  }

  read(todoId: string): MemorySnapshot {
    const value = this.byId.get(todoId);
    if (!value) throw new Error(`missing ${todoId}`);
    return value;
  }

  update(todoId: string, mutate: (meta: MemorySnapshot) => void): MemorySnapshot {
    const value = this.read(todoId);
    mutate(value);
    this.byId.set(todoId, value);
    return value;
  }

  linkOwner(linkId: string): string | null {
    for (const [todoId, value] of this.byId) {
      if (value.links.some((link: TodoLink) => link.id === linkId)) return todoId;
    }
    return null;
  }

  attachmentOwner(attachmentId: string): string | null {
    for (const [todoId, value] of this.byId) {
      if (value.attachments.some((item: InboxAttachment) => item.id === attachmentId)) {
        return todoId;
      }
    }
    return null;
  }
}

describe('documents package', () => {
  let root: string;
  let taskDir: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'todo-documents-package-'));
    taskDir = join(root, 'todos', 'task');
    mkdirSync(taskDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('lists, refreshes, and versions registered text documents', () => {
    const files = new TaskFileIndex(60_000);
    const docs = new DocumentStore(files);
    docs.ensureDefaultDocs('todo-1', taskDir);
    const note = docs.createNoteFile(taskDir, 'Notes');
    expect(docs.listFiles(taskDir).map((file) => file.kind)).toEqual([
      'progress',
      'note_md',
    ]);

    writeFileSync(join(taskDir, 'External.md'), '# external', 'utf8');
    expect(docs.listFiles(taskDir).some((file) => file.fileName === 'External.md')).toBe(false);
    expect(docs.refreshFiles(taskDir).some((file) => file.fileName === 'External.md')).toBe(true);

    expect(note.fileName).toBe('Notes.md');
  });

  it('ignores Office owner files when refreshing the document list', () => {
    const files = new TaskFileIndex(60_000, Date.now, [{
      kind: 'docx',
      label: 'Word',
      fileExtensions: ['.docx'],
      order: 20,
    }]);
    const docs = new DocumentStore(files);
    writeFileSync(join(taskDir, 'Notes.docx'), 'document', 'utf8');
    expect(files.list(taskDir).map((file) => file.fileName)).toEqual(['Notes.docx']);

    writeFileSync(join(taskDir, '~$Notes.docx'), 'lock', 'utf8');
    expect(docs.refreshFiles(taskDir).map((file) => file.fileName)).toEqual(['Notes.docx']);
  });

  it('looks up, reads, rewrites, renames, and removes attachments', () => {
    const taskMeta = new MemoryTaskMeta(taskDir);
    const inbox = new InboxStore(taskMeta, () => taskDir);
    const attachment = inbox.attachBlob(
      'todo-1',
      `data:image/png;base64,${Buffer.from('pixels').toString('base64')}`,
      'shot',
      'image/png',
    );
    writeFileSync(
      join(taskDir, 'progress.md'),
      `![old](attachment://${attachment.id})`,
      'utf8',
    );

    expect(inbox.get(attachment.id)?.todoId).toBe('todo-1');
    expect(inbox.read(attachment.id).dataUrl).toContain('data:image/png;base64,');
    const rewritten: string[] = [];
    const renamed = inbox.rename(attachment.id, 'final-shot', (_fileName, content) => {
      rewritten.push(content);
    });
    expect(rewritten).toEqual([`![final-shot](attachment://${attachment.id})`]);
    expect(existsSync(renamed.filePath)).toBe(true);

    inbox.remove(attachment.id);
    expect(inbox.get(attachment.id)).toBeNull();
    expect(existsSync(renamed.filePath)).toBe(false);
  });

  it('persists conversation metadata under the workspace on reopen', () => {
    const workspace = join(root, 'ai-workspace');
    const store = new ConversationStore(workspace, (todoId) => `Task ${todoId}`);
    const conversation = store.create({
      automationId: 'automation-1',
      title: 'Saved conversation',
      todoId: 'todo-1',
    });
    store.setPermissionPreset(conversation.id, 'read-only');

    const reopened = new ConversationStore(workspace, (todoId) => `Task ${todoId}`);
    expect(reopened.get(conversation.id)).toMatchObject({
      automationId: 'automation-1',
      permissionPreset: 'read-only',
      title: 'Saved conversation',
    });
    expect(reopened.forTodo('todo-1').id).toBe(conversation.id);
  });
});
