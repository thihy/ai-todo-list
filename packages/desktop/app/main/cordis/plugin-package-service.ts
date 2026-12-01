import {
  APP_SERVICE_KEYS,
  type PluginPackageResourceService,
} from '@ai-todo/contracts';
import type { Plugin } from '@ai-todo/kernel';

export function createPluginPackageResourcePlugin(
  service: PluginPackageResourceService,
): Plugin<unknown> {
  return {
    name: 'plugin-package-resources',
    apply(ctx) {
      ctx.provide(APP_SERVICE_KEYS.pluginPackages, service);
    },
  };
}
