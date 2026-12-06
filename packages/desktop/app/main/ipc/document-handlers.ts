// IPC handlers for document.* channels (schema v21: 文档就是文件)。
//
// 所有写操作(新建 / 保存 / 删除 / 改名)结尾都会 best-effort 地 git commit
// 一次**整个** todos/ 目录 —— 一次文档操作往往同时动好几个路径(正文文件、
// todo.json、缩略图、以及 git 需要知道的删除)，只提交单个文件会让仓库和
// 工作区慢慢对不上。commitAll 没东西可提交时不建 commit，git 不可用时静默
// 返回 null：git 失败绝不能让用户的保存失败。

import { basename, join, relative, sep } from 'node:path';
import { lstatSync, statSync } from 'node:fs';
import {
  createOfficeTemplate,
  isOfficeKind,
  readOfficePayload,
  readPptxTemplate,
} from '../files/office-templates';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { okResult, failResult, register } from './router';
import { broadcastDataChanged } from './broadcast';
import { VERSION_CONFLICT_MESSAGE, type DocumentStore, type LinkStore } from '../files/documents';
import type {
  DocumentEditorBackendService,
  DocumentImportService,
  DocumentVersionDescriptionContext,
  DocumentVersionDescriptionInput,
  ImportedDocument,
} from '@ai-todo/contracts';
import type { TaskMetaStore } from '../files/task-meta';
import * as gitHistory from '../git-history';
import type { ULID } from '../../shared/todo-types';
import { logger } from '../logger';
import type { LinkAppStore } from '../settings/link-app-store';
import { directAppLinkSchema, directAppLinkScheme, recognizeAppLink, renderAppLink } from '../../shared/app-links';
import { dialog, BrowserWindow, shell } from 'electron';
import {
  hasWorkingCopy,
  nextVersionNumber,
  purgeLegacySnapshots,
  readDocumentVersions,
  sameBody,
  splitVersions,
  writeDocumentVersions,
} from '../files/document-versions';
import { WORKING_COPY_VERSION, type DocumentVersion, type DocumentVersionWorkingCopy } from '../../shared/document-versions';
import { normalizeWebLink } from '../../shared/web-links';

/** Resolver injected from packages/desktop/app/main/index.ts so handlers don't reach back into
 *  the wiring layer. Mirrors the same closure given to MarkdownStore. */
export type ResolveTaskDir = (todoId: ULID) => string;

