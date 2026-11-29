import { join } from 'node:path';
import type { App } from 'electron';

export interface UserDataCommandLine {
  getSwitchValue(name: string): string;
}

export interface ApplicationIdentityOptions {
  readonly productName: string;
  readonly appUserModelId: string;
  readonly developmentUserDataName: string;
  readonly customUserData: boolean;
}

export interface ApplicationIdentity {
  readonly userDataPath: string;
  readonly mode: 'custom' | 'development' | 'preserved';
}

type AppIdentityAdapter = Pick<
  App,
  'getPath' | 'setName' | 'setAppUserModelId' | 'setPath' | 'isPackaged'
>;

export function hasExplicitUserDataArgument(
  commandLine: UserDataCommandLine,
  argv: readonly string[],
): boolean {
  return Boolean(commandLine.getSwitchValue('user-data-dir')) ||
    argv.some(argument => argument.startsWith('--user-data-dir'));
}

/**
 * Apply process identity before any store resolves userData. In development,
 * Chromium state is isolated from the packaged application unless the caller
 * supplied an explicit user-data directory.
 */
export function configureApplicationIdentity(
  app: AppIdentityAdapter,
  options: ApplicationIdentityOptions,
): ApplicationIdentity {
  const originalUserData = app.getPath('userData');

  // setName can move Electron's implicit userData path, so capture it first.
  app.setName(options.productName);
  app.setAppUserModelId(options.appUserModelId);

  const developmentPath = join(app.getPath('appData'), options.developmentUserDataName);
  const userDataPath = !app.isPackaged && !options.customUserData
    ? developmentPath
    : originalUserData;
  app.setPath('userData', userDataPath);

  return {
    userDataPath,
    mode: options.customUserData
      ? 'custom'
      : app.isPackaged
        ? 'preserved'
        : 'development',
  };
}

export function getApplicationPath(
  app: Pick<App, 'getPath'>,
  name: Parameters<App['getPath']>[0],
): string {
  return app.getPath(name);
}
