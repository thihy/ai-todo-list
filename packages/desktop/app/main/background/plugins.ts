import type {
  AppSettingsService,
} from '@ai-todo/contracts';
import { APP_SERVICE_KEYS } from '@ai-todo/contracts';
import type { BrowserWindow } from 'electron';
import type {
  ContributionDisposer,
  Context,
  Plugin,
} from '@ai-todo/kernel';

export interface BackgroundHandle {
  stop(): void | Promise<void>;
}

export interface SdkBridgeHandle extends BackgroundHandle {
  start(): void | Promise<void>;
}

export interface SdkBridgeConfig {
  enabled: boolean;
  token?: string | null;
}

export interface SdkBridgePluginOptions {
  readConfig(settings: AppSettingsService): SdkBridgeConfig;
  createBridge(
    token: string,
    ctx: Context,
  ): SdkBridgeHandle | Promise<SdkBridgeHandle>;
  onDisabled?(): void;
}

async function stopQuietly(handle: BackgroundHandle | undefined): Promise<void> {
  try {
    await handle?.stop();
  } catch {
    // Cleanup is best-effort once another startup step has already failed.
  }
}

function asDisposer(value: (() => void | Promise<void>) | void): ContributionDisposer {
  return async () => {
    await value?.();
  };
}

export function createSdkBridgePlugin(
  options: SdkBridgePluginOptions,
): Plugin<unknown> {
  return {
    name: 'background-sdk-bridge',
    inject: [APP_SERVICE_KEYS.settings],
    apply(ctx) {
      const settings = ctx.get(APP_SERVICE_KEYS.settings);
      if (!settings) throw new Error('app.settings is unavailable');

      const config = options.readConfig(settings);
      if (!config.enabled || !config.token) {
        options.onDisabled?.();
        return;
      }

      return (async () => {
        const bridge = await options.createBridge(config.token as string, ctx);
        let active = true;
        try {
          await bridge.start();
        } catch (error) {
          await stopQuietly(bridge);
          throw error;
        }

        return async () => {
          if (!active) return;
          active = false;
          await bridge.stop();
        };
      })();
    },
  };
}

export function createIpcContributionPlugin(
  name: string,
  install: () => (() => void | Promise<void>) | void,
): Plugin<unknown> {
  return {
    name,
    apply(ctx) {
      return ctx.effect(
        () => asDisposer(install()),
        `${name} contributions`,
      );
    },
  };
}

export interface CaptureRuntime {
  setHotkey(hotkey: string): void;
  registerHotkey(): boolean;
  toggle(): void;
  destroy(): void;
}

export interface TrayRuntime {
  setHandlers(onCapture: () => void, onPauseClipboard: () => void): void;
  setCompactHandler(onCompact: () => void, visible: () => boolean): void;
  setClipboardPaused(paused: boolean): void;
  install(): void;
  refreshMenu(): boolean;
  destroy(): void;
}

export interface ClipboardRuntime {
  setHandlers(
    onText: ((text: string, sourceApp: string | null) => void) | undefined,
    onImage: ((filePath: string, sourceApp: string | null) => void) | undefined,
  ): void;
  setPaused(paused: boolean): void;
  isPaused(): boolean;
}

export interface AppMenuRuntimeHandlers {
  onCapture: () => void;
  getMainWindow: () => BrowserWindow | null;
}

export interface DesktopShellPluginOptions {
  readCaptureHotkey(settings: AppSettingsService): string;
  createCapture(): CaptureRuntime;
  createTray(): TrayRuntime;
  createClipboard(): ClipboardRuntime;
  configureClipboard(clipboard: ClipboardRuntime): void;
  installMenu(handlers: AppMenuRuntimeHandlers): (() => void | Promise<void>) | void;
  getMainWindow(): BrowserWindow | null;
  registerCompactVisibility(
    handler: () => void,
  ): (() => void | Promise<void>) | void;
  onTrayReady?(tray: TrayRuntime): void;
  toggleCompact(): void;
  isCompactEnabled(): boolean;
}

export function createDesktopShellPlugin(
  options: DesktopShellPluginOptions,
): Plugin<unknown> {
  return {
    name: 'background-desktop-shell',
    inject: [APP_SERVICE_KEYS.settings],
    apply(ctx) {
      const settings = ctx.get(APP_SERVICE_KEYS.settings);
      if (!settings) throw new Error('app.settings is unavailable');

      return (async () => {
        const capture = options.createCapture();
        let tray: TrayRuntime | undefined;
        let disposeMenu: (() => void | Promise<void>) | undefined;
        let disposeCompactVisibility: (() => void | Promise<void>) | undefined;
        let active = true;

        const dispose = async (): Promise<void> => {
          if (!active) return;
          active = false;
          await disposeMenu?.();
          await disposeCompactVisibility?.();
          tray?.destroy();
          capture.destroy();
        };

        try {
          capture.setHotkey(options.readCaptureHotkey(settings));
          capture.registerHotkey();

          const clipboard = options.createClipboard();
          options.configureClipboard(clipboard);

          tray = options.createTray();
          tray.setHandlers(
            () => capture.toggle(),
            () => {
              clipboard.setPaused(!clipboard.isPaused());
              tray?.setClipboardPaused(clipboard.isPaused());
            },
          );
          tray.setCompactHandler(options.toggleCompact, options.isCompactEnabled);
          tray.install();

          disposeMenu = asDisposer(options.installMenu({
            onCapture: () => capture.toggle(),
            getMainWindow: options.getMainWindow,
          }));
          disposeCompactVisibility = asDisposer(options.registerCompactVisibility(() => {
            if (tray) options.onTrayReady?.(tray);
          }));
          if (tray) options.onTrayReady?.(tray);
        } catch (error) {
          await dispose();
          throw error;
        }

        return dispose;
      })();
    },
  };
}

export interface MaintenancePluginOptions {
  startArchiveSweep(): BackgroundHandle | void;
  startPlanReminder(): BackgroundHandle | void;
  startWorkReminder(): BackgroundHandle | void;
}

export function createMaintenancePlugin(
  options: MaintenancePluginOptions,
): Plugin<unknown> {
  return {
    name: 'background-maintenance',
    apply() {
      return (async () => {
        const active: BackgroundHandle[] = [];
        let disposed = false;
        const stopAll = async (): Promise<void> => {
          if (disposed) return;
          disposed = true;
          for (const handle of active.splice(0).reverse()) {
            await stopQuietly(handle);
          }
        };

        try {
          const archive = options.startArchiveSweep();
          if (archive) active.push(archive);
          const planReminder = options.startPlanReminder();
          if (planReminder) active.push(planReminder);
          const workReminder = options.startWorkReminder();
          if (workReminder) active.push(workReminder);
        } catch (error) {
          await stopAll();
          throw error;
        }

        return stopAll;
      })();
    },
  };
}
