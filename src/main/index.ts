// Single source of truth for IPC handlers wiring, window factory, lifecycle.

import { app, BrowserWindow, protocol, net, Menu, dialog } from 'electron';
import { installOfflineNetworkPolicy } from './security/offline-network';
import { join } from 'node:path';
import { CompactWindowController } from './compact-window';
import { PetService } from './pet/service';
import { registerAutomations } from './automation/service';
import { registerSkillHandlers } from './skills/service';
import { mkdirSync, readFileSync, statSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { cpSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { userInfo } from 'node:os';
import { installRouter, okResult, failResult, register } from './ipc/router';
import { pickDirectory } from './ipc/pick-directory';
import { registerTodoHandlers } from './ipc/todo-handlers';
import { registerContentHandlers } from './ipc/content-handlers';
import { registerDrawingCanvasHandlers, getDrawingCanvasHost } from './ipc/drawing-canvas-handlers';
import { registerDocumentHandlers } from './ipc/document-handlers';
import { registerDiagnosticsHandlers } from './ipc/diagnostics-handler';
import { registerHealthHandlers } from './ipc/health-handler';
import { registerUpdaterHandlers } from './ipc/updater-handler';
import { registerBackupHandlers } from './ipc/backup-handler';
import { registerLinkHandlers } from './ipc/link-handlers';
import { registerAppLinkHandlers } from './ipc/app-link-handlers';
import { LinkAppStore, importLegacyLinkApps } from './settings/link-app-store';
import { readLegacyLinkAppArchive, legacyLinkAppArchivePath } from './db/link-app-legacy';
import { registerCapturePreviewHandler } from './ipc/capture-preview-handler';
import { registerStartupHandler } from './ipc/startup-handler';
import { resolveEndpoint } from './ai/endpoints';
import { registerTagHandlers } from './ipc/tag-handler';
import { startupState } from './startup-state';
import { logger } from './logger';
import type { DbHandle } from './db/schema';
import { retireLegacyTables } from './db/legacy-db-cleanup';
import { TaskAutoCommit } from './files/task-auto-commit';
import type Database from 'better-sqlite3';
import { newId } from './ids';
import { FileProgressLog, TaskMetaStore } from './files/task-meta';
import {
  readLegacyTaskChildrenArchive,
  legacyTaskChildrenArchivePath,
  importLegacyTaskChildren,
} from './db/task-children-migration';
import { TodoRepo } from './db/todo-repo';
import { TagService, importLegacyTagCatalog } from './tags/tag-service';
import { readLegacyTagCatalogArchive, legacyTagCatalogArchivePath } from './db/tag-legacy';
import { ConversationStore } from './files/conversation-store';
import {
  importLegacyConversationRows,
  legacyConversationArchivePath,
  readLegacyConversationArchive,
} from './db/conversation-legacy';
import { MarkdownStore } from './files/markdown';
import { DrawingStore } from './files/drawings';
import { DocumentStore, LinkStore } from './files/documents';
import { TaskFileIndex } from './files/task-files';
import * as gitHistory from './git-history';
import { InboxStore } from './files/inbox';
import * as composerInbox from './ai/composer-inbox';
import { registerScreenshotHandlers } from './screenshot/handlers';
import { SettingsStore } from './settings/store';
import { CaptureController } from './shortcuts/capture';
import { TrayController } from './tray/tray';
import { ClipboardWatcher } from './clipboard/watcher';
import { installAppMenu, showAbout, popupCategory } from './menu';
import { schedulePlanReminder } from './notification/plan-reminder';
import {
  DB_FILENAME,
  TODOS_SUBDIR,
  DRAWINGS_SUBDIR,
  ATTACHMENTS_SUBDIR,
  APP_PRODUCT_NAME,
  APP_USER_MODEL_ID,
} from '../shared/constants';
import type { ULID } from '../shared/todo-types';

installOfflineNetworkPolicy();

// Headless/CI Windows images do not always ship the GPU runtime DLLs Chromium
// probes at startup. Disable acceleration only for E2E so the real application
// keeps its normal hardware-accelerated rendering path.
if (process.env['ELECTRON_E2E'] === '1') {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-software-rasterizer');
}

// Dev-only Chromium DevTools Protocol (CDP) endpoint. Exposes the running
// renderer at http://localhost:9222/json so external clients (Node scripts,
// Puppeteer, VSCode attach, etc.) can drive it the same way Chrome DevTools
// drives a normal browser tab. This is the canonical way to debug an Electron
// renderer from outside the app — `mcp_browser` is tied to the desktop's
// in-app FilePanel and cannot reach Electron BrowserWindows, so without this
// port every styling iteration had to bounce through the user.
//
// Gating: dev builds only (`!app.isPackaged`). Production builds must never
// expose a remote debugger to anyone who can open localhost on the host.
// Override: set `ELECTRON_REMOTE_DEBUG=0` to force-disable even in dev, or
// `ELECTRON_REMOTE_DEBUG_PORT=<n>` to pick a non-default port.
if (!app.isPackaged && process.env['ELECTRON_REMOTE_DEBUG'] !== '0') {
  const cdpPort = Number(process.env['ELECTRON_REMOTE_DEBUG_PORT'] ?? 9222);
  if (Number.isFinite(cdpPort)) {
    app.commandLine.appendSwitch('remote-debugging-port', String(cdpPort));
    app.commandLine.appendSwitch('remote-allow-origins', '*');
    logger.info(`CDP 远程调试已启用: http://localhost:${cdpPort}/json`);
  }
}

// Single-instance lock. A second launch (e.g. clicking the shortcut while the
// tray app is alive) should surface the existing window, NOT start a second
// process — `app.quit()` on the loser + `second-instance` on the winner handles
// this without ever creating a duplicate window. Applies in both prod and dev:
// in dev each `pnpm dev` previously opened its own window, which contradicts
// the "one app = one window" expectation.
//
// DEV escape hatch: Windows often orphans the electron child when `pnpm dev`
// is Ctrl+C'd, and that orphan keeps holding the lock so the next `pnpm dev`
// gets gotLock=false → app.quit() → no window. Set
// `ELECTRON_ALLOW_MULTI_INSTANCE=1` to bypass the lock in that scenario
// (one-off: kill the orphan or restart Windows, then unset it).
const allowMulti = process.env['ELECTRON_ALLOW_MULTI_INSTANCE'] === '1';
let toggleFloatingWindow: (() => void) | undefined;
let pendingFloatingToggle = process.argv.includes('--toggle-floating');
if (allowMulti) {
  logger.warn('ELECTRON_ALLOW_MULTI_INSTANCE=1 — 单实例锁已禁用,可启动多个窗口');
}
const gotLock = allowMulti ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (argv.includes('--toggle-floating')) {
      if (toggleFloatingWindow) toggleFloatingWindow(); else pendingFloatingToggle = !pendingFloatingToggle;
      return;
    }
    // A second launch tried to start while this one is alive (likely hidden to
    // tray, or just an idle window). Surface the existing window — restore()+
    // focus() alone leave a hidden window hidden, which looks like "the app
    // won't come up" to the user.
    const all = BrowserWindow.getAllWindows();
    if (all[0]) {
      if (all[0].isMinimized()) all[0].restore();
      all[0].show();
      all[0].focus();
    }
  });

  // Windows taskbar identity. The running EXE in `pnpm dev` / `pnpm preview`
  // is electron.exe — without these calls the taskbar's right-click menu
  // shows "Electron" + the Electron icon (Windows pulls the display name +
  // icon from the AUMID shortcut, which it builds from the EXE's metadata
  // the first time the AUMID is registered). And a different AUMID across
  // dev vs packaged builds would split the app into two taskbar entries on
  // upgrade. Setting the name + a stable reverse-DNS AUMID before the first
  // window opens registers the taskbar entry under our identity and matches
  // the packaged build's `appId` from package.json.
  //
  // Order matters. Electron's `app.setName()` on Windows internally calls
  // `SetCurrentProcessExplicitAppUserModelID(name)` IF no explicit AUMID has
  // been set yet — so calling `setName` FIRST registers "AI待办" as the
  // taskbar display label, then `setAppUserModelId` overrides the id with a
  // stable reverse-DNS string (matching the packaged build's appId) without
  // disturbing the display label.
  //
  // userData preservation: `app.setName()` also shifts the implicit userData
  // directory (default = %APPDATA%/<appName>). Capture the current path
  // BEFORE the rename so existing dev users' data at %APPDATA%/todo-list
  // isn't orphaned on upgrade. `setPath` re-asserts the original — currently
  // package.json's productName already yields %APPDATA%/AI待办 so this is a
  // no-op today, but it guards against future productName drift.
  const userDataPath = app.getPath('userData');
  app.setName(APP_PRODUCT_NAME);
  app.setAppUserModelId(APP_USER_MODEL_ID);
  app.setPath('userData', userDataPath);

  bootstrap();
}

