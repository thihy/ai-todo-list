import type { InboxAttachment, TodoLink, ULID } from '@ai-todo/contracts';

export interface TaskDocumentRef {
  id: string;
  fileName: string;
  kind: string;
}

export interface TaskDocumentRecords {
  links: TodoLink[];
  attachments: InboxAttachment[];
  documents: TaskDocumentRef[];
}

/** Narrow document-side view of todo.json. The task package remains its owner. */
export interface TaskMetaPort<TSnapshot extends TaskDocumentRecords> {
  read(todoId: ULID): TSnapshot;
  update(todoId: ULID, mutate: (meta: TSnapshot) => void): unknown;
  linkOwner(linkId: string): ULID | null;
  attachmentOwner(attachmentId: string): ULID | null;
}
