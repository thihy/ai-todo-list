import {
  APP_SERVICE_KEYS,
  type AppLogLevel,
  type AppLoggingService,
  type AppPathsService,
  type AppSettingsChange,
  type AppSettingsService,
  type AppStartupService,
} from '@ai-todo/contracts';
import { join } from 'node:path';
import {
  createApplicationRuntime,
  createExtensionServicePlugin,
  startPluginManifest,
  type ApplicationRuntime,
  type Plugin,
  type PluginManifestRuntime,
} from '@ai-todo/kernel';
import {
  createDataPathsPlugin,
  createLoggingPlugin,
  createStartupStatePlugin,
} from '@ai-todo/platform';
import {
  createAICapabilityCatalogPlugin,
  createAICompletionServicePlugin,
} from '@ai-todo/ai';
import {
  createDocumentEditorBackendPlugin,
  createDocumentImportServicePlugin,
} from '@ai-todo/documents';
import {
  AI_WORKSPACE_SUBDIR,
  CONFIG_FILENAME,
  CONFIG_SUBDIR,
  ROOT_DIR_NAME,
  ROOT_DIR_NAME_DEV,
  TODOS_SUBDIR,
} from '../../shared/constants';
import {
  bindLoggingService,
  unbindLoggingService,
} from '../logger';
import {
  bindStartupStateService,
  publishStartupSnapshot,
  unbindStartupStateService,
} from '../startup-state';
import { SettingsStore, type PersistedSettings } from '../settings/store';
import { createIpcServicePlugin } from './ipc-service';
import { resolveEndpoint } from '../ai/endpoints';
import { createPiModel } from '../ai/pi-model';

class SettingsServiceAdapter implements AppSettingsService {
  readonly configPath: string;

  constructor(readonly store: SettingsStore) {
    this.configPath = store.getConfigPath();
  }

  read<T = Readonly<Record<string, unknown>>>(): T {
    return this.store.get() as T;
  }

  getDataDir(): string {
    return this.store.getDataDir();
  }

  getAIWorkspaceDir(): string {
    return this.store.getAIWorkspaceDir();
  }

  getLogLevel(): AppLogLevel {
    return this.store.get().logLevel;
  }

  patch(patch: Readonly<Record<string, unknown>>): void {
    this.store.patch(patch as Partial<PersistedSettings>);
  }

  subscribe(listener: (change: AppSettingsChange) => void): () => void {
    return this.store.subscribe(listener);
  }

  dispose(): void {
    this.store.dispose();
  }
}

function createSettingsPlugin(): Plugin<unknown> {
  return {
    name: 'core-settings',
    apply(ctx) {
      const paths = ctx.get(APP_SERVICE_KEYS.paths);
      const logging = ctx.get(APP_SERVICE_KEYS.logging);
      if (!paths) throw new Error('app.paths is unavailable');
      if (!logging) throw new Error('app.logging is unavailable');

      const store = new SettingsStore(paths.defaultDataDir, {
        legacyConfigPath: join(paths.userDataDir, CONFIG_FILENAME),
        defaultDataDir: () => paths.defaultDataDir,
        onLogLevelChange: level => logging.setThreshold(level),
      });
      logging.setThreshold(store.get().logLevel);
      const service = new SettingsServiceAdapter(store);
      ctx.provide(APP_SERVICE_KEYS.settings, service);
      return () => service.dispose();
    },
  };
}

function createCompletionPlugin(): Plugin<unknown> {
  return createAICompletionServicePlugin(ctx => {
      const settings = ctx.get(APP_SERVICE_KEYS.settings);
      if (!settings) throw new Error('app.settings is unavailable');
      return {
        async limits() {
          const config = settings.read<PersistedSettings>();
          const endpoint = resolveEndpoint(config);
          if (!endpoint?.model) throw new Error('请先在设置中配置 AI 模型。');
          const { model } = createPiModel(endpoint, config.userAgent);
          return {
            contextWindow: model.contextWindow,
            maxTokens: model.maxTokens,
          };
        },
        async complete(request) {
          const config = settings.read<PersistedSettings>();
          const endpoint = resolveEndpoint(config);
          if (!endpoint?.model) throw new Error('请先在设置中配置 AI 模型。');
          const { model, streamFn } = createPiModel(endpoint, config.userAgent);
          const answer = await streamFn(model, {
            systemPrompt: request.systemPrompt,
            messages: [{
              role: 'user',
              content: request.userContent,
              timestamp: Date.now(),
            }],
          }, {
            maxTokens: request.maxTokens,
            signal: request.signal as AbortSignal,
          }).result();
          if (answer.stopReason === 'error' || answer.stopReason === 'aborted') {
            throw new Error('AI 生成失败，请重试。');
          }
          return answer.content
            .filter(block => block.type === 'text')
            .map(block => block.text)
            .join('');
        },
      };
  });
}