// Quit flag lives on the module rather than the App instance — module augmentation
// of electron's App interface collides with the way electron's d.ts declares it.
let isQuitting = false;
app.on('before-quit', () => { isQuitting = true; });

// Register `app://` as a privileged scheme so the renderer can use it
// without triggering an "open with…" dialog on Windows. Must be done before
// app.ready so the scheme is recognised by all subsequent load calls.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
  {
    // attachment://<id> serves the attachment file bytes recorded in the task's
    // todo.json. Lets the
    // WYSIWYG progress doc embed <img src="attachment://<id>"> without inlining
    // base64 and without ever exposing the main-process absolute path.
    scheme: 'attachment',
    privileges: { secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

function bootstrap(): void {
  // whenReady fires after Chromium has finished its own setup; measure from
  // there so the logs reflect "time the user is waiting for content", not
  // cold-process / disk-paging noise.
  void app.whenReady().then(async () => {
    const bootStart = Date.now();
    const mark = (label: string): number => {
      const t = Date.now() - bootStart;
      logger.info(`startup[core]: ${label} @ ${t}ms`);
      return t;
    };

    // Register `app://` to serve files from out/renderer. We use net.fetch
    // so the same code path works for both disk files (prod) and dev server.
    // Cheap (just installs a handler); not timing-meaningful.
    if (!process.env['ELECTRON_RENDERER_URL']) {
      protocol.handle('app', async (req) => {
        try {
          const u = new URL(req.url);
          // app://todo-list/<path> -> out/renderer/<path>
          const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
          const file = join(__dirname, '../renderer', rel);
          return await net.fetch(`file:///${file.replace(/\\/g, '/')}`);
        } catch (err) {
          logger.error(`protocol handler: ${(err as Error).message}`);
          return new Response('not found', { status: 404 });
        }
      });
    }

    // Phase: window-ready comes very early so the renderer's static splash
    // can paint before we finish core init. Window creation only — IPC +
    // stores finish before window.show() fires (ready-to-show waits for the
    // first paint, so we want the page to load the splash first).
    startupState.setCorePhase('window');
    const main = createMainWindow();
    main.once('ready-to-show', () => {
      logger.info(`startup[core]: window shown @ ${Date.now() - bootStart}ms`);
      main.show();
    });
    mark('window-created');

    // Phase: settings + data dir + DB. Synchronous on purpose — the renderer
    // is gated on core-ready (see startup-state.markCoreReady below), so we
    // can't honestly mark the app usable until the DB has been opened and
    // migrations have completed. We do NOT mark core-ready for the renderer
    // to start fetching todos — that comes after the file stores are also
    // constructed.
    startupState.setCorePhase('settings');
    const settings = new SettingsStore();
    const compact = new CompactWindowController(main, settings);
    toggleFloatingWindow = () => compact.toggle();
    register('app.compact', (_event, req) => {
      if (req.enabled) compact.show(); else compact.restore(req.todoId);
      return okResult(undefined);
    });
    app.on('before-quit', () => compact.destroy());
    register('app.compactSize', (_event, req) => {
      if (Number.isFinite(req.count)) compact.fit(req.count);
      return okResult(undefined);
    });
    register('app.compactConfigure', (_event, req) => okResult(compact.configure(req)));
    register('app.compactMenu', () => { compact.popupMenu(); return okResult(undefined); });
    // boot 时把持久化的 logger 阈值推给单例——之前的所有 main 启动日志
    // 会按 'info' 跑（默认）；持久化值生效后，从这里开始的所有 logger 调用
    // 都按新阈值过滤。让 logger 先 import 一次，等 settings 拿到再 set。
    // NOTE: 局部变量必须改名 `loggerMod` —— 同名 const 会通过 lexical
    // scope 遮蔽顶层 `import { logger } from './logger'`，而 `mark`
    // 闭包在 line 151 已定义并引用顶层 logger；transpile 时 TS 会把
    // mark 内的 logger 引用错绑到下面的 `const` 上，造成 TDZ。
    const { logger: loggerMod } = await import('./logger');
    loggerMod.setThreshold(settings.get().logLevel);
    loggerMod.info(`boot: logLevel=${settings.get().logLevel}`);
    const rootDir = settings.getDataDir();
    mark('settings-loaded');

    startupState.setCorePhase('data-dir');
    mkdirSync(rootDir, { recursive: true });
    const dbPath = join(rootDir, DB_FILENAME);
    const todosDir = join(rootDir, TODOS_SUBDIR);
    const drawingsDir = join(rootDir, DRAWINGS_SUBDIR);
    const attachmentsDir = join(rootDir, ATTACHMENTS_SUBDIR);

    const aiWorkspaceDir = settings.getAIWorkspaceDir();

    mkdirSync(todosDir, { recursive: true });
    mkdirSync(drawingsDir, { recursive: true });
    mkdirSync(attachmentsDir, { recursive: true });
    mkdirSync(aiWorkspaceDir, { recursive: true });

    // 任务数据目录自带 Git 仓库时，写入后自动提交（写入触发 + 定时兜底）。
    // 目录里没有 .git 就什么都不做 —— 「有 .git」本身就是用户的显式选择。
    const taskAutoCommit = new TaskAutoCommit(todosDir);
    taskAutoCommit.start();

    composerInbox.initComposerInbox(rootDir, aiWorkspaceDir);

    // 1.1.0：把旧的对话记录（<dataDir>/pi-sdk/sessions）与图片搬进工作区。
    // 先复制后删原件 —— 搬不动就留着，下次启动再试。
    try {
      const { migrateLegacyAiStorage } = await import('./ai/ai-storage-migration');
      const moved = migrateLegacyAiStorage(rootDir, aiWorkspaceDir);
      if (moved.sessions || moved.images) {
        logger.info(
          `ai-storage: moved ${moved.sessions} conversation transcript(s) and ${moved.images} image(s) into ai-workspace`,
        );
      }
    } catch (err) {
      logger.warn(`ai-storage: migration failed: ${(err as Error).message}`);
    }

    // 桌宠状态：pet.sqlite → host.json / state.json。
    try {
      const { migrateLegacyPetStore } = await import('./pet/pet-store');
      const petMigration = await migrateLegacyPetStore(rootDir);
      if (petMigration.migrated) logger.info('pet: migrated legacy pet.sqlite into JSON state files');
    } catch (err) {
      logger.warn(`pet: legacy migration failed: ${(err as Error).message}`);
    }

    mark('data-dirs-created');

    // 1.1.0：只有存在遗留数据库时才打开它 —— 新装不再创建库文件。
    // 老库会被迁移（对话列表 → 工作区），迁移完成后整个库文件被删掉。
    startupState.setCorePhase('db-open');
    let handle: DbHandle | null = null;
    if (existsSync(dbPath)) {
      // 动态加载：只有真的存在遗留库时才把 better-sqlite3 拉进来。
      const { openDb } = await import('./db/schema');
      handle = openDb(dbPath);
      mark('db-opened');
    }
    // 遗留库句柄：只在迁移老装时存在。迁移完成后置空 —— 1.1.0 起
    // 应用运行时不再持有任何数据库连接。
    let legacyDb: Database.Database | undefined = handle?.db;

    // v34 迁移把 `link_applications` 表导出成了归档 JSON（见
    // src/main/db/link-app-legacy.ts）。这里把它并进配置文件 —— 应用链接
    // 配置从此住在 config.json，不再是数据库里的一张表。
    try {
      const legacyRows = readLegacyLinkAppArchive(rootDir);
      if (legacyRows.length) {
        const moved = importLegacyLinkApps(settings, legacyRows);
        logger.info(`link-apps: migrated ${moved} application config(s) into config.json`);
        // 归档已消费 —— 删掉，避免下次启动重复并入。
        rmSync(legacyLinkAppArchivePath(rootDir), { force: true });
      }
    } catch (err) {
      // 迁移失败不能挡住启动：配置还在归档里，下次启动会重试。
      logger.warn(`link-apps: legacy import failed: ${(err as Error).message}`);
    }

    // v35 迁移把 `tag_catalog` 表导出成了归档 JSON（见
    // src/main/db/tag-legacy.ts）。这里把它并进配置文件 —— 标签目录从此住在
    // config.json，不再是数据库里的一张表。
    try {
      const legacyTags = readLegacyTagCatalogArchive(rootDir);
      if (legacyTags.length) {
        const moved = importLegacyTagCatalog(settings, legacyTags);
        logger.info(`tag-catalog: migrated ${moved} entry(ies) into config.json`);
        // 归档已消费 —— 删掉，避免下次启动重复并入。
        rmSync(legacyTagCatalogArchivePath(rootDir), { force: true });
      }
    } catch (err) {
      // 迁移失败不能挡住启动：目录还在归档里，下次启动会重试。
      logger.warn(`tag-catalog: legacy import failed: ${(err as Error).message}`);
    }

    // v37 迁移把任务数据（todos 表 + tags 表）导出成了归档 JSON
    // （见 src/main/db/task-rows-migration.ts）。这里把它们并进各任务
    // 的 todo.json —— 任务从此只存在于文件里。
    //
    // 顺序：先并任务本体（建目录 + 写 todo.json），再并 v36 的子数据
    // （链接 / 附件 / 进展时间线）。反过来不行 —— 子数据要落进已经
    // 存在的任务目录。
    const { importLegacyTaskRows, readLegacyTaskArchive, legacyTaskArchivePath } = await import(
      './db/task-rows-migration'
    );

    // 任务状态存储。v37 起它既是子数据的容器，也是任务↔目录
    // 关联的权威来源（关联存在文件里，不再是数据库列）。
    const taskMeta = new TaskMetaStore(todosDir);
    const progressLog = new FileProgressLog(taskMeta, newId);

    try {
      const legacyTasks = readLegacyTaskArchive(rootDir);
      if (legacyTasks.length) {
        const moved = importLegacyTaskRows(taskMeta, legacyTasks);
        logger.info(`tasks: migrated ${moved} task(s) from SQLite into todo.json`);
        rmSync(legacyTaskArchivePath(rootDir), { force: true });
      }
    } catch (err) {
      logger.warn(`tasks: legacy import failed: ${(err as Error).message}`);
    }

    // TagService owns the tag catalog (config.json) + the rename / merge /
    // cleanup flow. The repo hook below ensures any tag name attached to
    // a task (incl. ones AI tools created) lands in the catalog without a
    // separate settings-page round-trip.
    const tags = new TagService(settings, taskMeta);

    // 任务目录解析器。v37 起关联在文件里，目录改名不会让关联
    // 失效（关联跟着 todo.json 走）。
    const { TaskDirectoryStore } = await import('./files/task-directories');
    const taskDirectories = new TaskDirectoryStore(todosDir, taskMeta);
    const resolveTaskDir = (id: ULID): string => taskDirectories.resolve(id);

    const repo = new TodoRepo((names) => tags.activateUsedNames(names), {
      store: taskMeta,
      progressLog,
    });

    // v36 迁移把任务子数据（链接 / 附件 / 进展时间线）导出成了归档 JSON
    // （见 src/main/db/task-children-migration.ts）。这里把它们并进各任务
    // 的 todo.json —— 子数据从此跟着任务目录走。
    try {
      const legacyChildren = readLegacyTaskChildrenArchive(rootDir);
      const legacyTaskCount = Object.keys(legacyChildren).length;
      if (legacyTaskCount > 0) {
        const moved = importLegacyTaskChildren(taskMeta, legacyChildren);
        logger.info(
          `task-children: migrated ${moved} record(s) into todo.json for ${legacyTaskCount} task(s)`,
        );
        rmSync(legacyTaskChildrenArchivePath(rootDir), { force: true });
      }
    } catch (err) {
      // 迁移失败不能挡住启动：数据还在归档里，下次启动会重试。
      logger.warn(`task-children: legacy import failed: ${(err as Error).message}`);
    }
    register('app.compactProgress', (_event, req) => {
      const todo = repo.get(req.todoId);
      if (!todo || todo.deletedAt !== null) return failResult('todo_not_found', '任务不存在或已删除');
      if (todo.kind === 'group') return failResult('group_untracked', '分组不参与待办跟踪');
      compact.showProgress(todo.id);
      return okResult(undefined);
    });
    register('app.compactTaskMenu', async (_event, req) => {
      const todo = repo.get(req.todoId);
      if (!todo || todo.deletedAt !== null) return failResult('todo_not_found', '任务不存在或已删除');
      if (todo.kind === 'group') return failResult('group_untracked', '分组不参与待办跟踪');
      return okResult(await compact.popupTaskMenu(todo));
    });
    // 会话标题里的任务名来自文件层（v37 起 todos 表退休）。
    // 1.1.0 起会话本身也住在文件里 —— <workspace>/conversations/<id>/conversation.json。
    const conversations = new ConversationStore(aiWorkspaceDir, (id) => {
      const todo = repo.get(id as ULID);
      return todo && todo.deletedAt === null ? todo.title : null;
    });

    // v38 迁移把对话列表从 SQLite 导出成了归档 JSON（见 db/conversation-legacy.ts）。
    // 这里把它并进工作区 —— 对话从此只存在于文件里。
    try {
      const legacyConversations = readLegacyConversationArchive(rootDir);
      if (legacyConversations.length) {
        const moved = importLegacyConversationRows(conversations, legacyConversations);
        logger.info(`conversations: migrated ${moved} conversation(s) from SQLite into ai-workspace`);
        rmSync(legacyConversationArchivePath(rootDir), { force: true });
      }
    } catch (err) {
      // 迁移失败不能挡住启动：对话还在归档里，下次启动会重试。
      logger.warn(`conversations: legacy import failed: ${(err as Error).message}`);
    }

    // 迁移跑完后，库里剩下的表都是「没人读写的死表」（例如 v33 漏掉的
    // memo_attachments）。把它们退休掉，整个库文件就可以删了。
    // 1.1.0 起新装根本不会建库；老装升级后也不再留库。
    if (handle) {
      const cleanup = retireLegacyTables(handle.db, rootDir);
      if (cleanup.dropped.length > 0) {
        logger.info(
          `database: retired ${cleanup.dropped.length} leftover table(s): ${cleanup.dropped.join(', ')}` +
            (cleanup.exported.length > 0
              ? ` (content backed up to ${cleanup.backupPath})`
              : ''),
        );
      }
      handle.close();
      legacyDb = undefined;
      rmSync(dbPath, { force: true });
      rmSync(`${dbPath}-wal`, { force: true });
      rmSync(`${dbPath}-shm`, { force: true });
      logger.info('database: legacy SQLite file removed (all data lives in files now)');
    }
    const stopAutomations = registerAutomations(rootDir, conversations);
    registerSkillHandlers();
    app.on('before-quit', stopAutomations);

    // Post-migration catalog backfill: every distinct name in the `tags`
    // association table must be in the catalog, otherwise the user can't
    // manage (rename / merge / retire) a tag they already used. Idempotent.
    try {
      const addedFromTasks = tags.ensureFromTagsTable();
      if (addedFromTasks.length > 0) {
        logger.info(`tag-catalog: backfilled ${addedFromTasks.length} name(s) from task tags`);
      }
    } catch (err) {
      // Backfill failure must NOT block boot — the catalog starts empty
      // and subsequent writes via the hook will populate it. Log and
      // move on.
      logger.warn(`tag-catalog: post-migration backfill failed: ${(err as Error).message}`);
    }
    mark('tag-catalog-seeded');

    startupState.setCorePhase('file-stores');
    // 正文只存在文件里 —— 搜索在查询时回文件读片段（见 files/task-search.ts），
    // 不再有数据库侧的正文镜像。
    const md = new MarkdownStore(todosDir, resolveTaskDir);
    // 任务目录的文件扫描索引：整个进程**只建一个**。DocumentStore 用它派生
    // 文档列表 + 分配不撞名的文件名，DrawingStore 写完文件后靠它清缓存 ——
    // 多个实例会让「分配名字」和「扫描目录」看到两份不同的状态，
    // 于是刚分配出来的名字可能被自己撞掉。
    const taskFiles = new TaskFileIndex();
    const drawings = new DrawingStore(drawingsDir, resolveTaskDir, taskFiles);
    const docs = new DocumentStore(taskFiles, resolveTaskDir);
    const links = new LinkStore(taskMeta);
    const inbox = new InboxStore(taskMeta, attachmentsDir, todosDir, resolveTaskDir);
    mark('file-stores-constructed');

    // Schema v24 exported legacy DB-only documents. Runtime reads local files directly.

    // UX-01 — the IPC handler receives an object so it can dereference
    // `retryAi` on every call. We pre-bind the object with placeholder
    // closures, then mutate the fields after `bootAiAndDispatch` is defined.
    // This is necessary because the IPC handler is registered before the
    // AI boot body is constructed (the handler must exist by the time the
    // renderer mounts), and we want it to see the real closures without
    // having to re-register.
    //
    // STARTUP-AI-ASYNC-002 — `onRendererReady` is the second hook on the
    // same object: the FIRST `app.renderer.ready` IPC arrival kicks off
    // `bootAiAndDispatch('boot')`. Subsequent arrivals (renderer reload,
    // second window, StrictMode double-effect) return immediately
    // because the underlying `runtimePromise` is the same single-flight
    // bootstrap that UX-01 retry also shares.
    const retryHooks: {
      retryAi: () => boolean;
      onRendererReady: () => boolean;
    } = {
      retryAi: () => false,
      onRendererReady: () => false,
    };
    let bootAiAndDispatch: (reason: 'boot' | 'retry') => void = () => {
      /* replaced below once AI boot body is defined */
    };

    // Phase: business IPC. Must register before the renderer is told core
    // is ready (otherwise the first todo.list would hit no_handler and the
    // splash would stay up).
    startupState.setCorePhase('ipc');
    installRouter();
    registerStartupHandler(retryHooks);
    registerTodoHandlers(repo, md, todosDir, resolveTaskDir, taskDirectories, taskMeta);
    registerContentHandlers(md, drawings, repo);
    // AI 绘图（B 版）：画布握手 + apply 派发。与 content.* 分开放是因为它
    // 持有跨调用的 in-flight 状态（谁在等画布就绪、谁在等回执），和内容
    // 存储的职责是两回事。
    registerDrawingCanvasHandlers();
    const appLinks = new LinkAppStore(settings);
    registerDocumentHandlers(docs, links, resolveTaskDir, todosDir, appLinks);
    registerAppLinkHandlers(appLinks, links);
    registerLinkHandlers();
    // docs 注入给 inbox.rename —— 改附件名时要把同一个 todo 的 progress /
    // note_md 文档里的 inline image alt 同步替换成新名字，调用走 DocumentStore
    // 才能保留版本号 + git commit + content broadcast。
    registerInboxHandlers(inbox, docs, resolveTaskDir, todosDir);
    registerTagHandlers(tags);

    // attachment://<id> → serve the attachment file bytes recorded in todo.json. Registered
    // after the inbox store exists so the handler closure can capture it.
    protocol.handle('attachment', async (req) => {
      try {
        const u = new URL(req.url);
        const id = decodeURIComponent(u.host);
        if (id === 'composer') {
          const preview = composerInbox.readComposerPreview(rootDir, decodeURIComponent(u.pathname.slice(1)));
          if (!preview) return new Response('not found', { status: 404 });
          return new Response(preview.bytes, {
            headers: { 'Content-Type': preview.mime, 'Cache-Control': 'no-cache' },
          });
        }
        const att = inbox.get(id);
        if (!att) return new Response('not found', { status: 404 });
        const buf = readFileSync(att.filePath);
        return new Response(new Uint8Array(buf), {
          status: 200,
          headers: { 'Content-Type': att.mime, 'Cache-Control': 'no-cache' },
        });
      } catch (err) {
        logger.error(`attachment protocol: ${(err as Error).message}`);
        return new Response('not found', { status: 404 });
      }
    });
    registerSettingsHandlers(settings, handle, rootDir);
    const pet = new PetService({ getEndpoint: () => resolveEndpoint(settings.get()), repo, md, drawings,
      conversations, attachmentsDir, taskMeta, settings, drawingCanvasHost: getDrawingCanvasHost() }, rootDir);
    // 诊断包与健康检查都读任务数据 —— v37 起任务住在文件里，
    // 由仓储提供视角，不再查库。
    const taskCounts = () => {
      const todos = repo.list();
      const byStatus: Record<string, number> = {};
      for (const todo of todos) {
        if (todo.kind === 'group') continue;
        byStatus[todo.status] = (byStatus[todo.status] ?? 0) + 1;
      }
      return { total: todos.length, byStatus };
    };
    registerDiagnosticsHandlers(settings, legacyDb, taskCounts());
    registerHealthHandlers(() =>
      repo.list().map((todo) => ({
        id: todo.id,
        title: todo.title,
        status: todo.status,
        priority: todo.priority,
        kind: todo.kind ?? 'task',
        dueAt: todo.dueAt,
        updatedAt: todo.updatedAt,
        createdAt: todo.createdAt,
        doneAt: todo.doneAt,
        progress: todo.progress,
        parentId: todo.parentId,
        plannedFor: todo.plannedFor,
        archivedAt: todo.archivedAt,
        deletedAt: todo.deletedAt,
        bodyLength: 0,
      })),
    );

    registerUpdaterHandlers();
    // REL-01 MVP-1: backup creation only (restore + delete are scoped
    // for the next iteration). The handler is read-only w.r.t. the
    // live data dir — it never mutates the source. Hot path cost is
    // bounded by the size of `todos.db` + the durable file
    // projections; the SQLite copy uses better-sqlite3's online
    // backup API which handles WAL correctly.
    registerBackupHandlers({
      rootDir,
      db: legacyDb,
      aiWorkspaceDir,
      configPath: settings.getConfigPath(),
      tagCount: settings.getTagCatalog().length,
      todoCount: repo.list().length,
    });
    registerAppHandlers(rootDir, () => main);
    registerCaptureHandlers(repo, md);
    registerCapturePreviewHandler();

    // AI-context: focus pointer (renderer→main "what's open") + open task dir.
    // Tasks are stored as flat .md files under <rootDir>/todos/; there is no
    // per-task directory. The openTaskDir handler resolves to the file and
    // uses shell.showItemInFolder so the OS file manager opens todos/ with
    // the task's .md file highlighted — see ipc/app-handlers.ts.
    const { registerAppFocusHandlers } = await import('./ipc/app-handlers');
    registerAppFocusHandlers({
      resolveTaskDir: (todoId) => resolveTaskDir(todoId as ULID),
      todosDir,
    });
    mark('ipc-registered');

    // Phase: core ready. From this point the renderer's splash can mount
    // the main App and start querying todos. The splash itself polls
    // app.startup.get() + app:startup events and only removes itself when
    // core.status === 'ready'. AI status is intentionally independent and
    // does not block the splash from coming down.
    startupState.markCoreReady();
    if (pendingFloatingToggle) { pendingFloatingToggle = false; compact.toggle(); }
    if (compact.isEnabled()) compact.show();

    bootAiAndDispatch = (reason: 'boot' | 'retry'): void => {
      if (reason === 'retry') {
        if (!startupState.tryStartAiRetry()) {
          // Either another retry is already in flight, or the AI component
          // is not currently in 'failed'. Either way: nothing to do. The
          // boot AI block is intentionally silent on this path — the
          // caller (IPC handler) returns `accepted:false` so the renderer
          // can surface a consistent UX.
          logger.info('startup[ai]: retry rejected (not in failed state)');
          return;
        }
      } else {
        startupState.setAiPhase('ai-loading');
      }
      void (async () => {
        const aiStart = Date.now();
        try {
          // UX-01 retry: dispose any cached runtime (live or rejected)
          // BEFORE re-booting. The first-time boot has nothing to dispose.
          const { resetAIRuntimeForRetry, warmupAIRuntime } =
            await import('./ai/runtime');
          await resetAIRuntimeForRetry();
          const { createAIService } = await import('./ai/service');
          const aiService = createAIService();
          const { registerAiHandlers, bindAiDeps } = await import('./ipc/ai-handlers');
          registerAiHandlers(aiService);
          bindAiDeps({ aiService, settings, repo, conversations, md, drawings, attachmentsDir, taskMeta, rootDir, getMainWindow: () => main });
          logger.info(`startup[ai]: Pi SDK handlers registered (${reason}) @ ${Date.now() - aiStart}ms`);

          await warmupAIRuntime({
            getEndpoint: () => resolveEndpoint(settings.get()),
            repo,
            md,
            drawings,
            conversations,
            attachmentsDir,
            taskMeta,
            settings,
            drawingCanvasHost: getDrawingCanvasHost(),
          });
          logger.info(`startup[ai]: Pi SDK runtime warmed (${reason}) @ ${Date.now() - aiStart}ms`);

          startupState.markAiReady();
        } catch (err) {
          logger.error(`startup[ai]: Pi SDK init failed (${reason}) after ${Date.now() - aiStart}ms: ${(err as Error).message}`);
          startupState.markAiFailed((err as Error).message);
        } finally {
          // Clear the single-flight guard regardless of outcome. The guard
          // is also a no-op once the component reaches a terminal state
          // (ready/failed), but clearing it keeps the invariant local.
          if (reason === 'retry') startupState.finishAiRetry();
        }
      })();
    };

    retryHooks.retryAi = (): boolean => {
      const beforeStatus = startupState.snapshot().ai.status;
      bootAiAndDispatch('retry');
      const afterStatus = startupState.snapshot().ai.status;
      return beforeStatus === 'failed' && afterStatus === 'loading';
    };

    let rendererReadyFired = false;
    retryHooks.onRendererReady = (): boolean => {
      const aiSnap = startupState.snapshot().ai;
      // If the AI component has already reached a terminal state
      // (ready / failed) — for example a second window opened after
      // the first window finished booting — there's nothing to do.
      // Returning false here signals "already settled" to the hook
      // consumer (startup-handler.ts) so it can log the no-op.
      if (aiSnap.status === 'ready' || aiSnap.status === 'failed') {
        return false;
      }
      if (rendererReadyFired) {
        return false;
      }
      rendererReadyFired = true;
      bootAiAndDispatch('boot');


      return true;
    };

    // v1 → v2 layout migration sweep. Deferred until after core-ready so a
    // slow sweep on a large data dir doesn't hold the splash up. We do NOT
    // mark the renderer core-ready until the migration gate is closed
    // (migrateV1Layout's marker file is the marker; the function itself
    // is idempotent). file stores above still see the existing on-disk
    // layout; subsequent file ops simply see whatever migrateV1Layout
    // produced. New task dirs created mid-sweep are not at risk because
    // TaskDirectoryStore resolves the association from todo.json, so a task
    // created mid-sweep is not at risk.
    try {
      const { migrateV1Layout } = await import('./files/migrate-v1-layout');
      void migrateV1Layout({
        dataDir: rootDir,
        todosDir,
        drawingsDir,
        attachmentsDir,
        taskMeta,
      }).then(() => {
        logger.info(`startup[maintenance]: migrateV1Layout done @ ${Date.now() - bootStart}ms`);
      }).catch((err) => {
        logger.warn(`startup[maintenance]: migrateV1Layout failed: ${(err as Error).message}`);
      });
    } catch (err) {
      logger.warn(`startup[maintenance]: migrateV1Layout import failed: ${(err as Error).message}`);
    }

    void (async () => {
      try {
        const sdkBridge = settings.get().sdkBridge;
        if (!sdkBridge.enabled || !sdkBridge.token) {
          logger.info('startup[maintenance]: SDK bridge disabled (settings.sdkBridge.enabled=false)');
          return;
        }
        const { createSdk } = await import('./sdk/sdk');
        const { JsonRpcBridge } = await import('./sdk/bridge');
        const sdk = createSdk({ repo, md, drawings });
        const bridge = new JsonRpcBridge(sdk, undefined, { token: sdkBridge.token });
        bridge.start();
        app.on('before-quit', () => bridge.stop());
      } catch (err) {
        logger.warn(`startup[maintenance]: SDK bridge skipped: ${(err as Error).message}`);
      }
    })();

    // Capture + tray
    const capture = new CaptureController();
    capture.setHotkey(settings.get().captureHotkey);
    capture.registerHotkey();

    const isDev = !app.isPackaged;
    const trayIconPath = isDev
      ? join(__dirname, '../../resources/tray.png')
      : join(process.resourcesPath, 'tray.png');
    const tray = new TrayController(trayIconPath);
    const clipboard = new ClipboardWatcher();
    clipboard.setHandlers(
      (text) => {
        const todo = repo.create({ title: text.slice(0, 200) });
        md.writeBody(todo.id, text);
      },
      (filePath) => {
        const todo = repo.create({ title: `剪贴板图片 ${new Date().toLocaleString()}` });
        md.writeBody(todo.id, `![clipboard](${filePath})`);
      },
    );
    tray.setHandlers(
      () => capture.toggle(),
      () => {
        clipboard.setPaused(!clipboard.isPaused());
        tray.setClipboardPaused(clipboard.isPaused());
      },
    );
    tray.install();
    tray.setCompactHandler(() => compact.toggle(), () => compact.isEnabled());
    const refreshFloatingMenus = (): void => {
      tray.refreshMenu();
      if (process.platform === 'win32') {
        try {
          app.setUserTasks([{
            program: process.execPath,
            arguments: `${app.isPackaged ? '' : `"${app.getAppPath()}" `}--toggle-floating`,
            title: compact.isEnabled() ? '隐藏悬浮窗' : '显示悬浮窗',
            description: '显示或隐藏待办悬浮窗，保留上次的位置和显示设置',
            iconPath: process.execPath, iconIndex: 0,
          }]);
        } catch (error) { logger.warn(`floating taskbar menu: ${String(error)}`); }
      }
    };
    compact.setVisibilityHandler(refreshFloatingMenus);
    refreshFloatingMenus();

    // Chinese application menu (menu bar auto-hidden — press Alt to reveal).
    installAppMenu({
      onCapture: () => capture.toggle(),
      getMainWindow: () => main,
    });

    // Auto-update

    // Auto-archive: sweep completed and cancelled tasks older than the configured threshold
    // (archiveAfterDays) into the archived bin so the active list stays
    // decluttered. Runs once at boot and every hour; reads the threshold
    // fresh each run so a settings change takes effect without a restart.
    // 0 = auto-archive disabled (the sweep is a no-op). Idempotent — only
    // newly-eligible tasks get touched.
    const runArchiveSweep = (): void => {
      const days = settings.get().archiveAfterDays;
      if (!days || days <= 0) return;
      const cutoff = Date.now() - days * 86_400_000;
      const n = repo.archiveStale(cutoff);
      if (n > 0) {
        logger.info(`startup[maintenance]: auto-archived ${n} completed or cancelled task(s) older than ${days} day(s)`);
        broadcastDataChanged('todos');
      }
    };
    runArchiveSweep();
    const archiveTimer = setInterval(runArchiveSweep, 3_600_000);
    app.on('before-quit', () => clearInterval(archiveTimer));

    // "今天安排些什么？" 定时提醒 —— 每小时 tick 一次，到 dailyPlanReminderTime
    // 且今天还没有任何 planned_for 时弹一条系统通知；点击通知聚焦主窗口并
    // 触发渲染端的 plan-guide modal（app:plan-guide 事件）。
    const planReminder = schedulePlanReminder({
      settings,
      repo,
      getMainWindow: () => main,
    });
    app.on('before-quit', () => planReminder.stop());

    // Close main = hide to tray (don't quit) — but in dev, quit instead so the
    // dev process dies and the single-instance lock releases; otherwise the
    // hidden instance blocks every subsequent `pnpm dev` from coming up.
    main.on('close', (e) => {
      if (!isQuitting && !isDev) {
        e.preventDefault();
        main.hide();
      }
    });

    app.on('window-all-closed', () => {
      // Keep app alive in tray; user quits via tray menu.
    });

    let shutdown: Promise<void> | undefined;
    let shutdownComplete = false;
    app.on('before-quit', event => {
      if (shutdownComplete) return;
      event.preventDefault();
      shutdown ??= (async () => {
        try {
          const { resetAIRuntimeForRetry } = await import('./ai/runtime');
          await pet.close();
          await resetAIRuntimeForRetry();
        } finally {
          // 退出前把还没提交的数据改动落进 Git —— 提交跑在共享队列里是异步的，
          // 这里等它落地，免得最后一点改动丢掉。放在 finally 里：前面的清理
          // 万一抛错，提交也得做。
          await taskAutoCommit.flush();
          capture.destroy();
          tray.destroy();
          handle?.close();
        }
      })().catch(error => logger.warn(`shutdown cleanup failed: ${(error as Error).message}`)).finally(() => {
        shutdownComplete = true;
        app.quit();
      });
    });
  });
}

function createMainWindow(): BrowserWindow {
  const isDev = !app.isPackaged;
  // Windows taskbar reliably shows the window icon only from a real .ico — a
  // bare .png falls back to the electron.exe default in `pnpm dev` (no .ico is
  // generated there because electron-builder only makes one at packaging).
  const iconName = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const iconPath = isDev
    ? join(__dirname, '../../resources/', iconName)
    : join(process.resourcesPath, iconName);
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    // 最小宽度必须小于响应式断点 BREAKPOINT_LIST（820），否则窗口拖
    // 不到那个宽度，任务列表的"自动折叠成 rail"永远触发不到。
    // 720 留出：sidebar(220) + list-rail(40) + ai-rail(40) + detail-min(360)
    // ≈ 660 + 余量，刚好能让两个面板都折叠成 rail、详情区保留最低可读
    // 宽度。继续往下会让详情区被压到不可用。
    minWidth: 720,
    minHeight: 600,
    show: false,
    // Initial window background. Must match the renderer's bg-canvas
    // (#FFFFFF) so the first paint doesn't flash a dark navy before the React
    // tree mounts. The app is light-only — the old #0F172A was a leftover
    // from the dropped dark theme and showed up as a dark flash.
    backgroundColor: '#FFFFFF',
    title: 'AI待办',
    // Frameless with themed native caption buttons (Window Controls Overlay):
    // removes the Windows title bar so the top bar blends with the app chrome.
    // Overlay colours MUST match the renderer's topbar --chrome-bg
    // (#D5D8DE) and the icon --fg-primary (#1A1D21); otherwise the strip
    // rendered by Chromium above the webContents shows as a brighter or
    // darker band that visually breaks the "fused chrome" seam.
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#D5D8DE',
      symbolColor: '#1A1D21',
      height: 44,
    },
    autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // In dev, electron-vite exports the renderer dev server URL via
  // ELECTRON_RENDERER_URL. In prod we fall back to loading the built HTML
  // through the custom `app://` scheme registered above.
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadURL('app://todo-list/index.html');
  }

  win.webContents.setWindowOpenHandler(() => {
    return { action: 'deny' };
  });
  return win;
}

