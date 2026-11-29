import { APP_SERVICE_KEYS } from '@ai-todo/contracts';
import type { Plugin } from '@ai-todo/kernel';
import { createIpcService } from '../ipc/router';

export function createIpcServicePlugin(): Plugin<unknown> {
  return {
    name: 'host-ipc-service',
    apply(ctx) {
      ctx.provide(APP_SERVICE_KEYS.ipc, createIpcService());
    },
  };
}
