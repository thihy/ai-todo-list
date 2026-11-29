import type { App, BrowserWindow, Event } from 'electron';

export interface SingleInstanceOptions {
  readonly allowMultiInstance?: boolean;
  readonly quitWhenLocked?: boolean;
  readonly onSecondInstance?: (argv: readonly string[]) => void;
  readonly onLocked?: () => void;
}

export interface SingleInstanceGuard {
  readonly acquired: boolean;
  dispose(): void;
}

export function installSingleInstanceGuard(
  app: App,
  options: SingleInstanceOptions = {},
): SingleInstanceGuard {
  if (options.allowMultiInstance) {
    const listener = (
      _event: Event,
      argv: string[],
      _workingDirectory: string,
      _additionalData: unknown,
    ): void => {
      options.onSecondInstance?.(argv);
    };
    if (options.onSecondInstance) app.on('second-instance', listener);
    return {
      acquired: true,
      dispose() {
        if (!options.onSecondInstance) return;
        app.off('second-instance', listener);
      },
    };
  }

  const acquired = app.requestSingleInstanceLock();
  if (!acquired) {
    options.onLocked?.();
    if (options.quitWhenLocked !== false) app.quit();
    return { acquired: false, dispose() {} };
  }

  const listener = (
    _event: Event,
    argv: string[],
    _workingDirectory: string,
    _additionalData: unknown,
  ): void => {
    options.onSecondInstance?.(argv);
  };
  if (options.onSecondInstance) app.on('second-instance', listener);

  let active = true;
  return {
    acquired: true,
    dispose() {
      if (!active) return;
      active = false;
      if (options.onSecondInstance) app.off('second-instance', listener);
    },
  };
}

export function focusFirstWindow(windows: readonly BrowserWindow[]): boolean {
  const window = windows[0];
  if (!window) return false;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  return true;
}
