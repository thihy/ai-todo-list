import {
  APP_SERVICE_KEYS,
  type PetHostService,
} from '@ai-todo/contracts';
import type { ContributionDisposer, Plugin } from '@ai-todo/kernel';

export interface PetHostPluginOptions<T extends PetHostService> {
  createHost(): T | Promise<T>;
  installIpc(host: T): ContributionDisposer;
}

export function createPetHostPlugin<T extends PetHostService>(
  options: PetHostPluginOptions<T>,
): Plugin<unknown> {
  return {
    name: 'optional-pet-host',
    inject: [APP_SERVICE_KEYS.settings],
    apply(ctx) {
      if (!ctx.get(APP_SERVICE_KEYS.settings)) {
        throw new Error('app.settings is unavailable');
      }

      return (async () => {
        const host = await options.createHost();
        ctx.provide(APP_SERVICE_KEYS.petHost, host);
        let disposeIpc: ContributionDisposer;
        try {
          disposeIpc = ctx.effect(
            () => options.installIpc(host),
            'pet host ipc',
          );
        } catch (error) {
          await host.close();
          throw error;
        }

        return async () => {
          await disposeIpc();
          await host.close();
        };
      })();
    },
  };
}
