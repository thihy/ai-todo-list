// Single source of truth for IPC handlers wiring, window factory, lifecycle.

import { app, BrowserWindow, protocol, net, webContents } from 'electron';
import {
  configureApplicationIdentity,
  createMainWindow as createPlatformMainWindow,
  focusFirstWindow,
  hasExplicitUserDataArgument,
  installApplicationProtocol,
  installSingleInstanceGuard,
  registerPrivilegedApplicationSchemes,
} from '@ai-todo/platform';
import {
  createAvailabilityGatePlugin,
  type PluginManifestRuntime,
} from '@ai-todo/kernel';
import { startDesktopCorePlugins, startDesktopOptionalPlugins } from '@ai-todo/desktop';
import type { DocumentEditorRuntime } from '@ai-todo/desktop';
import { documentFileTypesFromCapabilities } from '@ai-todo/documents';
import { PluginPackageManager } from '@ai-todo/plugin-management';
import {
  APP_SERVICE_KEYS,
  DRAWING_EXTENSION_SERVICE_ID,
  type AICapabilityPack,
  type DrawingExtensionService,
} from '@ai-todo/contracts';
import { TaskWorkService } from './files/task-work-service';
import { officeMediaSchemes } from '../shared/network-policy';
import { basename, extname, join } from 'node:path';
import { createRequire } from 'node:module';
import { CompactWindowController } from './compact-window';
import { createPetRuntimePlugin } from './pet/plugin';
import { createAutomationRuntimePlugin } from './automation/service';
import { registerSkillHandlers } from './skills/service';
import { mkdirSync, readFileSync, existsSync, renameSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { installRouter, okResult, failResult, register } from './ipc/router';
import {
  collectIpcHandlerContributions,
  registerHandlers,
} from './ipc/router';
import { createCoreHandlerBatch } from './ipc/core-handlers';
import { broadcastDataChanged } from './ipc/broadcast';
import { getFocus } from './app-context';
import { registerTodoHandlers } from './ipc/todo-handlers';
import { registerContentHandlers } from './ipc/content-handlers';
import { registerDocumentHandlers } from './ipc/document-handlers';
import {
  createDocumentWindowManager,
  type DocumentWindowManager,
} from './document-windows';
import { officeFileTypes } from './files/office-templates';
import { registerPluginPackageHandlers } from './ipc/plugin-package-handlers';
import { registerDiagnosticsHandlers } from './ipc/diagnostics-handler';
import { registerHealthHandlers } from './ipc/health-handler';
import { registerUpdaterHandlers } from './ipc/updater-handler';
import { registerBackupHandlers } from './ipc/backup-handler';
import { registerLinkHandlers } from './ipc/link-handlers';
import { registerAppLinkHandlers } from './ipc/app-link-handlers';
import { LinkAppStore } from './settings/link-app-store';
import { registerStartupHandler } from './ipc/startup-handler';
import { registerSettingsHandlers } from './ipc/settings-handlers';
import { registerAppShellHandlers } from './ipc/app-shell-handlers';
import { registerInboxHandlers } from './ipc/inbox-handlers';
import { registerInteractionHandlers } from './ipc/interaction-handlers';
import { resolveEndpoint } from './ai/endpoints';
import {
  createAIRuntimeHost,
  type AIRuntimeHost,
} from './ai/runtime-host';
import type { AIRuntimeDeps } from './ai/runtime';
import { registerTagHandlers } from './ipc/tag-handler';
import { startupState } from './startup-state';
import { logger } from './logger';
import { startTaskAutoCommit } from './files/task-auto-commit';
import { startArchiveSweep } from './files/auto-archive';
import {
  createDesktopShellPlugin,
  createIpcContributionPlugin,
  createMaintenancePlugin,
  createSdkBridgePlugin,
} from './background/plugins';
import { newId } from './ids';
import { FileProgressLog, TaskMetaStore } from './files/task-meta';
import { TodoRepo } from './files/todo-repo';
import { TagService } from './tags/tag-service';
import { ConversationStore } from './files/conversation-store';
import { MarkdownStore } from './files/markdown';
import { DocumentStore, LinkStore } from './files/documents';
import { TaskFileIndex } from './files/task-files';
import { InboxStore } from './files/inbox';
import * as composerInbox from './ai/composer-inbox';
import { startCoreServices, type CoreServicesRuntime } from './cordis/core-services';
import { createPluginPackageResourcePlugin } from './cordis/plugin-package-service';
import { createOfficeRuntimePlugin } from '@ai-todo/plugin-editor-office/main';
import { TrayController } from './tray/tray';
import { ClipboardWatcher } from './clipboard/watcher';
import { installAppMenu } from './menu';
import { schedulePlanReminder } from './notification/plan-reminder';
import { startWorkReminderMonitor } from './notification/work-reminder';
import { APP_PRODUCT_NAME, APP_USER_MODEL_ID } from '../shared/constants';
import type { ULID } from '../shared/todo-types';
import { drawingWorkspaceHash } from '@ai-todo/contracts';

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

function resolveRipgrepPath(): string | undefined {
  if (process.platform !== 'win32' || process.arch !== 'x64') return undefined;
  try {
    const require = createRequire(import.meta.url);
    const packagePath = require.resolve('@vscode/ripgrep-win32-x64/package.json');
    const rgPath = join(packagePath, '..', 'bin', 'rg.exe');
    return existsSync(rgPath) ? rgPath : undefined;
  } catch {
    return undefined;
  }
}
if (allowMulti) {
  logger.warn('ELECTRON_ALLOW_MULTI_INSTANCE=1 — 单实例锁已禁用,可启动多个窗口');
}
const singleInstance = installSingleInstanceGuard(app, {
  allowMultiInstance: allowMulti,
  onSecondInstance: (argv) => {
    if (argv.includes('--toggle-floating')) {
      if (toggleFloatingWindow) toggleFloatingWindow();
      else pendingFloatingToggle = !pendingFloatingToggle;
      return;
    }
    // A second launch tried to start while this one is alive (likely hidden to
    // tray, or just an idle window). Surface the existing window — restore()+
    // focus() alone leave a hidden window hidden, which looks like "the app
    // won't come up" to the user.
    focusFirstWindow(BrowserWindow.getAllWindows());
  },
});

if (singleInstance.acquired) {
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
  // 用户自己指定了 userData（`--user-data-dir`）就尊重它 —— e2e / CI 靠这个
  // 开关给每个实例隔离一份数据，重定向会把它们全写进同一个
  // %APPDATA%\AI待办-dev，测试之间互相污染。
  const identity = configureApplicationIdentity(app, {
    productName: APP_PRODUCT_NAME,
    appUserModelId: APP_USER_MODEL_ID,
    developmentUserDataName: `${APP_PRODUCT_NAME}-dev`,
    customUserData: hasExplicitUserDataArgument(app.commandLine, process.argv),
  });
  logger.info(`userData mode: ${identity.mode}`);

  bootstrap(identity.userDataPath);
}
app.once('before-quit', () => singleInstance.dispose());

// Quit flag lives on the module rather than the App instance — module augmentation
// of electron's App interface collides with the way electron's d.ts declares it.
let isQuitting = false;
app.on('before-quit', () => {
  isQuitting = true;
});
let coreServices: CoreServicesRuntime | undefined;
let coreBackgroundPlugins: PluginManifestRuntime | undefined;
let optionalPlugins: PluginManifestRuntime | undefined;
let optionalPluginsStart: Promise<PluginManifestRuntime | undefined> | undefined;

// Register `app://` as a privileged scheme so the renderer can use it
// without triggering an "open with…" dialog on Windows. Must be done before
// app.ready so the scheme is recognised by all subsequent load calls.
// Attachment URLs are also privileged so documents can embed attachment bytes
// without exposing main-process absolute paths.
registerPrivilegedApplicationSchemes(protocol, officeMediaSchemes.map(scheme => ({
  scheme,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
  },
})));

