// IPC handlers for document.* channels (schema v21: 文档就是文件)。
//
// 所有写操作(新建 / 保存 / 删除 / 改名)结尾都会 best-effort 地 git commit
// 一次**整个** todos/ 目录 —— 一次文档操作往往同时动好几个路径(正文文件、
// todo.json、缩略图、以及 git 需要知道的删除)，只提交单个文件会让仓库和
// 工作区慢慢对不上。commitAll 没东西可提交时不建 commit，git 不可用时静默
// 返回 null：git 失败绝不能让用户的保存失败。

import { basename, join, relative, sep } from 'node:path';
import { statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { okResult, failResult, register } from './router';
import { broadcastDataChanged } from './broadcast';
import type { DocumentStore, LinkStore } from '../files/documents';
import * as gitHistory from '../git-history';
import { labelForFileName } from '../files/task-files';
import type { ULID } from '../../shared/todo-types';
import { logger } from '../logger';
import { LinkAppRepo } from '../db/link-app-repo';
import { directAppLinkSchema, directAppLinkScheme, recognizeAppLink, renderAppLink } from '../../shared/app-links';
import { dialog, BrowserWindow, shell } from 'electron';
import {
  nextVersionNumber,
  purgeLegacySnapshots,
  readDocumentVersions,
  sameBody,
  splitVersions,
  writeDocumentVersions,
} from '../files/document-versions';
import type { DocumentVersion } from '../../shared/document-versions';

/** Resolver injected from src/main/index.ts so handlers don't reach back into
 *  the wiring layer. Mirrors the same closure given to MarkdownStore. */
export type ResolveTaskDir = (todoId: ULID) => string;

export function registerDocumentHandlers(
  docs: DocumentStore,
  links: LinkStore,
  resolveTaskDir: ResolveTaskDir,
  todosDir: string,
  appLinks?: LinkAppRepo,
): void {
  // 版本记录住在文档里：Markdown 是文件尾部的注释块，绘图是顶层字段。
  // 这里只读写这份账本；某个版本的正文去 Git 历史里取。
  register('document.versionList', (_event, req) => {
    const taskDir = resolveTaskDir(req.todoId);
    // rc35 短暂存在的旧快照目录，新版本不再写它，顺手清掉。
    purgeLegacySnapshots(taskDir);
    return okResult(readDocumentVersions(taskDir, req.fileName).versions);
  });
  register('document.versionRead', async (_event, req) => {
    const taskDir = resolveTaskDir(req.todoId);
    const { versions } = readDocumentVersions(taskDir, req.fileName);
    const record = versions.find(version => version.version === req.version);
    if (!record) return failResult('version_not_found', `找不到版本 ${req.version}`);
    const relPath = docRelPath(req.todoId, req.fileName);
    const sha = await gitHistory.findFileCommitAt(todosDir, relPath, record.createdAt);
    const raw = sha ? await gitHistory.getFileAtSha(todosDir, relPath, sha) : null;
    return okResult({
      ...record,
      content: raw ? splitVersions(req.fileName, raw).body : '',
      available: raw != null,
    });
  });
  register('document.versionCreate', async (_event, req) => {
    // 版本内容锚在 Git 上 —— 仓库得先在（启动时的初始化是 fire-and-forget）。
    await gitHistory.ensureGitRepo(todosDir);
    const taskDir = resolveTaskDir(req.todoId);
    const { body, versions } = readDocumentVersions(taskDir, req.fileName);
    // 版本号说的是「这一刻的内容」；正文被别的路径改过就别记了。
    if (req.expectedContent !== undefined && !sameBody(req.fileName, body, req.expectedContent)) {
      throw new Error('文档内容已发生变化，请刷新后重新创建版本');
    }
    const version = nextVersionNumber(versions);
    const description = (req.description ?? '').trim();
    // 先把这一刻的内容提交进 Git，版本才有落点；时间戳取在提交之后，
    // 按时间反查一定能命中这次提交。
    await gitHistory.commitFileUntilCommitted(
      todosDir,
      docRelPath(req.todoId, req.fileName),
      `版本 ${version}${description ? '：' + description : ''}`,
    );
    const record: DocumentVersion = { version, createdAt: Date.now(), description };
    writeDocumentVersions(taskDir, req.fileName, body, [...versions, record]);
    commitAllToGit(`创建版本 ${version} ${labelForFileName(req.fileName)}`);
    broadcastDataChanged('content');
    return okResult(record);
  });
  // Best-effort: ensure the todos/ folder is a git repo with a local identity.
  // Failure is non-fatal — the renderer will see `available: false` and hide
  // the History button. Fire-and-forget: don't block the IPC router boot.
  // (content-handlers also calls this; both calls are idempotent.)
  void gitHistory.ensureGitRepo(todosDir).catch(() => {
    /* swallow — see comment above */
  });

  // git 记账：一次提交覆盖 todos/ 下的全部改动。没东西可提交时不建 commit，
  // git 不可用 / 提交失败时返回 null —— 一律吞掉，绝不让用户的保存失败。
  const commitAllToGit = (message: string): void => {
    void gitHistory.commitAll(todosDir, message).catch(() => {
      /* swallow — git is best-effort */
    });
  };

  // Resolve the git relPath (the doc's file relative to the todosDir repo
  // root). Forward slashes for git.
  const docRelPath = (todoId: ULID, fileName: string): string =>
    relative(todosDir, join(resolveTaskDir(todoId), fileName)).split(sep).join('/');

  register('document.list', (_e, req) => {
    try {
      const taskDir = resolveTaskDir(req.todoId);
      // 确保进展文档存在 —— 覆盖 v11 迁移之后新建的任务(那个迁移只回填了
      // 迁移时已存在的任务)。
      docs.ensureDefaultDocs(req.todoId, taskDir);
      return Promise.resolve(okResult({ files: docs.listFiles(taskDir) }));
    } catch (err) {
      return Promise.resolve(failResult('document_list_failed', (err as Error).message));
    }
  });

  // 刷新按钮：清掉扫描缓存后重读目录，把用户在应用外新建 / 删除的文件
  // 显出来。DB 里没有需要 reconcile 的东西 —— 文件本身就是全部真相。
  register('document.refresh', (_e, req) => {
    try {
      const taskDir = resolveTaskDir(req.todoId);
      docs.ensureDefaultDocs(req.todoId, taskDir);
      const files = docs.refreshFiles(taskDir);
      broadcastDataChanged('content');
      broadcastDataChanged('drawings');
      return Promise.resolve(okResult({ files }));
    } catch (err) {
      return Promise.resolve(failResult('document_refresh_failed', (err as Error).message));
    }
  });

  register('document.import', async (event, req) => {
    try {
      let paths = req.paths;
      if (!paths) {
        const owner = BrowserWindow.fromWebContents(event.sender);
        const options = { title: '导入文档', properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'>,
          filters: [{ name: 'Markdown / Excalidraw', extensions: ['md', 'excalidraw'] }] };
        const selected = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
        if (selected.canceled) return okResult({ files: [] });
        paths = selected.filePaths;
      }
      const files = docs.importFiles(resolveTaskDir(req.todoId), paths);
      commitAllToGit('导入文档');
      broadcastDataChanged('content');
      broadcastDataChanged('drawings');
      return okResult({ files });
    } catch (error) {
      return failResult('document_import_failed', (error as Error).message);
    }
  });

  register('document.create', (_e, req) => {
    try {
      const taskDir = resolveTaskDir(req.todoId);
      const entry = docs.createNoteFile(taskDir, req.title ?? null);
      commitAllToGit(`新增文档 ${entry.label}`);
      broadcastDataChanged('content');
      return Promise.resolve(okResult(entry));
    } catch (err) {
      return Promise.resolve(failResult('document_create_failed', (err as Error).message));
    }
  });

  register('document.read', (_e, req) => {
    try {
      return Promise.resolve(okResult(docs.read(req.todoId, req.fileName, resolveTaskDir(req.todoId))));
    } catch (err) {
      return Promise.resolve(failResult('document_read_failed', (err as Error).message));
    }
  });

  register('document.write', (_e, req) => {
    try {
      const taskDir = resolveTaskDir(req.todoId);
      // 先记版本再落文件：版本历史是用户输入的唯一一份拷贝，文件写失败
      // (只读盘 / 同步软件锁) 时至少内容还在，saveContent 里的 writeToFile
      // 是 best-effort 的。
      const res = docs.saveContent(taskDir, req.todoId, req.fileName, req.content, req.expectVersion);
      commitAllToGit(`保存文档 ${labelForFileName(req.fileName)}`);
      broadcastDataChanged('content');
      return Promise.resolve(okResult(res));
    } catch (err) {
      const message = (err as Error).message;
      const isConflict = message.startsWith('version_conflict');
      return Promise.resolve(
        failResult(isConflict ? 'version_conflict' : 'document_write_failed', message),
      );
    }
  });

  register('document.rename', (_e, req) => {
    try {
      const taskDir = resolveTaskDir(req.todoId);
      // 文件名就是标签：改名 = 搬文件。返回实际落地的文件名，标签跟着它走。
      const fileName = docs.renameFile(taskDir, req.fileName, req.title);
      if (fileName !== req.fileName) {
        commitAllToGit(`重命名文档 ${labelForFileName(req.fileName)}`);
        // 改名 = 搬文件，目录扫描出来的列表变了，必须广播让 tab 重新拉。
        broadcastDataChanged('content');
      }
      return Promise.resolve(okResult({ fileName, label: labelForFileName(fileName) }));
    } catch (err) {
      return Promise.resolve(failResult('document_rename_failed', (err as Error).message));
    }
  });

  register('document.remove', (_e, req) => {
    try {
      const taskDir = resolveTaskDir(req.todoId);
      docs.removeFile(taskDir, req.fileName);
      commitAllToGit(`删除文档 ${labelForFileName(req.fileName)}`);
      broadcastDataChanged('content');
      return Promise.resolve(okResult(undefined as never));
    } catch (err) {
      return Promise.resolve(failResult('document_remove_failed', (err as Error).message));
    }
  });

  register('document.gitHistory', async (_e, req) => {
    try {
      const available = await gitHistory.gitAvailable();
      if (!available) return okResult({ available: false, entries: [] });
      const entries = (await gitHistory.getFileLog(todosDir, docRelPath(req.todoId, req.fileName))) ?? [];
      return okResult({ available: true, entries });
    } catch (err) {
      return failResult('git_history_failed', (err as Error).message);
    }
  });

  register('document.gitRestore', async (_e, req) => {
    try {
      const taskDir = resolveTaskDir(req.todoId);
      const content = await gitHistory.getFileAtSha(todosDir, docRelPath(req.todoId, req.fileName), req.sha);
      if (content == null) return failResult('git_restore_failed', `no content at ${req.sha}`);
      // 恢复出来的内容作为一个新版本写回(镜像到磁盘 + FTS 同步)，再提交，
      // 这样恢复本身也出现在历史里。
      docs.saveContent(taskDir, req.todoId, req.fileName, content);
      commitAllToGit(`从 git 恢复文档 ${labelForFileName(req.fileName)}`);
      broadcastDataChanged('content');
      return okResult(undefined as never);
    } catch (err) {
      return failResult('git_restore_failed', (err as Error).message);
    }
  });

  // ----- link.* -----
  //
  // 链接有自己的表 todo_links：它没有文件，所以吃不了「文件名 = 标签」那套
  // 规则，也就无法从任务目录推导出来。CRUD 都在这里。

  register('link.list', (_e, req) => {
    try {
      return Promise.resolve(okResult(links.list(req.todoId)));
    } catch (err) {
      return Promise.resolve(failResult('link_list_failed', (err as Error).message));
    }
  });

  register('link.pickFile', async (event) => {
    try {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const options = { title: '选择本地文件链接', properties: ['openFile'] as Array<'openFile'> };
      const selected = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
      if (selected.canceled || !selected.filePaths[0]) return okResult(null);
      const path = selected.filePaths[0];
      return okResult({ url: pathToFileURL(path).href, title: basename(path) });
    } catch (error) { return failResult('file_select_failed', (error as Error).message); }
  });

  register('link.openLocal', async (_event, req) => {
    try {
      const link = links.get(req.id);
      if (!link || !link.url.startsWith('file:')) throw new Error('不是本地文件链接');
      const path = fileURLToPath(link.url);
      if (!statSync(path).isFile()) throw new Error('本地文件不存在或已移动');
      if (req.action === 'reveal') shell.showItemInFolder(path);
      else if (req.action === 'open') {
        const error = await shell.openPath(path);
        if (error) throw new Error(error);
      } else throw new Error('不支持的打开方式');
      return okResult(undefined as never);
    } catch (error) { return failResult('local_link_open_failed', (error as Error).message); }
  });

  register('link.add', (_e, req) => {
    try {
      let snapshot = req.appLink ? appLinks?.snapshot(req.appLink) : null;
      if (req.appLink && !snapshot) throw Error('应用链接尚未初始化');
      let direct;
      let recognizedAppId;
      if (req.directAppLink && !snapshot) {
        const input = directAppLinkSchema.parse(req.directAppLink);
        const { app, template, parameters } = recognizeAppLink(req.url, appLinks?.list() ?? []);
        recognizedAppId = app?.id;
        if (app && template && parameters) {
          snapshot = { app: { id: app.id, name: app.name, icon: app.icon, scheme: app.scheme }, template, parameters };
        } else {
          directAppLinkScheme(req.url);
          direct = { name: app?.name ?? '未知应用', icon: input.icon ?? app?.icon ?? 'application' };
        }
      }
      const url = snapshot ? renderAppLink(snapshot.template, snapshot.app.scheme, snapshot.parameters) : req.url;
      if (!snapshot && !/^(https?|file):/i.test(url)) directAppLinkScheme(url);
      const link = links.add(req.todoId, url, req.title || snapshot?.template.name || (direct ? url : null), req.description ?? null, snapshot, direct);
      const usedAppId = snapshot?.app.id ?? recognizedAppId;
      if (usedAppId) appLinks?.used(usedAppId);
      broadcastDataChanged('content');
      return Promise.resolve(okResult(link));
    } catch (err) {
      return Promise.resolve(failResult('link_add_failed', (err as Error).message));
    }
  });

  register('link.remove', (_e, req) => {
    try {
      links.remove(req.id);
      broadcastDataChanged('content');
      return Promise.resolve(okResult(undefined as never));
    } catch (err) {
      return Promise.resolve(failResult('link_remove_failed', (err as Error).message));
    }
  });

  logger.info('document.* + link.* handlers registered');
}
