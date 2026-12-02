import { join } from 'node:path';
import {
  APP_SERVICE_KEYS,
  type AppPathSnapshot,
  type AppPathsService,
} from '@ai-todo/contracts';
import type { Plugin } from '@ai-todo/kernel';

export interface DataPathsOptions {
  readonly userDataDir: string;
  readonly isPackaged: boolean;
  readonly rootDirectoryName: string;
  readonly developmentRootDirectoryName: string;
  readonly configFileName: string;
  readonly configDirectoryName: string;
  readonly logFileName: string;
  readonly aiWorkspaceDirectoryName: string;
  readonly todosDirectoryName: string;
}

export class DataPathsService implements AppPathsService {
  readonly userDataDir: string;
  readonly configPath: string;
  readonly logDirectory: string;
  readonly logFilePath: string;
  readonly defaultDataDir: string;
  private readonly configDirectoryName: string;
  private readonly configFileName: string;
  private readonly aiWorkspaceDirectoryName: string;
  private readonly todosDirectoryName: string;

  constructor(options: DataPathsOptions) {
    this.userDataDir = options.userDataDir;
    this.defaultDataDir = join(
      options.userDataDir,
      '..',
      options.isPackaged
        ? options.rootDirectoryName
        : options.developmentRootDirectoryName,
    );
    this.configPath = join(this.defaultDataDir, options.configDirectoryName, options.configFileName);
    this.logDirectory = options.userDataDir;
    this.logFilePath = join(options.userDataDir, options.logFileName);
    this.configDirectoryName = options.configDirectoryName;
    this.configFileName = options.configFileName;
    this.aiWorkspaceDirectoryName = options.aiWorkspaceDirectoryName;
    this.todosDirectoryName = options.todosDirectoryName;
  }

  resolveDataDir(configuredDataDir: string | null | undefined): string {
    const configured = configuredDataDir?.trim();
    return configured || this.defaultDataDir;
  }

  resolveConfigPath(dataDir: string): string {
    return join(dataDir, this.configDirectoryName, this.configFileName);
  }

  resolveAIWorkspaceDir(
    dataDir: string,
    configuredWorkspaceDir: string | null | undefined,
  ): string {
    const configured = configuredWorkspaceDir?.trim();
    return configured || join(dataDir, this.aiWorkspaceDirectoryName);
  }

  resolveTodosDir(dataDir: string): string {
    return join(dataDir, this.todosDirectoryName);
  }

  snapshot(
    configuredDataDir: string | null | undefined,
    configuredWorkspaceDir?: string | null,
  ): AppPathSnapshot {
    const dataDir = this.resolveDataDir(configuredDataDir);
    return {
      userDataDir: this.userDataDir,
      configPath: this.resolveConfigPath(dataDir),
      logDirectory: this.logDirectory,
      logFilePath: this.logFilePath,
      dataDir,
      todosDir: this.resolveTodosDir(dataDir),
      aiWorkspaceDir: this.resolveAIWorkspaceDir(dataDir, configuredWorkspaceDir),
    };
  }
}

export function createDataPathsPlugin(options: DataPathsOptions): Plugin<unknown> {
  return {
    name: 'platform-paths',
    apply(ctx) {
      ctx.provide(APP_SERVICE_KEYS.paths, new DataPathsService(options));
    },
  };
}