function registerInboxHandlers(
  inbox: InboxStore,
  docs: DocumentStore,
  resolveTaskDir: (id: string) => string,
  todosDir: string,
): void {
  register('inbox.attach', async (_e, req) => {
    try {
      const att = inbox.attach(req.id, req.filePath, req.mime);
      // 附件落在 {taskDir}/attachments/ 下，本来就在 todos/ 里面 —— 一样要
      // 提交，否则工作区里有文件、仓库里没有。
      void gitHistory.commitAll(todosDir, `新增附件 ${basename(att.filePath)}`).catch(() => undefined);
      // 附件列表订阅了 content 作用域的广播；不广播的话新附件要手动刷新才出现。
      broadcastDataChanged('content');
      return okResult(att);
    } catch (err) {
      return failResult('attach_failed', (err as Error).message);
    }
  });

  // Pasted image from the renderer arrives as a data: URL. Decode + persist.
  register('inbox.attachBlob', async (_e, req) => {
    try {
      const att = inbox.attachBlob(req.todoId, req.dataUrl, req.filename, req.mime);
      void gitHistory.commitAll(todosDir, `新增附件 ${basename(att.filePath)}`).catch(() => undefined);
      broadcastDataChanged('content');
      return okResult(att);
    } catch (err) {
      return failResult('attach_blob_failed', (err as Error).message);
    }
  });

  // Rename an attachment: best-effort disk rename + sweep progress/note_md
  // inline image alts. The sweep routes through DocumentStore.saveContent so
  // version bump + disk mirror + content broadcast all happen for free.
  register('inbox.rename', async (_e, req) => {
    try {
      // 扫正文需要 todoId，而回调只带文件名 —— 先把附件行取出来认下归属。
      const att = inbox.get(req.id);
      if (!att) return failResult('inbox_rename_failed', `attachment_not_found: ${req.id}`);
      const taskDir = resolveTaskDir(att.todoId);
      const result = inbox.rename(req.id, req.title, (fileName, content) => {
        const existing = docs.read(att.todoId, fileName);
        docs.saveContent(taskDir, att.todoId, fileName, content, existing.version);
        broadcastDataChanged('content');
      });
      // 附件文件本身也搬了名 —— 和被改写的正文一起提交。
      void gitHistory
        .commitAll(todosDir, `重命名附件 ${req.title}`)
        .catch(() => undefined);
      broadcastDataChanged('content');
      return okResult(result);
    } catch (err) {
      return failResult('inbox_rename_failed', (err as Error).message);
    }
  });

  register('inbox.list', (_e, req) => {
    try {
      return Promise.resolve(okResult(inbox.list(req.todoId)));
    } catch (err) {
      return Promise.resolve(failResult('inbox_list_failed', (err as Error).message));
    }
  });

  // Return file bytes as a data: URL so the renderer can embed them (e.g.
  // <img src>) without ever learning the main-process absolute path.
  register('inbox.read', (_e, req) => {
    try {
      return Promise.resolve(okResult(inbox.read(req.id)));
    } catch (err) {
      return failResult('inbox_read_failed', (err as Error).message);
    }
  });

  register('inbox.remove', async (_e, req) => {
    try {
      const attachment = inbox.get(req.id);
      inbox.remove(req.id);
      // Stage deletions too, matching attachment create/rename and document
      // removal. Capture the name before removing the SQLite row. A repeated
      // removal of an unknown id must not commit unrelated pending changes.
      if (attachment) {
        await gitHistory.commitAll(todosDir, `删除附件 ${basename(attachment.filePath)}`).catch(() => undefined);
      }
      broadcastDataChanged('content');
      return Promise.resolve(okResult(undefined as never));
    } catch (err) {
      return Promise.resolve(failResult('inbox_remove_failed', (err as Error).message));
    }
  });

  logger.info('inbox.* handlers registered');
}