function bootstrap(userDataDir: string): void {
  const coreServicesStart = startCoreServices({
    userDataDir,
    isPackaged: app.isPackaged,
  });
  let disposeCoreHandlers: (() => Promise<void>) | undefined;
  let runtimeHost: AIRuntimeHost | undefined;
  // whenReady fires after Chromium has finished its own setup; measure from
  // there so the logs reflect "time the user is waiting for content", not
  // cold-process / disk-paging noise.
  void app
    .whenReady()
    .then(async () => {
      const bootStart = Date.now();
      const mark = (label: string): number => {
        const t = Date.now() - bootStart;
        logger.info(`startup[core]: ${label} @ ${t}ms`);
        return t;
      };

      const coreRuntime = await coreServicesStart;
      coreServices = coreRuntime;
      startupState.setCorePhase('settings');
      const settings = coreRuntime.settingsStore;
      coreRuntime.logging.setThreshold(settings.get().logLevel);
      logger.info(`boot: logLevel=${settings.get().logLevel}`);
      const coreHandlers = createCoreHandlerBatch();

      // Register `app://` to serve files from out/renderer. We use net.fetch
      // so the same code path works for both disk files (prod) and dev server.
      // Cheap (just installs a handler); not timing-meaningful.
      const rendererRoot = join(__dirname, '../renderer');
      const inventoryPath = join(rendererRoot, 'plugin-package-inventory.json');
      const pluginPackagesDir = join(app.getPath('userData'), 'plugin-packages');
      const legacyPluginPackagesDir = join(
        app.getPath('userData'),
        'document-plugins',
      );
      if (
        !existsSync(pluginPackagesDir) &&
        existsSync(legacyPluginPackagesDir)
      ) {
        try {
          renameSync(legacyPluginPackagesDir, pluginPackagesDir);
        } catch (error) {
          logger.warn(
            `plugin package directory migration failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
      const pluginPackages = new PluginPackageManager(
        pluginPackagesDir,
        JSON.parse(readFileSync(inventoryPath, 'utf8')),
      );
      const stagedPlugins = app.isPackaged
        ? join(process.resourcesPath, 'plugin-packages')
        : join(rendererRoot, '../plugin-packages');
      const defaultPluginSource = existsSync(stagedPlugins) ? stagedPlugins : undefined;
      await pluginPackages.initialize(defaultPluginSource, stagedPlugins);
      coreHandlers.capture(() =>
        registerPluginPackageHandlers(pluginPackages, defaultPluginSource)
      );
      const rendererAssets = {
        rendererRoot,
        resolveAsset: (relativePath: string) =>
          pluginPackages.asset(relativePath),
        fetchFile: (path: string) => net.fetch(pathToFileURL(path).href),
      };
      type OfficeOpener = {
        prepare(path: string): Promise<{ src: string; partition: string }>;
        closeAll(): Promise<boolean>;
        createAICapabilityPack(): AICapabilityPack | undefined;
        dispose(): void;
      };
      type OfficeBridge = {
        execute(
          command: string,
          input: Record<string, unknown>,
          focusedPath: () => string | undefined,
          signal: AbortSignal,
        ): Promise<unknown>;
        dispose(): void;
      };
      type OfficeHostModule = {
        createOfficeDocumentEmbedder: (
          window: BrowserWindow,
          mainOutputDir: string,
          configureSession: (editorSession: Electron.Session) => void,
          aiDependencies: {
            focusedPath: () => string | undefined;
            resolveResource: (relativePath: string) => string | undefined;
          },
          options: { bridge: OfficeBridge },
        ) => OfficeOpener;
        createOfficeToolBridge: () => OfficeBridge;
      };
      let officeModule: Promise<OfficeHostModule> | undefined;
      let officeBridge: OfficeBridge | undefined;
      const officeEmbedders = new Map<number, OfficeOpener>();
      const officeEmbedderPromises = new Map<number, Promise<OfficeOpener>>();
      let officeSessionConfigured = false;
      let officeAttachReady = false;
      let focusedOfficePath: () => string | undefined = () => undefined;
      const documentWindowManagerRef: { current: DocumentWindowManager | null } = {
        current: null,
      };
      const loadOfficeModule = () => {
        officeModule ??= import(pathToFileURL(join(__dirname, 'office-host.js')).href).then(module => {
          const packageResources =
            coreRuntime.application.ctx.get(APP_SERVICE_KEYS.pluginPackages);
          if (!packageResources) throw new Error('plugin.packages is unavailable');
          officeAttachReady = true;
          return module as OfficeHostModule;
        });
        return officeModule;
      };
      const ensureOfficeEmbedder = async (senderId: number): Promise<OfficeOpener> => {
        const owner = BrowserWindow.getAllWindows().find(
          window => !window.isDestroyed() && window.webContents.id === senderId,
        );
        if (!owner || (owner !== main && !documentWindowManagerRef.current?.isManagedSender(senderId))) {
          throw new Error('Office 编辑器只能在 AI 待办窗口打开');
        }
        const existing = officeEmbedders.get(senderId);
        if (existing) return existing;
        const pending = officeEmbedderPromises.get(senderId);
        if (pending) return pending;
        const creating = (async () => {
          const module = await loadOfficeModule();
          officeBridge ??= module.createOfficeToolBridge();
          const packageResources =
            coreRuntime.application.ctx.get(APP_SERVICE_KEYS.pluginPackages);
          if (!packageResources) throw new Error('plugin.packages is unavailable');
          const configureOfficeSession = (editorSession: Electron.Session) => {
            if (officeSessionConfigured) return;
            installApplicationProtocol(editorSession.protocol, rendererAssets);
            officeSessionConfigured = true;
          };
          const embedder = module.createOfficeDocumentEmbedder(
            owner,
            __dirname,
            configureOfficeSession,
            {
              focusedPath: () => focusedOfficePath(),
              resolveResource: (relativePath: string) =>
                packageResources.packageFile('office', relativePath) ?? undefined,
            },
            { bridge: officeBridge },
          );
          officeEmbedders.set(senderId, embedder);
          return embedder;
        })();
        officeEmbedderPromises.set(senderId, creating);
        try {
          return await creating;
        } finally {
          if (officeEmbedderPromises.get(senderId) === creating) {
            officeEmbedderPromises.delete(senderId);
          }
        }
      };
      const loadOfficeOpener = () => ensureOfficeEmbedder(main.webContents.id);
      const closeAllOffice = async (): Promise<boolean> => {
        for (const [senderId, embedder] of [...officeEmbedders]) {
          if (!await embedder.closeAll()) return false;
          officeEmbedders.delete(senderId);
        }
        return true;
      };
      const openOffice = async (path: string, senderId: number) => {
        return (await ensureOfficeEmbedder(senderId)).prepare(path);
      };
      const closeOffice = async (senderId: number): Promise<boolean> => {
        const embedder = officeEmbedders.get(senderId);
        if (!embedder) return true;
        return embedder.closeAll();
      };
      if (!process.env['ELECTRON_RENDERER_URL']) {
        installApplicationProtocol(protocol, rendererAssets);
      }

      // Phase: window-ready comes very early so the renderer's static splash
      // can paint before we finish core init. Window creation only — IPC +
      // stores finish before window.show() fires (ready-to-show waits for the
      // first paint, so we want the page to load the splash first).
      startupState.setCorePhase('window');
      const isDevWindow = !app.isPackaged;
      const iconName = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
      const main = createPlatformMainWindow({
        BrowserWindow,
        preloadPath: join(__dirname, '../preload/index.cjs'),
        iconPath: isDevWindow
          ? join(__dirname, '../../resources/', iconName)
          : join(process.resourcesPath, iconName),
        isDevelopment: isDevWindow,
        rendererUrl: process.env['ELECTRON_RENDERER_URL'],
      });
      main.webContents.on('will-attach-webview', event => {
        if (!officeAttachReady) event.preventDefault();
      });
      main.once('ready-to-show', () => {
        logger.info(`startup[core]: window shown @ ${Date.now() - bootStart}ms`);
        main.show();
      });
      mark('window-created');

      // Settings and path resolution are Cordis-owned services. The concrete
      // store remains behind the compatibility facade until the tasks package
      // owns the full settings schema.
      const compact = new CompactWindowController(main, settings);
      toggleFloatingWindow = () => compact.toggle();
      coreHandlers.capture(() => {
        register('app.compact', (_event, req) => {
          if (req.enabled) compact.show();
          else compact.restore(req.todoId);
          return okResult(undefined);
        });
        register('app.compactSize', (_event, req) => {
          if (Number.isFinite(req.count)) compact.fit(req.count);
          return okResult(undefined);
        });
        register('app.compactConfigure', (_event, req) => okResult(compact.configure(req)));
        register('app.compactMenu', () => {
          compact.popupMenu();
          return okResult(undefined);
        });
      });
      const settingsSnapshot = settings.get();
      const dataPaths = coreRuntime.paths.snapshot(
        settingsSnapshot.dataDir,
        settingsSnapshot.aiWorkspaceDir,
      );
      const rootDir = dataPaths.dataDir;
      mark('settings-loaded');

      startupState.setCorePhase('data-dir');
      mkdirSync(rootDir, { recursive: true });
      // 数据目录里有任务数据（todos/）、AI 工作区（ai-workspace/）和配置
      //（config/）。配置跟随用户选择的数据目录，不再住在 Roaming。
      const todosDir = dataPaths.todosDir;
      const aiWorkspaceDir = dataPaths.aiWorkspaceDir;

      mkdirSync(todosDir, { recursive: true });
      mkdirSync(aiWorkspaceDir, { recursive: true });

      // Ensure the repository exists before the watcher starts. If `.git` is
      // created later by document handlers, TaskAutoCommit's one-shot enabled
      // check would keep the watcher disabled until the next launch.
      const taskAutoCommit = await startTaskAutoCommit(todosDir);

      composerInbox.initComposerInbox(rootDir, aiWorkspaceDir);

      // 2.0 不提供任何 1.x 数据迁移。检测到旧库时只提示，绝不静默删除
      // 用户的文件 —— 想保留 1.x 的数据就回 1.x 导出。
      if (existsSync(join(rootDir, 'db.sqlite'))) {
        logger.warn(
          'data: 检测到 1.x 的数据库文件 db.sqlite —— 2.0 不再支持从 1.x 升级，' +
            '该文件不会被读取，也不会被删除。旧数据请回到 1.x 导出后再迁入。',
        );
      }

      mark('data-dirs-created');

      // 任务状态存储。v37 起它既是子数据的容器，也是任务↔目录
      // 关联的权威来源（关联存在文件里，不再是数据库列）。
      const taskMeta = new TaskMetaStore(todosDir);
      const progressLog = new FileProgressLog(taskMeta, newId);
      const documentEditors = coreRuntime.application.ctx.get(
        APP_SERVICE_KEYS.documentEditors,
      );
      const documentImporters = coreRuntime.application.ctx.get(
        APP_SERVICE_KEYS.documentImporters,
      );
      if (!documentEditors) {
        throw new Error('documents.editors is unavailable');
      }
      if (!documentImporters) {
        throw new Error('documents.importers is unavailable');
      }
      for (const id of pluginPackages.ids()) {
        for (const fileType of documentFileTypesFromCapabilities(
          pluginPackages.capabilities(id),
        )) {
          documentEditors.registerCatalog(fileType);
        }
      }
      for (const fileType of officeFileTypes) {
        documentEditors.registerCatalog(fileType);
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
      focusedOfficePath = () => {
        const focusedWindow = BrowserWindow.getFocusedWindow();
        const windowContext = focusedWindow
          ? documentWindowManagerRef.current?.contextForSender(focusedWindow.webContents.id)
          : null;
        const focus = windowContext
          ? {
              kind: 'document' as const,
              todoId: windowContext.todoId,
              documentFileName: windowContext.fileName,
              documentKind: windowContext.documentKind,
              documentTitle: windowContext.documentTitle,
            }
          : getFocus();
        if (
          focus?.kind !== 'document' ||
          !focus.documentFileName ||
          !['docx', 'xlsx', 'pptx'].includes(focus.documentKind)
        ) {
          return undefined;
        }
        return join(resolveTaskDir(focus.todoId), focus.documentFileName);
      };

      const repo = new TodoRepo((names) => tags.activateUsedNames(names), {
        store: taskMeta,
        progressLog,
        documentFileTypes: () => documentEditors.catalogFileTypes(),
        rgPath: resolveRipgrepPath(),
      });

      const work = new TaskWorkService(taskMeta, () => broadcastDataChanged('todos'));
      coreHandlers.capture(() => {
        register('todo.work.pinned', () =>
          okResult(work.pinned().flatMap((task) => repo.get(task.id) ?? [])),
        );
        register('todo.work.command', (_event, req) => {
          work.command(req.id, req.command);
          return okResult(undefined);
        });
      });

      coreHandlers.capture(() => {
        register('app.compactProgress', (_event, req) => {
          const todo = repo.get(req.todoId);
          if (!todo || todo.deletedAt !== null) {
            return failResult('todo_not_found', '任务不存在或已删除');
          }
          if (todo.kind === 'group') {
            return failResult('group_untracked', '分组不参与待办跟踪');
          }
          compact.showProgress(todo.id);
          return okResult(undefined);
        });
        register('app.compactTaskMenu', async (_event, req) => {
          const todo = repo.get(req.todoId);
          if (!todo || todo.deletedAt !== null) {
            return failResult('todo_not_found', '任务不存在或已删除');
          }
          if (todo.kind === 'group') {
            return failResult('group_untracked', '分组不参与待办跟踪');
          }
          compact.popupTaskMenu(todo.id, req.anchor);
          return okResult(undefined);
        });
      });
      // 会话标题里的任务名来自文件层（v37 起 todos 表退休）。
      // 1.1.0 起会话本身也住在文件里 —— <workspace>/conversations/<id>/conversation.json。
      const conversations = new ConversationStore(aiWorkspaceDir, (id) => {
        const todo = repo.get(id as ULID);
        return todo && todo.deletedAt === null ? todo.title : null;
      });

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
      // 文档列表 + 分配不撞名的文件名，编辑器缓存完成写入后靠它清缓存 ——
      // 多个实例会让「分配名字」和「扫描目录」看到两份不同的状态，
      // 于是刚分配出来的名字可能被自己撞掉。
      const taskFiles = new TaskFileIndex(
        5_000,
        Date.now,
        () => documentEditors.catalogFileTypes(),
      );
      const docs = new DocumentStore(
        taskFiles,
        resolveTaskDir,
        fileName => documentEditors.versionCodecForFileName(fileName),
      );
      documentWindowManagerRef.current = createDocumentWindowManager({
        BrowserWindow,
        preloadPath: join(__dirname, '../preload/index.cjs'),
        iconPath: isDevWindow
          ? join(__dirname, '../../resources/', iconName)
          : join(process.resourcesPath, iconName),
        isDevelopment: isDevWindow,
        rendererUrl: process.env['ELECTRON_RENDERER_URL'],
        resolveContext: request => {
          const task = repo.get(request.todoId);
          if (!task || task.deletedAt !== null) throw new Error('任务不存在或已删除');
          docs.assertFileName(request.fileName);
          const path = join(resolveTaskDir(request.todoId), request.fileName);
          if (!existsSync(path)) throw new Error('文档不存在');
          return {
            todoId: request.todoId,
            fileName: request.fileName,
            documentKind: request.documentKind,
            tabId: request.tabId,
            taskTitle: task.title,
            isGroup: task.kind === 'group',
            documentTitle: basename(request.fileName, extname(request.fileName)),
            conversation: conversations.forDocument(
              request.todoId,
              request.fileName,
              request.documentKind,
            ),
          };
        },
        closeEditor: closeOffice,
        publishState: state => {
          for (const window of BrowserWindow.getAllWindows()) {
            if (!window.isDestroyed()) {
              window.webContents.send('app:document-window-state', state);
            }
          }
        },
      });
      const links = new LinkStore(taskMeta);
      const inbox = new InboxStore(taskMeta, resolveTaskDir, logger);
      const runtimeDeps: AIRuntimeDeps = {
        getEndpoint: () => resolveEndpoint(settings.get()),
        repo,
        md,
        documents: docs,
        conversations,
        dataDir: rootDir,
        inbox,
        taskMeta,
        settings,
        aiTools: coreRuntime.application.ctx.get(APP_SERVICE_KEYS.aiTools)!,
        getAutomationScheduler: () =>
          coreRuntime.application.ctx.get(
            APP_SERVICE_KEYS.automationScheduler,
          ),
      };
      const aiRuntimeHost = createAIRuntimeHost(
        coreRuntime.application.ctx,
        () => runtimeDeps,
      );
      runtimeHost = aiRuntimeHost;
      mark('file-stores-constructed');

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
      // because the underlying AI fiber lifecycle serializes boot and retry.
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
      const appLinks = new LinkAppStore(settings);
      const { registerAppFocusHandlers } = await import('./ipc/app-handlers');
      coreHandlers.capture(() => {
        registerStartupHandler(retryHooks);
        registerInteractionHandlers();
        registerSkillHandlers(aiRuntimeHost);
        registerTodoHandlers(repo, md, todosDir, resolveTaskDir, taskDirectories, taskMeta);
        registerContentHandlers(md, repo);
        registerDocumentHandlers(
          docs,
          links,
          resolveTaskDir,
          todosDir,
          appLinks,
          async (input) => {
            const config = settings.get();
            const endpoint = resolveEndpoint(config);
            if (!endpoint?.model) throw Error('请先在设置中配置 AI 模型。');
            const { generateVersionDescription } = await import('./ai/version-description');
            return generateVersionDescription(endpoint, config.userAgent, input);
          },
          taskMeta,
          documentImporters,
          documentEditors,
          () => pluginPackages.available('office'),
          openOffice,
          closeOffice,
          () => settings.get().pptTemplatePath,
        );
        register('documentWindow.open', (_event, request) => {
          try {
            if (!documentWindowManagerRef.current) throw new Error('文档窗口尚未就绪');
            return okResult(documentWindowManagerRef.current.open(request));
          } catch (error) {
            return failResult('document_window_open_failed', (error as Error).message);
          }
        });
        register('documentWindow.status', (_event, request) =>
          okResult({
            open: documentWindowManagerRef.current?.isOpen(request.todoId, request.fileName) ?? false,
          }),
        );
        register('documentWindow.context', event => {
          const context = documentWindowManagerRef.current?.contextForSender(event.sender.id);
          return context
            ? okResult(context)
            : failResult('not_document_window', '当前窗口不是独立文档窗口');
        });
        register('documentWindow.close', event => {
          if (!documentWindowManagerRef.current) return okResult(true);
          return documentWindowManagerRef.current.closeForSender(event.sender.id)
            .then(okResult)
            .catch((error: unknown) =>
              failResult(
                'document_window_close_failed',
                error instanceof Error ? error.message : String(error),
              ),
            );
        });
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
              const preview = composerInbox.readComposerPreview(
                rootDir,
                decodeURIComponent(u.pathname.slice(1)),
              );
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
        registerSettingsHandlers(settings, rootDir);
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
        registerDiagnosticsHandlers(settings, taskCounts());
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

        // REL-01 MVP-1: backup creation only (restore + delete are scoped
        // for the next iteration). The handler is read-only w.r.t. the
        // live data dir — it never mutates the source. 2.0 起数据全是文件，
        // 备份就是把目录整份拷走，没有数据库在线备份那一套。
        registerBackupHandlers({
          rootDir,
          aiWorkspaceDir,
          configPath: settings.getConfigPath(),
          tagCount: settings.getTagCatalog().length,
          todoCount: repo.list().length,
        });
        registerAppShellHandlers({
          rootDir,
          getMainWindow: () => main,
          markQuitting: () => {
            isQuitting = true;
          },
        });
        // AI-context: focus pointer (renderer→main "what's open") + open task dir.
        // Tasks are stored as flat .md files under <rootDir>/todos/; there is no
        // per-task directory. The openTaskDir handler resolves to the file and
        // uses shell.showItemInFolder so the OS file manager opens todos/ with
        // the task's .md file highlighted — see ipc/app-handlers.ts.
        registerAppFocusHandlers({
          resolveTaskDir: (todoId) => resolveTaskDir(todoId as ULID),
          todosDir,
        });
      });
      disposeCoreHandlers = coreHandlers.commit();
      mark('ipc-registered');

      coreBackgroundPlugins = await startDesktopCorePlugins(
        coreRuntime.application.ctx,
        {
          backgroundUpdater: createIpcContributionPlugin(
            'background-updater',
            () => registerHandlers(
              collectIpcHandlerContributions(registerUpdaterHandlers),
            ),
          ),
          pluginPackages: createPluginPackageResourcePlugin(pluginPackages),
        },
      );
      if (coreBackgroundPlugins.startup.state === 'failed') {
        throw new Error('Background updater plugin failed to start.');
      }

      // Phase: core ready. From this point the renderer's splash can mount
      // the main App and start querying todos. The splash itself polls
      // app.startup.get() + app:startup events and only removes itself when
      // core.status === 'ready'. AI status is intentionally independent and
      // does not block the splash from coming down.
      startupState.markCoreReady();
      mark('core-ready');
      if (pendingFloatingToggle) {
        pendingFloatingToggle = false;
        compact.toggle();
      }
      if (compact.isEnabled()) compact.show();

      const isDevShell = !app.isPackaged;
      const trayIconPath = isDevShell
        ? join(__dirname, '../../resources/tray.png')
        : join(process.resourcesPath, 'tray.png');

      const editorAvailability = pluginPackages;
      const editorPlugins: DocumentEditorRuntime[] = [{
        id: 'editor-drawing',
        plugin: createAvailabilityGatePlugin(
          'editor-drawing-lazy-loader',
          {
            available: () => editorAvailability.available('drawing'),
            subscribe: listener => editorAvailability.subscribe(listener),
            createPlugin: async () => {
              const { createDrawingRuntimePlugin } = await import(
                '@ai-todo/plugin-editor-drawing/main'
              );
              return createDrawingRuntimePlugin({
                availability: editorAvailability,
                resolveResource: relativePath =>
                  editorAvailability.packageFile('drawing', relativePath),
                storage: {
                  resolveTaskDir,
                  files: taskFiles,
                },
                focus: getFocus,
                canvas: {
                  activeOwnerId: () =>
                    BrowserWindow.getFocusedWindow()?.webContents.id,
                  broadcast: (channel, payload) => {
                    for (const window of BrowserWindow.getAllWindows()) {
                      if (!window.isDestroyed()) {
                        window.webContents.send(channel, payload);
                      }
                    }
                  },
                  sendToOwner: (ownerId, channel, payload) => {
                    const target = webContents.fromId(ownerId);
                    if (!target || target.isDestroyed()) {
                      throw new Error('实时画布渲染进程不可用');
                    }
                    target.send(channel, payload);
                  },
                  navigate: (todoId, drawingId) => {
                    for (const window of BrowserWindow.getAllWindows()) {
                      if (!window.isDestroyed()) {
                        window.webContents.send('app:navigate', {
                          route: drawingWorkspaceHash(todoId, drawingId),
                        });
                      }
                    }
                  },
                  log: message =>
                    logger.info(`[drawing-canvas] ${message}`),
                },
                commitAll: message => {
                  void import('./git-history').then(gitHistory =>
                    gitHistory.commitAll(todosDir, message))
                    .catch(() => undefined);
                },
                onChange: kind => {
                  broadcastDataChanged(kind);
                },
                onError: error => logger.warn(
                  `editor-drawing plugin: ${error.message}`,
                ),
              });
            },
            onError: error => logger.warn(
              `editor-drawing loader: ${error.message}`,
            ),
          }),
        requiredServices: [
          APP_SERVICE_KEYS.ipc,
          APP_SERVICE_KEYS.aiTools,
          APP_SERVICE_KEYS.documentEditors,
          APP_SERVICE_KEYS.extensions,
        ],
      }, {
        id: 'editor-mindmap',
        plugin: createAvailabilityGatePlugin(
          'editor-mindmap-lazy-loader',
          {
            available: () => editorAvailability.available('mindmap'),
            subscribe: listener => editorAvailability.subscribe(listener),
            createPlugin: async () => {
              const { createMindMapRuntimePlugin } = await import(
                '@ai-todo/plugin-editor-mindmap/main'
              );
              return createMindMapRuntimePlugin({
                availability: editorAvailability,
                focus: getFocus,
                onError: error => logger.warn(
                  `editor-mindmap plugin: ${error.message}`,
                ),
              });
            },
            onError: error => logger.warn(
              `editor-mindmap loader: ${error.message}`,
            ),
          },
        ),
        requiredServices: [
          APP_SERVICE_KEYS.ipc,
          APP_SERVICE_KEYS.aiTools,
          APP_SERVICE_KEYS.aiCompletion,
          APP_SERVICE_KEYS.documentImporters,
          APP_SERVICE_KEYS.documentEditors,
        ],
      }, {
        id: 'editor-office',
        plugin: createOfficeRuntimePlugin({
          availability: pluginPackages,
          loadPack: async () => (await loadOfficeOpener()).createAICapabilityPack(),
          onError: error => logger.warn(
            `editor-office AI capabilities: ${error.message}`,
          ),
        }),
        requiredServices: [
          APP_SERVICE_KEYS.aiTools,
          APP_SERVICE_KEYS.pluginPackages,
        ],
      }];
      optionalPluginsStart = startDesktopOptionalPlugins(
        coreRuntime.application.ctx,
        {
          automation: createAutomationRuntimePlugin(conversations),
          petHost: createPetRuntimePlugin(runtimeDeps, rootDir),
          sdkBridge: createSdkBridgePlugin({
            readConfig: settingsService => {
              const config = settingsService.read<{
                sdkBridge: { enabled: boolean; token: string | null };
              }>();
              return config.sdkBridge;
            },
            createBridge: async (token, ctx) => {
              const [{ createSdk }, { JsonRpcBridge }] = await Promise.all([
                import('./sdk/sdk'),
                import('./sdk/bridge'),
              ]);
              const bridge = new JsonRpcBridge(
                createSdk({
                  repo,
                  md,
                  getDrawings: () => ctx
                    .get(APP_SERVICE_KEYS.extensions)
                    ?.get<DrawingExtensionService>(
                      DRAWING_EXTENSION_SERVICE_ID,
                    ),
                }),
                undefined,
                { token },
              );
              return {
                start: () => bridge.start(),
                stop: () => bridge.stop(),
              };
            },
            onDisabled: () => {
              logger.info(
                'startup[maintenance]: SDK bridge disabled (settings.sdkBridge.enabled=false)',
              );
            },
          }),
          documentEditors: editorPlugins,
          desktopShell: createDesktopShellPlugin({
            createTray: () => new TrayController(trayIconPath),
            createClipboard: () => new ClipboardWatcher(),
            configureClipboard: clipboard => {
              clipboard.setHandlers(
                text => {
                  const todo = repo.create({ title: text.slice(0, 200) });
                  md.writeBody(todo.id, text);
                },
                filePath => {
                  const todo = repo.create({
                    title: `剪贴板图片 ${new Date().toLocaleString()}`,
                  });
                  const record = inbox.attach(todo.id as ULID, filePath, 'image/png');
                  md.writeBody(todo.id, `![clipboard](attachment://${record.id})`);
                  rmSync(filePath, { force: true });
                },
              );
            },
            installMenu: handlers => installAppMenu(handlers),
            getMainWindow: () => main,
            registerCompactVisibility: handler => compact.setVisibilityHandler(handler),
            onTrayReady: tray => {
              tray.refreshMenu();
              if (process.platform === 'win32') {
                try {
                  app.setUserTasks([
                    {
                      program: process.execPath,
                      arguments: `${app.isPackaged ? '' : `"${app.getAppPath()}" `}--toggle-floating`,
                      title: compact.isEnabled() ? '隐藏悬浮窗' : '显示悬浮窗',
                      description: '显示或隐藏待办悬浮窗，保留上次的位置和显示设置',
                      iconPath: process.execPath,
                      iconIndex: 0,
                    },
                  ]);
                } catch (error) {
                  logger.warn(`floating taskbar menu: ${String(error)}`);
                }
              }
            },
            toggleCompact: () => compact.toggle(),
            isCompactEnabled: () => compact.isEnabled(),
          }),
          maintenance: createMaintenancePlugin({
            startArchiveSweep: () => ({
              stop: startArchiveSweep({
                thresholdMinutes: () => settings.get().archiveAfterMinutes,
                archive: cutoff => repo.archiveStale(cutoff),
                onArchived: (count, minutes) => {
                  logger.info(
                    `startup[maintenance]: auto-archived ${count} completed or cancelled task(s) older than ${minutes} minute(s)`,
                  );
                  broadcastDataChanged('todos');
                },
              }),
            }),
            startPlanReminder: () => {
              const reminder = schedulePlanReminder({
                settings,
                repo,
                getMainWindow: () => main,
              });
              return { stop: reminder.stop };
            },
            startWorkReminder: () =>
              startWorkReminderMonitor({ tick: () => work.tick() }),
          }),
        },
      )
        .then((plugins) => {
          optionalPlugins = plugins;
          if (plugins.startup.state === 'degraded') {
            const unavailable = plugins.startup.plugins
              .filter(plugin => plugin.state === 'failed' || plugin.state === 'blocked')
              .map(plugin => plugin.id)
              .join(', ');
            logger.warn(`optional plugins unavailable: ${unavailable}`);
          }
          mark('optional-plugins-ready');
          return plugins;
        })
        .catch((error) => {
          logger.warn(
            `optional plugins skipped: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return undefined;
        });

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
            const { createAIService } = await import('./ai/service');
            const aiService = createAIService();
            const { registerAiHandlers, bindAiDeps } = await import('./ipc/ai-handlers');
            bindAiDeps({
              aiService,
              settings,
              repo,
              conversations,
              md,
              inbox,
              taskMeta,
              runtimeHost: aiRuntimeHost,
              rootDir,
              getMainWindow: () => main,
            });
            registerAiHandlers(aiService);
            logger.info(
              `startup[ai]: Pi SDK handlers registered (${reason}) @ ${Date.now() - aiStart}ms`,
            );

            const ready = reason === 'retry'
              ? await aiRuntimeHost.restart()
              : await aiRuntimeHost.start();
            if (!ready) {
              throw new Error(aiRuntimeHost.error ?? 'AI runtime did not become ready');
            }
            logger.info(
              `startup[ai]: Pi SDK runtime ready (${reason}) @ ${Date.now() - aiStart}ms`,
            );

            startupState.markAiReady();
          } catch (err) {
            logger.error(
              `startup[ai]: Pi SDK lifecycle failed (${reason}) after ${Date.now() - aiStart}ms: ${(err as Error).message}`,
            );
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

      const isDev = !app.isPackaged;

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
      app.on('before-quit', (event) => {
        if (shutdownComplete) return;
        event.preventDefault();
        shutdown ??= (async () => {
          if (documentWindowManagerRef.current && !await documentWindowManagerRef.current.closeAll()) {
            shutdown = undefined;
            return false;
          }
          if (!await closeAllOffice()) {
            shutdown = undefined;
            return false;
          }
          try {
            const plugins = await optionalPluginsStart;
            await (plugins ?? optionalPlugins)?.dispose();
            for (const embedder of officeEmbedders.values()) embedder.dispose();
            officeEmbedders.clear();
            officeBridge?.dispose();
            await coreBackgroundPlugins?.dispose();
            await aiRuntimeHost.dispose();
          } finally {
            await disposeCoreHandlers?.();
            // 退出前把还没提交的数据改动落进 Git —— 提交跑在共享队列里是异步的，
            // 这里等它落地，免得最后一点改动丢掉。放在 finally 里：前面的清理
            // 万一抛错，提交也得做。
            await taskAutoCommit.flush();
            compact.destroy();
            documentWindowManagerRef.current?.destroyAll();
            await coreServices?.dispose();
          }
          return true;
        })()
          .catch((error) => {
            logger.warn(`shutdown cleanup failed: ${(error as Error).message}`);
            return true;
          })
          .then((closed) => {
            if (!closed) return;
            shutdownComplete = true;
            app.quit();
          });
      });
    })
    .catch(async (error: unknown) => {
      startupState.markCoreFailed(error instanceof Error ? error.message : String(error));
      logger.error(`bootstrap failed: ${error instanceof Error ? error.message : String(error)}`);
      const plugins = await optionalPluginsStart?.catch(() => undefined);
      await (plugins ?? optionalPlugins)?.dispose().catch(() => undefined);
      await coreBackgroundPlugins?.dispose().catch(() => undefined);
      await runtimeHost?.dispose().catch(() => undefined);
      await disposeCoreHandlers?.().catch(() => undefined);
      await coreServicesStart.then((service) => service.dispose()).catch(() => undefined);
    });
}
