import { basename } from 'node:path';
import { failResult, okResult, register } from './router';
import { broadcastDataChanged } from './broadcast';
import type { DocumentStore, InboxStore } from '@ai-todo/documents';
import * as gitHistory from '../git-history';
import { logger } from '../logger';

export function registerInboxHandlers(
  inbox: InboxStore,
  docs: DocumentStore,
  resolveTaskDir: (id: string) => string,
  todosDir: string,
): void {
  register('inbox.attach', async (_event, req) => {
    try {
      const attachment = inbox.attach(req.id, req.filePath, req.mime);
      void gitHistory
        .commitAll(todosDir, `新增附件 ${basename(attachment.filePath)}`)
        .catch(() => undefined);
      broadcastDataChanged('content');
      return okResult(attachment);
    } catch (error) {
      return failResult('attach_failed', (error as Error).message);
    }
  });

  register('inbox.attachBlob', async (_event, req) => {
    try {
      const attachment = inbox.attachBlob(req.todoId, req.dataUrl, req.filename, req.mime);
      void gitHistory
        .commitAll(todosDir, `新增附件 ${basename(attachment.filePath)}`)
        .catch(() => undefined);
      broadcastDataChanged('content');
      return okResult(attachment);
    } catch (error) {
      return failResult('attach_blob_failed', (error as Error).message);
    }
  });

  register('inbox.rename', async (_event, req) => {
    try {
      const attachment = inbox.get(req.id);
      if (!attachment) {
        return failResult('inbox_rename_failed', `attachment_not_found: ${req.id}`);
      }
      const taskDir = resolveTaskDir(attachment.todoId);
      const result = inbox.rename(req.id, req.title, (fileName, content) => {
        const existing = docs.read(attachment.todoId, fileName);
        docs.saveContent(taskDir, attachment.todoId, fileName, content, existing.version);
        broadcastDataChanged('content');
      });
      void gitHistory.commitAll(todosDir, `重命名附件 ${req.title}`).catch(() => undefined);
      broadcastDataChanged('content');
      return okResult(result);
    } catch (error) {
      return failResult('inbox_rename_failed', (error as Error).message);
    }
  });

  register('inbox.list', (_event, req) => {
    try {
      return Promise.resolve(okResult(inbox.list(req.todoId)));
    } catch (error) {
      return Promise.resolve(failResult('inbox_list_failed', (error as Error).message));
    }
  });

  register('inbox.read', (_event, req) => {
    try {
      return Promise.resolve(okResult(inbox.read(req.id)));
    } catch (error) {
      return failResult('inbox_read_failed', (error as Error).message);
    }
  });

  register('inbox.remove', async (_event, req) => {
    try {
      const attachment = inbox.get(req.id);
      inbox.remove(req.id);
      if (attachment) {
        await gitHistory
          .commitAll(todosDir, `删除附件 ${basename(attachment.filePath)}`)
          .catch(() => undefined);
      }
      broadcastDataChanged('content');
      return Promise.resolve(okResult(undefined as never));
    } catch (error) {
      return Promise.resolve(failResult('inbox_remove_failed', (error as Error).message));
    }
  });

  logger.info('inbox.* handlers registered');
}
