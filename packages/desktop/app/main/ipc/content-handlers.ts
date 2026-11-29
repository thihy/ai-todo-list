// IPC handlers for generic task progress content.

import { relative, sep } from 'node:path';
import { okResult, failResult, register } from './router';
import { broadcastDataChanged } from './broadcast';
import type { MarkdownStore } from '../files/markdown';
import { VERSION_CONFLICT_MESSAGE } from '../files/documents';
import type { TodoRepo } from '../files/todo-repo';
import { logger } from '../logger';
import * as gitHistory from '../git-history';
import * as paths from '../files/paths';
import type { ULID } from '../../shared/todo-types';

export function registerContentHandlers(
  md: MarkdownStore,
  repo: TodoRepo,
): void {
  // todosDir lives on the MarkdownStore (constructed with it). Resolved here
  // once at boot so commitOnSave + the git history handlers share the path.
  const todosDir = md.todosDirPath;

  // Best-effort: ensure the todos/ folder is a git repo with a local identity.
  // Failure is non-fatal — the renderer will see `available: false` and hide
  // the History button. Fire-and-forget: don't block the IPC router boot.
  void gitHistory.ensureGitRepo(todosDir).catch(() => {
    /* swallow — see comment above */
  });

  // Resolve the git relPath (path of the progress doc relative to the
  // todosDir repo root) for a given todo. Post-refactor the file lives at
  // {todosDir}/{slug}/progress.md, so relPath = {slug}/progress.md.
  // We read it from the task dir MarkdownStore already resolves, so the
  // path tracks renames + collision suffixes without re-deriving the slug.
  const progressRelPath = (todoId: ULID): string => {
    const taskDir = md.filePathFor(todoId);
    // relative(todosDir, …/progress.md) → `{slug}/progress.md` with OS
    // separators; git wants forward slashes.
    return relative(todosDir, paths.progressFile(taskDir)).split(sep).join('/');
  };

  // Capture the repo in a closure so commitWriteToGit can look up the title
  // for the commit message without re-importing anything.
  const commitWriteToGit = async (todoId: ULID, version: number): Promise<void> => {
    try {
      if (!(await gitHistory.gitAvailable())) return;
      const title = repo.get(todoId)?.title ?? 'task';
      await gitHistory.commitOnSave(todosDir, progressRelPath(todoId), title, version);
    } catch {
      /* swallow — git is best-effort */
    }
  };

  // 正文保存可能同时改动 todo.json 等任务文件，因此提交整个 todos/ 目录。
  // 没东西可提交时不建 commit；失败静默 —— git 挂了绝不能让用户的编辑失败。
  const commitAllToGit = (message: string): void => {
    void gitHistory.commitAll(todosDir, message).catch(() => {
      /* swallow — git is best-effort */
    });
  };

  register('content.readBody', (_e, req) => {
    try {
      return Promise.resolve(okResult(md.readBody(req.id)));
    } catch (err) {
      return Promise.resolve(failResult('read_failed', (err as Error).message));
    }
  });

  register('content.writeBody', (_e, req) => {
    try {
      const res = md.writeBody(req.id, req.markdown, req.expectVersion);
      // After a successful write, commit the file to git so the renderer's
      // History button has something to show. Best-effort: a failed commit
      // must NOT surface as a write failure to the user (the body is already
      // safely on disk + in the DB).
      void commitWriteToGit(req.id, res.version);
      // 进展正文之外的附带改动（todo.json 等）一并入库。
      commitAllToGit(`保存正文 ${repo.get(req.id)?.title ?? 'task'}`);
      broadcastDataChanged('content');
      return Promise.resolve(okResult(res));
    } catch (err) {
      const message = (err as Error).message;
      const isConflict = message.startsWith('version_conflict');
      return Promise.resolve(
        failResult(
          isConflict ? 'version_conflict' : 'write_failed',
          isConflict ? VERSION_CONFLICT_MESSAGE : message,
        ),
      );
    }
  });

  // 正文历史归 Git，不再在数据库里存一份 content_versions。
  register('content.history', async (_e, req) => {
    try {
      if (!(await gitHistory.gitAvailable())) return okResult([]);
      const entries = (await gitHistory.getFileLog(todosDir, progressRelPath(req.id))) ?? [];
      return okResult(entries);
    } catch (err) {
      return failResult('history_failed', (err as Error).message);
    }
  });

  register('content.restoreVersion', async (_e, req) => {
    try {
      const restored = await gitHistory.restoreFileAtSha(todosDir, progressRelPath(req.id), req.sha);
      if (!restored) return failResult('restore_failed', `git restore failed for ${req.sha}`);
      broadcastDataChanged('content');
      return okResult(undefined as never);
    } catch (err) {
      return failResult('restore_failed', (err as Error).message);
    }
  });

  register('content.gitHistory', async (_e, req) => {
    try {
      const available = await gitHistory.gitAvailable();
      if (!available) return okResult({ available: false, entries: [] });
      const entries = (await gitHistory.getFileLog(todosDir, progressRelPath(req.id))) ?? [];
      return okResult({ available: true, entries });
    } catch (err) {
      return failResult('git_history_failed', (err as Error).message);
    }
  });

  register('content.gitRestore', async (_e, req) => {
    try {
      const ok = await gitHistory.restoreFileAtSha(todosDir, progressRelPath(req.id), req.sha);
      if (!ok) return failResult('git_restore_failed', `git restore failed for ${req.sha}`);
      // After a restore, the renderer re-reads the body via content.readBody.
      broadcastDataChanged('content');
      return okResult(undefined as never);
    } catch (err) {
      return failResult('git_restore_failed', (err as Error).message);
    }
  });

  logger.info('content.* handlers registered');
}