/** Refresh subscribed views after a main-process data change. */
function broadcastDataChanged(scope: 'content' | 'todos'): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('app:data-changed', { scope });
  }
}

/** Best-effort mime-type from extension. Returns 'application/octet-stream'
 *  for unknown extensions so callers can branch on a known set. */
function mimeFromExt(ext: string): string {
  const map: Record<string, string> = {
    '.txt': 'text/plain',
    '.md': 'text/markdown',
    '.markdown': 'text/markdown',
    '.json': 'application/json',
    '.jsonl': 'application/jsonl',
    '.log': 'text/plain',
    '.csv': 'text/csv',
    '.tsv': 'text/tab-separated-values',
    '.xml': 'application/xml',
    '.yaml': 'application/yaml',
    '.yml': 'application/yaml',
    '.html': 'text/html',
    '.htm': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.cjs': 'text/javascript',
    '.ts': 'text/typescript',
    '.tsx': 'text/typescript',
    '.jsx': 'text/javascript',
    '.py': 'text/x-python',
    '.rb': 'text/x-ruby',
    '.rs': 'text/x-rust',
    '.go': 'text/x-go',
    '.java': 'text/x-java',
    '.kt': 'text/x-kotlin',
    '.swift': 'text/x-swift',
    '.c': 'text/x-c',
    '.h': 'text/x-c',
    '.cpp': 'text/x-c++',
    '.hpp': 'text/x-c++',
    '.sh': 'text/x-shellscript',
    '.bash': 'text/x-shellscript',
    '.zsh': 'text/x-shellscript',
    '.sql': 'text/x-sql',
    '.toml': 'application/toml',
    '.ini': 'text/plain',
    '.conf': 'text/plain',
    '.env': 'text/plain',
  };
  return map[ext] ?? 'application/octet-stream';
}

