// Auto-updater IPC handlers. Wires the renderer-side "检查更新"
// / "立即重启" UI to the compatibility stub in
// `../updates/updater.ts`. Three channels:
//
//   app.updater.status — sync read of the (never-changing) status.
//   app.updater.check  — user-initiated check; the stub always
//                        throws "自动更新已禁用，请使用离线安装包升级。",
//                        which is surfaced as a typed error code
//                        so the renderer can render a useful
//                        message instead of swallowing failure.
//   app.updater.install — quitAndInstall. The stub throws too.
//
// Auto-update was removed together with the offline policy in
// 1.0.0-rc22: nothing here reaches the network, and there is no
// `app:update-available` / `app:update-downloaded` event any more.
// The channels stay so the renderer can keep showing the
// "自动更新已禁用" explanation in place of a dead button.
//
// `devMode: true` is returned so the renderer can disable the button
// instead of pretending a check is in flight.

import { okResult, failResult, register } from './router';
import { logger } from '../logger';
import {
  getUpdaterStatus,
  checkNow as updaterCheckNow,
  quitAndInstall as updaterQuitAndInstall,
} from '../updates/updater';
import { app } from 'electron';

function statusToRes(): {
  currentVersion: string;
  latestVersion: string | null;
  downloaded: boolean;
  checking: boolean;
  devMode: boolean;
} {
  const s = getUpdaterStatus();
  return { ...s, devMode: !app.isPackaged };
}

export function registerUpdaterHandlers(): void {
  register('app.updater.status', () => {
    return Promise.resolve(okResult(statusToRes()));
  });

  register('app.updater.check', async () => {
    try {
      await updaterCheckNow();
      return okResult(statusToRes());
    } catch (err) {
      const message = (err as Error).message;
      logger.warn(`updater: user check failed: ${message}`);
      return failResult('check_failed', message);
    }
  });

  register('app.updater.install', () => {
    try {
      updaterQuitAndInstall();
      return Promise.resolve(okResult(undefined));
    } catch (err) {
      const message = (err as Error).message;
      logger.warn(`updater: install failed: ${message}`);
      return failResult('install_failed', message);
    }
  });
}