export interface CoreServicesRuntime {
  readonly application: ApplicationRuntime;
  readonly manifest: PluginManifestRuntime;
  readonly paths: AppPathsService;
  readonly logging: AppLoggingService;
  readonly settings: AppSettingsService;
  readonly settingsStore: SettingsStore;
  readonly startup: AppStartupService;
  dispose(): Promise<void>;
}

export interface CoreServicesOptions {
  readonly userDataDir: string;
  readonly isPackaged: boolean;
  readonly processStartedAt?: number;
}

export async function startCoreServices(
  options: CoreServicesOptions,
): Promise<CoreServicesRuntime> {
  const application = await createApplicationRuntime();
  let manifest: PluginManifestRuntime | undefined;
  try {
    manifest = await startPluginManifest(application.ctx, {
      plugins: [
        {
          id: 'extension-services',
          plugin: createExtensionServicePlugin(),
          provides: [APP_SERVICE_KEYS.extensions],
        },
        {
          id: 'host-ipc-service',
          plugin: createIpcServicePlugin(),
          provides: [APP_SERVICE_KEYS.ipc],
        },
        {
          id: 'platform-paths',
          plugin: createDataPathsPlugin({
            userDataDir: options.userDataDir,
            isPackaged: options.isPackaged,
            rootDirectoryName: ROOT_DIR_NAME,
            developmentRootDirectoryName: ROOT_DIR_NAME_DEV,
            configFileName: CONFIG_FILENAME,
            configDirectoryName: CONFIG_SUBDIR,
            logFileName: 'todo-list.log',
            aiWorkspaceDirectoryName: AI_WORKSPACE_SUBDIR,
            todosDirectoryName: TODOS_SUBDIR,
          }),
          provides: [APP_SERVICE_KEYS.paths],
        },
        {
          id: 'platform-logging',
          plugin: createLoggingPlugin(),
          requiredServices: [APP_SERVICE_KEYS.paths],
          provides: [APP_SERVICE_KEYS.logging],
        },
        {
          id: 'platform-startup',
          plugin: createStartupStatePlugin({
            onSnapshot: publishStartupSnapshot,
            ...(options.processStartedAt === undefined
              ? {}
              : { processStartedAt: options.processStartedAt }),
          }),
          requiredServices: [APP_SERVICE_KEYS.logging],
          provides: [APP_SERVICE_KEYS.startup],
        },
        {
          id: 'core-settings',
          plugin: createSettingsPlugin(),
          requiredServices: [APP_SERVICE_KEYS.paths, APP_SERVICE_KEYS.logging],
          provides: [APP_SERVICE_KEYS.settings],
        },
        {
          id: 'core-ai-completion',
          plugin: createCompletionPlugin(),
          requiredServices: [APP_SERVICE_KEYS.settings],
          provides: [APP_SERVICE_KEYS.aiCompletion],
        },
        {
          id: 'core-ai-capability-catalog',
          plugin: createAICapabilityCatalogPlugin(),
          provides: [APP_SERVICE_KEYS.aiTools],
        },
        {
          id: 'core-document-importers',
          plugin: createDocumentImportServicePlugin(),
          provides: [APP_SERVICE_KEYS.documentImporters],
        },
        {
          id: 'core-document-editors',
          plugin: createDocumentEditorBackendPlugin(),
          provides: [APP_SERVICE_KEYS.documentEditors],
        },
      ],
    });

    if (manifest.startup.state === 'failed') {
      const failed = manifest.startup.plugins
        .filter(plugin => plugin.state === 'failed' || plugin.state === 'blocked')
        .map(plugin => plugin.id)
        .join(', ');
      throw new Error(`Core Cordis services failed to start: ${failed}`);
    }

    const paths = application.ctx.get(APP_SERVICE_KEYS.paths);
    const logging = application.ctx.get(APP_SERVICE_KEYS.logging);
    const settings = application.ctx.get(APP_SERVICE_KEYS.settings);
    const startup = application.ctx.get(APP_SERVICE_KEYS.startup);
    if (!paths || !logging || !settings || !startup) {
      throw new Error('Core Cordis services are incomplete.');
    }

    bindLoggingService(logging);
    bindStartupStateService(startup);

    let disposePromise: Promise<void> | undefined;
    return {
      application,
      manifest,
      paths,
      logging,
      settings,
      settingsStore: (settings as SettingsServiceAdapter).store,
      startup,
      dispose(): Promise<void> {
        disposePromise ??= (async () => {
          unbindStartupStateService(startup);
          unbindLoggingService(logging);
          await manifest?.dispose();
          await application.dispose();
        })();
        return disposePromise;
      },
    };
  } catch (error) {
    await manifest?.dispose().catch(() => undefined);
    await application.dispose().catch(() => undefined);
    throw error;
  }
}
