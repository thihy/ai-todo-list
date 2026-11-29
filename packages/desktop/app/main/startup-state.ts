import { BrowserWindow } from 'electron';
import { StartupStateService } from '@ai-todo/platform';
import type {
  AppStartupService,
  AppStartupSnapshot,
} from '@ai-todo/contracts';
import { logger } from './logger';

export type {
  AppStartupComponentState as ComponentState,
  AppStartupPhase as StartupPhase,
  AppStartupSnapshot as StartupSnapshot,
  AppStartupStatus as ComponentStatus,
} from '@ai-todo/contracts';

export function publishStartupSnapshot(snapshot: AppStartupSnapshot): void {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send('app:startup', snapshot);
    } catch (error) {
      logger.warn(`startup emit failed: ${(error as Error).message}`);
    }
  }
}

const fallbackStartupState = new StartupStateService({
  logger,
  onSnapshot: publishStartupSnapshot,
});
let activeStartupState: AppStartupService = fallbackStartupState;

export function bindStartupStateService(service: AppStartupService): void {
  activeStartupState = service;
}

export function unbindStartupStateService(service: AppStartupService): void {
  if (activeStartupState === service) activeStartupState = fallbackStartupState;
}

export const startupState: AppStartupService = {
  setCorePhase: phase => activeStartupState.setCorePhase(phase),
  markCoreReady: () => activeStartupState.markCoreReady(),
  markCoreFailed: message => activeStartupState.markCoreFailed(message),
  setAiPhase: phase => activeStartupState.setAiPhase(phase),
  markAiReady: () => activeStartupState.markAiReady(),
  markAiFailed: message => activeStartupState.markAiFailed(message),
  tryStartAiRetry: () => activeStartupState.tryStartAiRetry(),
  finishAiRetry: () => activeStartupState.finishAiRetry(),
  snapshot: () => activeStartupState.snapshot(),
  subscribe: listener => activeStartupState.subscribe(listener),
};
