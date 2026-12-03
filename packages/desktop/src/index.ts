import { APP_SERVICE_KEYS } from '@ai-todo/contracts';
import {
  startPluginManifest,
  type ApplicationContext,
  type Plugin,
  type PluginManifestEntry,
} from '@ai-todo/kernel';

interface DesktopCorePlugins {
  backgroundUpdater: Plugin<unknown>;
  pluginPackages: Plugin<unknown>;
}

export function startDesktopCorePlugins(ctx: ApplicationContext, plugins: DesktopCorePlugins) {
  return startPluginManifest(ctx, {
    plugins: [
      {
        id: 'background-updater',
        plugin: plugins.backgroundUpdater,
      },
      {
        id: 'plugin-package-resources',
        plugin: plugins.pluginPackages,
        provides: [APP_SERVICE_KEYS.pluginPackages],
      },
    ],
  });
}

interface DesktopOptionalPlugins {
  automation: Plugin<unknown>;
  petHost: Plugin<unknown>;
  sdkBridge: Plugin<unknown>;
  desktopShell: Plugin<unknown>;
  maintenance: Plugin<unknown>;
  documentEditors: readonly DocumentEditorRuntime[];
}

export interface DocumentEditorRuntime {
  readonly id: string;
  readonly plugin: Plugin<unknown>;
  readonly requiredServices: readonly string[];
}

export function startDesktopOptionalPlugins(ctx: ApplicationContext, plugins: DesktopOptionalPlugins) {
  const manifestPlugins: PluginManifestEntry[] = [
      {
        id: 'automation',
        tier: 'optional',
        plugin: plugins.automation,
        requiredServices: [
          APP_SERVICE_KEYS.settings,
          APP_SERVICE_KEYS.startup,
        ],
        provides: [APP_SERVICE_KEYS.automationScheduler],
        shutdown: 'cancel',
      },
      {
        id: 'pet-host',
        tier: 'optional',
        plugin: plugins.petHost,
        requiredServices: [APP_SERVICE_KEYS.settings],
        provides: [APP_SERVICE_KEYS.petHost],
        shutdown: 'cancel',
      },
      {
        id: 'sdk-bridge',
        tier: 'optional',
        plugin: plugins.sdkBridge,
        requiredServices: [APP_SERVICE_KEYS.settings],
        shutdown: 'cancel',
      },
      {
        id: 'desktop-shell',
        tier: 'optional',
        plugin: plugins.desktopShell,
        requiredServices: [APP_SERVICE_KEYS.settings],
        shutdown: 'cancel',
      },
      {
        id: 'maintenance',
        tier: 'optional',
        plugin: plugins.maintenance,
        shutdown: 'cancel',
      },
  ];
  for (const editor of plugins.documentEditors) {
    manifestPlugins.push({
      id: editor.id,
      tier: 'optional',
      plugin: editor.plugin,
      requiredServices: [...editor.requiredServices],
      shutdown: 'drain',
    });
  }
  return startPluginManifest(ctx, { plugins: manifestPlugins });
}
