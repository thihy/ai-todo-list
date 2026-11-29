import { createPetHostPlugin } from '@ai-todo/plugin-pet';
import type { Plugin } from '@ai-todo/kernel';
import type { AIRuntimeDeps } from '../ai/runtime';
import { PetService } from './service';

export function createPetRuntimePlugin(
  deps: AIRuntimeDeps,
  rootDir: string,
): Plugin<unknown> {
  return createPetHostPlugin({
    createHost: () => new PetService(deps, rootDir),
    installIpc: host => host.installIpc(),
  });
}