export function registerDocumentHandlers(
  docs: DocumentStore,
  links: LinkStore,
  resolveTaskDir: ResolveTaskDir,
  todosDir: string,
  appLinks?: LinkAppStore,
  describeVersion?: (
    input: DocumentVersionDescriptionContext,
  ) => Promise<string>,
  taskMeta?: TaskMetaStore,
  importers?: DocumentImportService,
  documentEditors?: DocumentEditorBackendService,
  officeAvailable?: () => boolean,
  openOffice?: (path: string, senderId: number) => Promise<{ src: string; partition: string }>,
  closeOffice?: (senderId: number) => Promise<boolean>,
  pptTemplatePath?: () => string | null,
): void {
  const requireVersionCodec = (fileName: string) => {
    const codec = documentEditors?.versionCodecForFileName(fileName);
    if (!codec) {
      throw new Error('对应的文档编辑器尚未安装或未启用。');
    }
    return codec;
  };

  // Resolve the git relPath (the doc's file relative to the todosDir repo
  // root). Forward slashes for git.
  const docRelPath = (todoId: ULID, fileName: string): string =>
    relative(todosDir, join(resolveTaskDir(todoId), fileName)).split(sep).join('/');

  const readHistoricalBody = async (todoId: ULID, fileName: string, record: DocumentVersion): Promise<string | null> => {
    const codec = requireVersionCodec(fileName);
    const relPath = docRelPath(todoId, fileName);
    const sha = await gitHistory.findVersionCommit(todosDir, relPath, record.version)
      ?? await gitHistory.findFileCommitAt(todosDir, relPath, record.createdAt);
    const raw = sha ? await gitHistory.getFileAtSha(todosDir, relPath, sha) : null;
    return raw === null ? null : splitVersions(raw, codec).body;
  };

  /** 文档文件最后修改时间（毫秒）。文件不在时用 0。 */
  const modifiedAt = (taskDir: string, fileName: string): number => {
    try {
      return statSync(join(taskDir, fileName)).mtimeMs;
    } catch {
      return 0;
    }
  };

  /** 当前工作副本：磁盘上的正文跟最新版本不一样时才存在。
   *
   *  基线是最新版本在 Git 里的那份正文 —— 版本正文只存在于 Git 提交里，
   *  文档自己只留账本（版本号 / 时间 / 描述）。取不到基线就判断不了有没有
   *  改动，这时不显示工作副本。
   */
  const resolveWorkingCopy = async (
    todoId: ULID,
    fileName: string,
    body: string,
    newest: DocumentVersion | undefined,
  ): Promise<DocumentVersionWorkingCopy | null> => {
    if (!newest) return null;
    if (!hasWorkingCopy(
      body,
      await readHistoricalBody(todoId, fileName, newest),
      requireVersionCodec(fileName),
    )) return null;
    return {
      version: WORKING_COPY_VERSION,
      createdAt: modifiedAt(resolveTaskDir(todoId), fileName),
      description: '当前工作副本',
    };
  };

  // 版本记录住在文档里：Markdown 是文件尾部的注释块，绘图是顶层字段。
  // 这里只读写这份账本；某个版本的正文去 Git 历史里取。
  register('document.versionList', async (_event, req) => {
    const taskDir = resolveTaskDir(req.todoId);
    // 1.x 遗留的旧快照目录，新版本不再写它，顺手清掉。
    purgeLegacySnapshots(taskDir);
    // 文件里按时间正序追加，接口按新→旧返回（和 Git 历史一致）：
    // 面板默认预览最新的一条。
    const { body, versions } = readDocumentVersions(
      taskDir,
      req.fileName,
      requireVersionCodec(req.fileName),
    );
    const sorted = [...versions].sort((left, right) => right.version - left.version);
    const workingCopy = await resolveWorkingCopy(req.todoId, req.fileName, req.draftContent ?? body, sorted[0]);
    return okResult({ versions: sorted, workingCopy });
  });
  register('document.versionRead', async (_event, req) => {
    const taskDir = resolveTaskDir(req.todoId);
    // 工作副本（版本号 0）不在账本里 —— 它就是磁盘上的当前正文。
    if (req.version === WORKING_COPY_VERSION) {
      const { body } = readDocumentVersions(
        taskDir,
        req.fileName,
        requireVersionCodec(req.fileName),
      );
      return okResult({
        version: WORKING_COPY_VERSION,
        createdAt: modifiedAt(taskDir, req.fileName),
        description: '当前工作副本',
        content: body,
        available: true,
      });
    }
    const { versions } = readDocumentVersions(
      taskDir,
      req.fileName,
      requireVersionCodec(req.fileName),
    );
    const record = versions.find(version => version.version === req.version);
    if (!record) return failResult('version_not_found', `找不到版本 ${req.version}`);
    const content = await readHistoricalBody(req.todoId, req.fileName, record);
    return okResult({
      ...record,
      content: content ?? '',
      available: content !== null,
    });
  });
  register('document.versionSuggestDescription', async (_event, req) => {
    docs.assertFileName(req.fileName);
    const kind = docs.kindForFileName(req.fileName);
    if (
      !kind ||
      !documentEditors?.supportsVersionDescription(kind)
    ) {
      return failResult('ai_unavailable', '该文档类型仅支持本地填写版本描述');
    }
    if (!describeVersion) return failResult('ai_unavailable', '请先配置 AI 模型。');
    const codec = requireVersionCodec(req.fileName);
    const { body, versions } = readDocumentVersions(
      resolveTaskDir(req.todoId),
      req.fileName,
      codec,
    );
    const latestNumber = nextVersionNumber(versions) - 1;
    const latest = versions.find(version => version.version === latestNumber);
    const base = latest ? await readHistoricalBody(req.todoId, req.fileName, latest) : null;
    const current = req.draftContent === undefined
      ? body
      : splitVersions(req.draftContent, codec).body;
    const input: DocumentVersionDescriptionInput = {
      fileName: req.fileName,
      base,
      current,
      firstVersion: !latest,
    };
    const context = documentEditors.versionDescriptionContext(kind, input);
    if (!context) {
      return failResult('ai_unavailable', '该文档类型仅支持本地填写版本描述');
    }
    return okResult(await describeVersion(context));
  });
  register('document.versionCreate', async (_event, req) => {
    // 版本内容锚在 Git 上 —— 仓库得先在（启动时的初始化是 fire-and-forget）。
    await gitHistory.ensureGitRepo(todosDir);
    const taskDir = resolveTaskDir(req.todoId);
    const codec = requireVersionCodec(req.fileName);
    const { body, versions } = readDocumentVersions(
      taskDir,
      req.fileName,
      codec,
    );
    // 版本号说的是「这一刻的内容」；正文被别的路径改过就别记了。
    // 抛出去会被 router 统一包成 handler_error，渲染层分不出冲突，
    // 所以这里自己返回带 code 的失败结果。
    if (
      req.expectedContent !== undefined &&
      !sameBody(body, req.expectedContent, codec)
    ) {
      return failResult('version_conflict', VERSION_CONFLICT_MESSAGE);
    }
    const version = nextVersionNumber(versions);
    const description = (req.description ?? '').trim();
    const record: DocumentVersion = { version, createdAt: Date.now(), description };
    // 先等保存那次提交落地 —— 否则「提交整棵目录」会把刚写进去的记录
    // 一起卷走，版本锚点就没了。
    await gitHistory.awaitPendingCommits();
    writeDocumentVersions(
      taskDir,
      req.fileName,
      body,
      [...versions, record],
      codec,
    );
    await gitHistory.commitFileUntilCommitted(
      todosDir,
      docRelPath(req.todoId, req.fileName),
      gitHistory.versionCommitMessage(version, description),
    );
    commitAllToGit(`创建版本 ${version} ${docs.labelForFileName(req.fileName)}`);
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

  register('document.list', (_e, req) => {
    try {
      const taskDir = resolveTaskDir(req.todoId);
      // 确保进展文档存在 —— 覆盖 v11 迁移之后新建的任务(那个迁移只回填了
      // 迁移时已存在的任务)。
      docs.ensureDefaultDocs(req.todoId, taskDir);
      const files = docs.listFiles(taskDir);
      for (const file of files) {
        if (file.kind !== 'progress' && file.kind !== 'note_md') {
          taskMeta?.ensureDocumentId(
            req.todoId,
            file.fileName,
            file.kind,
          );
        }
      }
      return Promise.resolve(okResult({ files }));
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
      taskMeta?.refresh(req.todoId, files);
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
        const extensions = [...new Set([
          ...(documentEditors?.activeFileExtensions() ?? docs.fileExtensions())
            .map(extension => extension.replace(/^\./, '')),
          ...(importers?.extensions() ?? []).map(extension =>
            extension.replace(/^\./, '')),
        ])];
        const options = { title: '导入文档', properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'>,
          filters: [{ name: '支持的文档', extensions }] };
        const selected = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
        if (selected.canceled) return okResult({ files: [] });
        paths = selected.filePaths;
      }
      const taskDir = resolveTaskDir(req.todoId);
      const copies: string[] = [];
      const conversions: ImportedDocument[] = [];
      for (const path of paths) {
        if (!statSync(path).isFile()) throw new Error('只能导入文件');
        try {
          const converted = await importers?.convert(path, {
            ...req.importOptions,
            ...(req.markdownAsMindMap === undefined
              ? {}
              : { 'markdown-as-mindmap': req.markdownAsMindMap }),
          });
          if (converted) {
            conversions.push(...converted);
          } else {
            copies.push(path);
          }
        } catch (error) {
          throw new Error(
            `${basename(path)}：${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }
      }
      if (documentEditors) {
        for (const fileName of [
          ...copies.map(path => basename(path)),
          ...conversions.map(document => document.fileName),
        ]) {
          const kind = docs.kindForFileName(fileName);
          if (kind && !documentEditors.isAvailable(kind)) {
            throw new Error(
              `${fileName}：对应的文档编辑器尚未安装或未启用。`,
            );
          }
        }
      }
      const files = docs.importFiles(taskDir, copies, conversions);
      commitAllToGit('导入文档');
      broadcastDataChanged('content');
      broadcastDataChanged('drawings');
      return okResult({ files });
    } catch (error) {
      return failResult('document_import_failed', (error as Error).message);
    }
  });

  register('document.create', async (_e, req) => {
    try {
      const office = isOfficeKind(req.kind);
      if (
        req.kind &&
        (office ? !officeAvailable?.() : documentEditors && !documentEditors.isAvailable(req.kind))
      ) {
        return Promise.resolve(failResult(
          'editor_unavailable',
          '对应的文档编辑器尚未安装或未启用。',
        ));
      }
      const taskDir = resolveTaskDir(req.todoId);
      // Office 文件是二进制容器，沿用文档命名和 UUID 登记流程。
      const templatePath = req.kind === 'pptx' ? pptTemplatePath?.() ?? null : null;
      const bytes = isOfficeKind(req.kind)
        ? req.kind === 'pptx' && templatePath
          ? await readPptxTemplate(templatePath)
          : await createOfficeTemplate(req.kind)
        : undefined;
      const entry = req.kind
        ? docs.createFileOfKind(taskDir, req.kind, req.title, bytes)
        : docs.createNoteFile(taskDir, req.title);
      try {
        taskMeta?.ensureDocumentId(req.todoId, entry.fileName, entry.kind);
      } catch (error) {
        docs.removeFile(taskDir, entry.fileName);
        throw error;
      }
      commitAllToGit(`新增文档 ${entry.label}`);
      broadcastDataChanged('content');
      return Promise.resolve(okResult(entry));
    } catch (err) {
      return Promise.resolve(failResult('document_create_failed', (err as Error).message));
    }
  });

  register('document.openOffice', async (event, req) => {
    try {
      if (!officeAvailable?.() || !openOffice) throw new Error('请先安装 Office 插件');
      docs.assertFileName(req.fileName);
      if (!isOfficeKind(docs.kindForFileName(req.fileName) ?? undefined)) throw new Error('不支持此 Office 文件格式');
      const path = join(resolveTaskDir(req.todoId), req.fileName);
      if (!lstatSync(path).isFile()) throw new Error('文档不存在');
      return okResult(await openOffice(path, event.sender.id));
    } catch (error) {
      return failResult('office_open_failed', (error as Error).message);
    }
  });
  register('document.closeOffice', async event => {
    try {
      return okResult(await closeOffice?.(event.sender.id) ?? true);
    } catch (error) {
      return failResult('office_close_failed', (error as Error).message);
    }
  });

  register('document.read', (_e, req) => {
    try {
      const kind = docs.kindForFileName(req.fileName) ?? undefined;
      if (isOfficeKind(kind)) {
        const { bytes, version } = docs.readBinary(resolveTaskDir(req.todoId), req.fileName);
        return Promise.resolve(okResult({ content: bytes.toString('base64'), version }));
      }
      return Promise.resolve(okResult(docs.read(req.todoId, req.fileName, resolveTaskDir(req.todoId))));
    } catch (err) {
      return Promise.resolve(failResult('document_read_failed', (err as Error).message));
    }
  });

  register('document.write', async (_e, req) => {
    try {
      const taskDir = resolveTaskDir(req.todoId);
      // 先记版本再落文件：版本历史是用户输入的唯一一份拷贝，文件写失败
      // (只读盘 / 同步软件锁) 时至少内容还在，saveContent 里的 writeToFile
      // 是 best-effort 的。
      const kind = docs.kindForFileName(req.fileName) ?? undefined;
      let res;
      if (isOfficeKind(kind)) {
        if (!officeAvailable?.()) throw new Error('请先安装 Office 插件');
        if (req.expectVersion === undefined) throw new Error('请先读取 Office 文档再保存');
        const bytes = await readOfficePayload(kind, req.content);
        res = docs.saveBinary(taskDir, req.fileName, bytes, req.expectVersion);
      } else {
        res = docs.saveContent(taskDir, req.todoId, req.fileName, req.content, req.expectVersion);
      }
      commitAllToGit(`保存文档 ${docs.labelForFileName(req.fileName)}`);
      broadcastDataChanged('content');
      return Promise.resolve(okResult(res));
    } catch (err) {
      const message = (err as Error).message;
      const isConflict = message.startsWith('version_conflict');
      return Promise.resolve(
        failResult(
          isConflict ? 'version_conflict' : 'document_write_failed',
          isConflict ? VERSION_CONFLICT_MESSAGE : message,
        ),
      );
    }
  });

  register('document.rename', (_e, req) => {
    try {
      const taskDir = resolveTaskDir(req.todoId);
      // 文件名就是标签：改名 = 搬文件。返回实际落地的文件名，标签跟着它走。
      const fileName = docs.renameFile(taskDir, req.fileName, req.title, (renamed) => {
        taskMeta?.update(req.todoId, meta => {
          const ref = meta.documents.find(doc => doc.fileName === req.fileName);
          if (ref) ref.fileName = renamed;
        });
      });
      if (fileName !== req.fileName) {
        commitAllToGit(`重命名文档 ${docs.labelForFileName(req.fileName)}`);
        // 改名 = 搬文件，目录扫描出来的列表变了，必须广播让 tab 重新拉。
        broadcastDataChanged('content');
      }
      return Promise.resolve(okResult({ fileName, label: docs.labelForFileName(fileName) }));
    } catch (err) {
      return Promise.resolve(failResult('document_rename_failed', (err as Error).message));
    }
  });

  register('document.remove', (_e, req) => {
    try {
      const taskDir = resolveTaskDir(req.todoId);
      docs.removeFile(taskDir, req.fileName);
      taskMeta?.refresh(req.todoId, docs.listFiles(taskDir));
      commitAllToGit(`删除文档 ${docs.labelForFileName(req.fileName)}`);
      broadcastDataChanged('content');
      return Promise.resolve(okResult(undefined as never));
    } catch (err) {
      return Promise.resolve(failResult('document_remove_failed', (err as Error).message));
    }
  });

  // ----- link.* -----
  //
  // 链接记录住在任务的 todo.json 里：它没有文件，所以吃不了「文件名 = 标签」那套
  // 规则，也就无法从任务目录推导出来。CRUD 都在这里。

  register('link.list', (_e, req) => {
    try {
      return Promise.resolve(okResult(links.list(req.todoId)));
    } catch (err) {
      return Promise.resolve(failResult('link_list_failed', (err as Error).message));
    }
  });

  register('link.pickFile', async (event, req) => {
    try {
      const localKind = req?.kind === 'directory' ? 'directory' : 'file';
      const owner = BrowserWindow.fromWebContents(event.sender);
      const options = {
        title: localKind === 'directory' ? '选择本地目录链接' : '选择本地文件链接',
        properties: [localKind === 'directory' ? 'openDirectory' : 'openFile'] as Array<'openFile' | 'openDirectory'>,
      };
      const selected = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
      if (selected.canceled || !selected.filePaths[0]) return okResult(null);
      const path = selected.filePaths[0];
      return okResult({ url: pathToFileURL(path).href, title: basename(path), localKind });
    } catch (error) { return failResult('file_select_failed', (error as Error).message); }
  });

  register('link.openWeb', async (_event, req) => {
    const url = normalizeWebLink(req.url);
    if (!url) return failResult('invalid_web_link', '请输入有效的 HTTP 或 HTTPS 网页地址');
    try {
      await shell.openExternal(url);
      return okResult(undefined);
    } catch {
      return failResult('web_link_open_failed', '无法打开默认浏览器，请检查系统的默认浏览器设置');
    }
  });

  register('link.openLocal', async (_event, req) => {
    try {
      const link = links.get(req.id);
      if (!link || !link.url.startsWith('file:')) throw new Error('不是本地文件或目录链接');
      const path = fileURLToPath(link.url);
      const stat = statSync(path);
      if (!stat.isFile() && !stat.isDirectory()) throw new Error('本地文件或目录不存在或已移动');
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
      const localKind = req.localKind === 'file' || req.localKind === 'directory' ? req.localKind : undefined;
      const link = links.add(req.todoId, url, req.title || snapshot?.template.name || (direct ? url : null), req.description ?? null, snapshot, direct, localKind);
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
