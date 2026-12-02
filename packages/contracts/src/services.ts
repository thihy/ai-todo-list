import type { AIToolContributionService } from './ai-contributions.js';
import type { AICompletionService } from './ai-completion.js';
import type { AutomationSchedulerService } from './automation.js';
import type { AppIpcService } from './app-ipc.js';
import type {
  AppLoggingService,
  AppPathsService,
  AppSettingsService,
  AppStartupService,
} from './core-services.js';
import type { DocumentImportService } from './document-import.js';
import type { DocumentEditorBackendService } from './document-editors.js';
import type { PetHostService } from './pet.js';
import type { PluginCapabilityRuntimeService } from './plugin-packages.js';
import type { PluginPackageResourceService } from './plugin-packages.js';

export interface ExtensionServiceRegistryService {
  register(id: string, value: unknown): () => void;
  get<T>(id: string): T | undefined;
  has(id: string): boolean;
  activeIds(): readonly string[];
}

export type KernelPhase = 'starting' | 'running' | 'stopping';

export interface KernelService {
  readonly instanceId: string;
  readonly cordisVersion: '4.1.0';
  readonly phase: KernelPhase;
}

export type AIRuntimePhase =
  | 'idle'
  | 'starting'
  | 'ready'
  | 'failed'
  | 'stopping'
  | 'disposed';

export interface AIRuntimeLifecycleService<Runtime = object> {
  readonly phase: AIRuntimePhase;
  readonly error?: string;
  current(): Runtime | null;
  require(): Runtime;
  start(): Promise<boolean>;
  restart(): Promise<boolean>;
  dispose(): Promise<void>;
}

export interface AppServiceMap {
  'app.kernel': KernelService;
  'app.ipc': AppIpcService;
  'app.paths': AppPathsService;
  'app.logging': AppLoggingService;
  'app.settings': AppSettingsService;
  'app.startup': AppStartupService;
  'app.extensions': ExtensionServiceRegistryService;
  'ai.tools': AIToolContributionService;
  'ai.completion': AICompletionService;
  'ai.runtime': AIRuntimeLifecycleService;
  'documents.importers': DocumentImportService;
  'documents.editors': DocumentEditorBackendService;
  'plugin.capabilities': PluginCapabilityRuntimeService;
  'plugin.packages': PluginPackageResourceService;
  'automation.scheduler': AutomationSchedulerService;
  'pet.host': PetHostService;
}

export type AppServiceKey = keyof AppServiceMap;
export type AppService<K extends AppServiceKey> = AppServiceMap[K];

export const APP_SERVICE_KEYS = {
  kernel: 'app.kernel',
  ipc: 'app.ipc',
  paths: 'app.paths',
  logging: 'app.logging',
  settings: 'app.settings',
  startup: 'app.startup',
  extensions: 'app.extensions',
  aiTools: 'ai.tools',
  aiCompletion: 'ai.completion',
  aiRuntime: 'ai.runtime',
  documentImporters: 'documents.importers',
  documentEditors: 'documents.editors',
  pluginCapabilities: 'plugin.capabilities',
  pluginPackages: 'plugin.packages',
  automationScheduler: 'automation.scheduler',
  petHost: 'pet.host',
} as const satisfies Record<string, AppServiceKey>;