function registerSettingsHandlers(
  store: SettingsStore,
  handle: DbHandle | null,
  oldRootDir: string,
): void {
  register('settings.get', () => Promise.resolve(okResult(store.publicView())));
  register('settings.pickSandboxDirectories', async (event) => {
    try {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const path = await pickDirectory(owner, { title: '选择要授权的沙箱目录' });
      if (path === null) return okResult([]);
      const { inspectSandboxDirectory } = await import('./ai/sandbox-local-path');
      return okResult([await inspectSandboxDirectory(path)]);
    } catch (error) {
      return failResult('sandbox_directory_pick_failed', error instanceof Error ? error.message : String(error));
    }
  });
  register('settings.checkSandbox', async () => {
    try {
      const { checkConfiguredSandbox } = await import('./ai/configured-sandbox');
      return okResult(await checkConfiguredSandbox(store, oldRootDir));
    } catch (error) {
      return failResult('sandbox_check_failed', error instanceof Error ? error.message : String(error));
    }
  });
  register('settings.set', async (_e, req) => {
    // Settings writes hit the disk synchronously inside `store.patch` /
    // `mergeCustomProviders` (writeFileSync on userData/config.json). A full
    // disk, revoked write permission, or read-only volume throws — surface
    // it as an `IpcResult` failure so the renderer's `patch()` can show a
    // toast and keep the user's draft instead of silently dropping the
    // change. We MUST NOT echo the request payload back in the failure
    // message (it carries apiKey / customProviders.apiKey); the renderer
    // already has a typed SettingsPatchError to fall back on.
    try {
      store.patch({
        ...(req.aiEnterAction !== undefined ? { aiEnterAction: req.aiEnterAction } : {}),
        ...(req.shellExecutionMode !== undefined ? { shellExecutionMode: req.shellExecutionMode } : {}),
        ...(req.externalFileAccess !== undefined ? { externalFileAccess: req.externalFileAccess } : {}),
        ...(req.externalReadDirs !== undefined ? { externalReadDirs: req.externalReadDirs } : {}),
        ...(req.sandboxReadDirs !== undefined ? { sandboxReadDirs: req.sandboxReadDirs } : {}),
        ...(req.sandboxWriteDirs !== undefined ? { sandboxWriteDirs: req.sandboxWriteDirs } : {}),
        ...(req.sandboxNetworkMode !== undefined ? { sandboxNetworkMode: req.sandboxNetworkMode } : {}),
        ...(req.skillDirs !== undefined ? { skillDirs: req.skillDirs } : {}),
        ...(req.provider ? { provider: req.provider } : {}),
        ...(req.model ? { model: req.model } : {}),
        ...(req.modelLimits !== undefined ? { modelLimits: req.modelLimits } : {}),
        ...(req.streaming != null ? { streaming: req.streaming } : {}),
        ...(req.captureHotkey ? { captureHotkey: req.captureHotkey } : {}),
          ...(typeof req.apiKey === 'string' ? { apiKey: req.apiKey } : {}),
        ...(typeof req.dataDir === 'string' ? { dataDir: req.dataDir } : {}),
        ...(req.customProviderId !== undefined ? { customProviderId: req.customProviderId } : {}),
        ...(typeof req.userAgent === 'string' ? { userAgent: req.userAgent } : {}),
        ...(req.archiveAfterDays !== undefined ? { archiveAfterDays: req.archiveAfterDays } : {}),
        // NOTE: `tags` is intentionally NOT written here. The v17
        // catalog migration hoisted the tag directory into the DB;
        // UI rename / merge / cleanup all flow through tag.* channels.
        // The legacy userData/config.json entry is preserved on disk
        // for diagnostic purposes but no longer authoritative.
        ...(req.dailyPlanReminderTime !== undefined ? { dailyPlanReminderTime: req.dailyPlanReminderTime } : {}),
        ...(req.lastPlanGuideDate !== undefined ? { lastPlanGuideDate: req.lastPlanGuideDate } : {}),
        ...(req.snoozePlanGuideUntil !== undefined ? { snoozePlanGuideUntil: req.snoozePlanGuideUntil } : {}),
        ...(typeof req.autoUpdate === 'boolean' ? { autoUpdate: req.autoUpdate } : {}),
      });
      if (req.customProviders) {
        store.mergeCustomProviders(req.customProviders);
      }
      // If the autoUpdate flag was just changed, mirror it into the
      // running updater so the effect is immediate: disabling cancels
      // the pending 5 s scheduled check, re-enabling schedules a new
      // one. Lazy-imported to avoid pulling electron-updater onto the
      // settings write path when the patch is for unrelated fields.
      if (typeof req.autoUpdate === 'boolean') {
        try {
          const { applyAutoUpdatePreference } = await import('./updates/updater');
          applyAutoUpdatePreference(req.autoUpdate);
        } catch (err) {
          // Non-fatal: the value is persisted, so the next launch
          // will pick it up. Logged at warn so it's visible.
          const { logger: loggerMod } = await import('./logger');
          loggerMod.warn(`updater: applyAutoUpdatePreference failed: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      // Generic, payload-free reason. `err` is intentionally NOT included
      // verbatim — it can mention file paths the user didn't ask to share.
      const reason = err instanceof Error && err.message ? `保存设置失败：${err.message}` : '保存设置失败';
      return Promise.resolve(failResult('settings_set_failed', reason));
    }
    // Broadcast so non-modal consumers of settings (e.g. the TagInput
    // autocomplete in the task detail) refresh their registry live.
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send('app:settings-changed', {});
    }
    return Promise.resolve(okResult(store.publicView()));
  });
  // Native folder picker. On confirm: checkpoint + close the DB so the SQLite
  // file (and WAL) are consistent, recursively copy the old data dir into the
  // new location (DB + markdown + drawings + attachments), persist the new
  // dataDir, then relaunch from the migrated copy. The config.json lives in
  // userData (stable), so it survives untouched.
  //
  // If the chosen directory ALREADY contains data, we do NOT silently
  // overwrite it. We prompt: 替换 (overwrite with current data) / 不替换
  // (keep the target's existing data, just switch to it) / 取消 (abort,
  // leave everything untouched).
  register('settings.chooseDataDir', async () => {
    try {
      const { dialog, app: electronApp } = await import('electron');
      const win = BrowserWindow.getFocusedWindow();
      const chosen = await pickDirectory(win, {
        title: '选择数据目录',
        defaultPath: store.getDataDir(),
      }, true);
      if (chosen === null) return okResult({ path: null });

      // Refuse a no-op or nested-in-source move that would recurse forever.
      if (chosen === oldRootDir || oldRootDir.startsWith(chosen + '\\') || oldRootDir.startsWith(chosen + '/')) {
        return failResult('invalid_data_dir', '新数据目录不能是当前目录的父目录或其本身');
      }

      mkdirSync(chosen, { recursive: true });

      // Decide whether to copy current data into the target. If the target
      // already has data, we must NOT silently clobber it — ask the user.
      //   替换   → overwrite (force copy current data into the target)
      //   不替换 → keep the target's existing data, just switch dataDir
      //            (the app loads whatever already lives at `chosen`)
      //   取消   → abort, leave everything untouched
      let doCopy = true;       // copy current data into the target?
      let prompted = false;   // did we ask the overwrite question?
      const existing = readdirSync(chosen);
      if (existing.length > 0) {
        prompted = true;
        const choice = await dialog.showMessageBox(win as never, {
          type: 'warning',
          title: '目标目录已有数据',
          message: `所选目录「${chosen}」中已存在数据。`,
          detail:
            '替换：用当前数据覆盖目标目录中的现有数据。\n' +
            '不替换：保留目标目录中的现有数据，直接切换到该目录（不复制当前数据）。',
          buttons: ['替换', '不替换', '取消'],
          defaultId: 2, // cancel = safe default
          cancelId: 2,
          noLink: true, // predictable button order on Windows
        });
        if (choice.response === 2) {
          // Cancel — nothing touched, DB still open.
          return okResult({ path: null });
        }
        doCopy = choice.response === 0; // 0 = 替换 → copy; 1 = 不替换 → skip
      }

      if (doCopy) {
        // Flush WAL into the main db file and close the handle so the
        // on-disk snapshot is consistent before we copy it.
        try {
          handle?.db.pragma('wal_checkpoint(TRUNCATE)');
        } catch {
          // best-effort; copy still works on the live file
        }
        handle?.close();
        cpSync(oldRootDir, chosen, {
          recursive: true,
          force: true,
          errorOnExist: false,
          dereference: true,
        });
      } else {
        // Not copying — the app will load the existing data at `chosen`
        // after relaunch. Close the current handle cleanly so the
        // relaunch reopens at the new path without a stale lock.
        try { handle?.close(); } catch { /* best-effort */ }
      }

      store.patch({ dataDir: chosen });
      logger.info(`dataDir migrated ${oldRootDir} → ${chosen} (copy=${doCopy}, prompted=${prompted}); relaunching`);
      setImmediate(() => {
        electronApp.relaunch();
        electronApp.exit(0);
      });
      return okResult({ path: chosen });
    } catch (err) {
      return failResult('choose_data_dir_failed', (err as Error).message);
    }
  });

  // SEC-01 — JSON-RPC bridge toggle. Persists `enabled` and the
  // (possibly newly generated) token. The actual socket start/stop is
  // wired at boot in src/main/index.ts — toggling here takes effect on
  // next launch, which the settings UI surfaces via a hint.
  register('app.sdkBridge.setEnabled', (_e, req) => {
    try {
      const token = store.setSdkBridgeEnabled(Boolean(req?.enabled));
      // Broadcast settings-changed so any other consumers (none today,
      // but future panes) can react.
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('app:settings-changed', {});
      }
      return okResult({ enabled: Boolean(req?.enabled), token });
    } catch (err) {
      // Never echo the token (it's the user's auth material). The
      // settings UI surfaces a generic failure message.
      return failResult('sdk_bridge_set_enabled_failed', (err as Error).message);
    }
  });

  // SEC-01 — rotate the bridge token. Returns the new token exactly
  // once; the user is expected to copy it immediately. The bridge is
  // always disabled after rotation (see store.rotateSdkBridgeToken).
  register('app.sdkBridge.rotateToken', () => {
    try {
      const token = store.rotateSdkBridgeToken();
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('app:settings-changed', {});
      }
      return okResult({ token });
    } catch (err) {
      return failResult('sdk_bridge_rotate_failed', (err as Error).message);
    }
  });
}

function registerCaptureHandlers(repo: TodoRepo, md: MarkdownStore): void {
  register('capture.submit', (_e, req) => {
    try {
      const todo = repo.create({ title: req.title });
      md.writeBody(todo.id, req.markdown ?? '');
      return Promise.resolve(okResult({ id: todo.id }));
    } catch (err) {
      return Promise.resolve(failResult('capture_failed', (err as Error).message));
    }
  });
}

function registerAppHandlers(rootDir: string, getMainWindow: () => BrowserWindow | null): void {
  registerScreenshotHandlers(rootDir, getMainWindow);
  // Title-bar 菜单 button: pop the native application menu at the cursor.
  register('app.popupMenu', async () => {
    try {
      const menu = Menu.getApplicationMenu();
      const win = BrowserWindow.getFocusedWindow() ?? undefined;
      menu?.popup({ window: win });
      return okResult(undefined);
    } catch (err) {
      return failResult('popup_menu_failed', (err as Error).message);
    }
  });
  // Flat topbar category buttons: pop a single category's submenu.
  register('app.popupMenuCategory', async (_e, req) => {
    try {
      const win = BrowserWindow.getFocusedWindow() ?? undefined;
      popupCategory(req.category as never, win);
      return okResult(undefined);
    } catch (err) {
      return failResult('popup_menu_failed', (err as Error).message);
    }
  });

  register('app.pickFile', async (_e, _req) => {
    try {
      const win = BrowserWindow.getFocusedWindow() ?? undefined;
      const res = await dialog.showOpenDialog(win as never, {
        title: '选择要附加的文件',
        properties: ['openFile'],
      });
      if (res.canceled || res.filePaths.length === 0) {
        return okResult({ canceled: true });
      }
      const filePath = res.filePaths[0]!;
      const name = basename(filePath);
      const ext = extname(filePath).toLowerCase();
      const mime = mimeFromExt(ext);
      const stat = statSync(filePath);
      const result = await composerInbox.copyPathToInbox(rootDir, filePath, name, mime, null);
      return okResult({
        canceled: false,
        path: result.path,
        name: result.name,
        mime: result.mime,
        size: result.size ?? stat.size,
      });
    } catch (err) {
      return failResult('pick_file_failed', (err as Error).message);
    }
  });
  // AI composer: drop a renderer-side Blob (e.g. pasted image) into the
  // composer inbox. Renderer does the FileReader.readAsDataURL round-
  // trip; main decodes base64 → bytes and writes to disk. conversationId
  // is the active AIPane conversation (from `todo-list:ai-conv-active`),
  // or null for draft state (the AIPane will relink on submit).
  register('ai.attachment.importBlob', async (_e, req) => {
    try {
      const m = /^data:([^;,]+)?(?:;base64)?,(.*)$/s.exec(req.dataUrl);
      if (!m) {
        return failResult('bad_data_url', 'dataUrl 格式不正确');
      }
      const mime = m[1] || req.mime || 'application/octet-stream';
      const b64 = m[2] ?? '';
      const buf = Buffer.from(b64, 'base64');
      const result = await composerInbox.writeBlobToInbox(
        rootDir,
        req.name,
        mime,
        buf,
        req.conversationId,
      );
      return okResult({
        path: result.path,
        name: result.name,
        mime: result.mime,
        size: result.size,
      });
    } catch (err) {
      return failResult('import_blob_failed', (err as Error).message);
    }
  });
  // Move paths from the `draft` index key to a real conversationId key.
  // Idempotent: paths not under `draft` are simply re-added to the target
  // key. Called by AIPane on submit right before it issues the LLM call.
  register('ai.attachment.relinkDraft', async (_e, req) => {
    try {
      if (!req.conversationId || !Array.isArray(req.paths)) {
        return okResult(undefined);
      }
      await composerInbox.relinkDraft(rootDir, req.conversationId, req.paths);
      return okResult(undefined);
    } catch (err) {
      return failResult('relink_draft_failed', (err as Error).message);
    }
  });
  // Bottom-left user menu actions.
  register('app.action', async (_e, req) => {
    try {
      if (req.action === 'quit') {
        isQuitting = true;
        app.quit();
      } else if (req.action === 'about') {
        await showAbout();
      } else if (req.action === 'checkUpdate') {
        return failResult('offline_policy', '在线更新已禁用，请使用离线安装包升级。');
      }
      return okResult(undefined);
    } catch (err) {
      return failResult('app_action_failed', (err as Error).message);
    }
  });
  // OS username for the bottom-left user chip — no hardcoded preset. Uses
  // os.userInfo().username (on Windows, the login name). null if it can't be
  // resolved, in which case the chip renders a neutral avatar only.
  register('app.osUser', async () => {
    try {
      const username = userInfo().username ?? null;
      return okResult({ username });
    } catch (err) {
      return failResult('os_user_failed', (err as Error).message);
    }
  });
  // Dim / restore the frameless titleBarOverlay (native min/max/close
  // glyphs). The overlay is rendered by Chromium above the webContents, so
  // the renderer's dimmed-backdrop CSS can't reach it — without this,
  // opening a modal leaves the native glyphs at their default light-grey
  // colour, which clashes with the dimmed client area beneath.
  //
  // Colours chosen to land on the same gray-shifted-mid-luminance band the
  // modal backdrop ends up at on the project's dark topbar (translucent
  // black over #1E293B → ~ #3B4252 after blending, with a near-white glyph
  // for contrast against that mid-dark background). Tweak here if you
  // change the backdrop tint.
  const TITLEBAR_OVERLAY_LIGHT = { color: '#D5D8DE', symbolColor: '#1A1D21' };
  const TITLEBAR_OVERLAY_DIM = { color: '#B5BAC2', symbolColor: '#1A1D21' };
  register('app.setTitleBarOverlay', (_e, req) => {
    try {
      // macOS uses traffic-light buttons, not a titleBarOverlay — skip
      // silently rather than spamming dev logs with "not supported".
      if (process.platform === 'darwin') return Promise.resolve(okResult(undefined));
      const win = getMainWindow();
      if (!win || win.isDestroyed()) return Promise.resolve(okResult(undefined));
      win.setTitleBarOverlay(req.dim ? TITLEBAR_OVERLAY_DIM : TITLEBAR_OVERLAY_LIGHT);
      return Promise.resolve(okResult(undefined));
    } catch (err) {
      return Promise.resolve(failResult('set_title_bar_overlay_failed', (err as Error).message));
    }
  });
  logger.info('app.* handlers registered');
}

