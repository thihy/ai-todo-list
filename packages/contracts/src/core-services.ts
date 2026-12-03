export type AppLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface AppPathSnapshot {
  readonly userDataDir: string;
  readonly configPath: string;
  readonly logDirectory: string;
  readonly logFilePath: string;
  readonly dataDir: string;
  readonly todosDir: string;
  readonly aiWorkspaceDir: string;
}

export interface AppPathsService {
  readonly userDataDir: string;
  readonly configPath: string;
  readonly logDirectory: string;
  readonly logFilePath: string;
  readonly defaultDataDir: string;
  resolveConfigPath(dataDir: string): string;
  resolveDataDir(configuredDataDir: string | null | undefined): string;
  resolveAIWorkspaceDir(
    dataDir: string,
    configuredWorkspaceDir: string | null | undefined,
  ): string;
  resolveTodosDir(dataDir: string): string;
  snapshot(
    configuredDataDir: string | null | undefined,
    configuredWorkspaceDir?: string | null,
  ): AppPathSnapshot;
}

export interface AppLoggingService {
  readonly logDirectory: string | null;
  readonly logFilePath: string | null;
  setThreshold(level: AppLogLevel): void;
  debug(message: string): void;
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface AppSettingsChange {
  readonly dataDir: string;
  readonly aiWorkspaceDir: string;
  readonly logLevel: AppLogLevel;
}

/**
 * Runtime-owned settings service. The concrete settings schema remains in the
 * main-process compatibility store until the tasks/AI packages consume it;
 * `read<T>()` is the migration seam for typed package-owned settings views.
 */
export interface AppSettingsService {
  readonly configPath: string;
  read<T = Readonly<Record<string, unknown>>>(): T;
  getDataDir(): string;
  getAIWorkspaceDir(): string;
  getLogLevel(): AppLogLevel;
  patch(patch: Readonly<Record<string, unknown>>): void;
  subscribe(listener: (change: AppSettingsChange) => void): () => void;
}

export type AppStartupPhase =
  | 'boot'
  | 'settings'
  | 'data-dir'
  | 'file-stores'
  | 'ipc'
  | 'window'
  | 'core-ready'
  | 'ai-loading'
  | 'ai-ready'
  | 'ai-failed';

export type AppStartupStatus = 'pending' | 'loading' | 'ready' | 'failed';

export interface AppStartupComponentState {
  readonly status: AppStartupStatus;
  readonly phase: AppStartupPhase;
  readonly startedAt: number;
  readonly statusAt: number;
  readonly errorMessage?: string;
}

export interface AppStartupSnapshot {
  readonly core: AppStartupComponentState;
  readonly ai: AppStartupComponentState;
  readonly elapsedMs: number;
}

export interface AppStartupService {
  setCorePhase(phase: AppStartupPhase): void;
  markCoreReady(): void;
  markCoreFailed(message: string): void;
  setAiPhase(phase: AppStartupPhase): void;
  markAiReady(): void;
  markAiFailed(message: string): void;
  tryStartAiRetry(): boolean;
  finishAiRetry(): void;
  snapshot(): AppStartupSnapshot;
  subscribe(listener: (snapshot: AppStartupSnapshot) => void): () => void;
}
