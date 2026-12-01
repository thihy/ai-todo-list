import {
  APP_SERVICE_KEYS,
  type AICapabilityPack,
  type PluginPackageResourceService,
} from '@ai-todo/contracts';
import {
  createAvailabilityGatePlugin,
  type Plugin,
} from '@ai-todo/kernel';

export interface OfficeCapabilitiesPluginOptions {
  readonly availability: PluginPackageResourceService;
  readonly loadPack: () => Promise<AICapabilityPack | undefined>;
  readonly onError?: (error: Error) => void;
}

/**
 * The Office plugin owns its AI capability registration. Package installation
 * only gates the Cordis fiber; it does not own or store AI contributions.
 */
export function createOfficeCapabilitiesPlugin(
  options: OfficeCapabilitiesPluginOptions,
): Plugin<unknown> {
  const gate = createAvailabilityGatePlugin('editor-office-capabilities', {
    available: () => options.availability.available('office'),
    subscribe: listener => options.availability.subscribe(listener),
    createPlugin: () => ({
      name: 'editor-office-capabilities',
      inject: [APP_SERVICE_KEYS.aiTools],
      apply(ctx) {
        const capabilities = ctx.get(APP_SERVICE_KEYS.aiTools);
        if (!capabilities) throw new Error('ai.tools is unavailable');

        return ctx.effect(
          () => options.loadPack().then(pack => {
            if (!pack) throw new Error('Office AI 能力包不可用');
            return capabilities.registerPack(pack);
          }),
          'office AI capabilities',
        );
      },
    }),
    ...(options.onError ? { onError: options.onError } : {}),
  });

  return {
    name: 'editor-office-capabilities-runtime',
    apply(ctx) {
      ctx.plugin(gate);
    },
  };
}
