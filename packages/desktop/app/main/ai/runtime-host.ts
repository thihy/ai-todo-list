import {
  createAIRuntimeLifecycle,
  type AIRuntimeLifecycle,
} from '@ai-todo/ai';
import type { Context } from '@ai-todo/kernel';
import { logBootDone, startLoopProbe, stopLoopProbe } from './boot-probe';
import type { AIRuntime, AIRuntimeDeps } from './runtime';

export type AIRuntimeHost = AIRuntimeLifecycle<AIRuntime>;

export function createAIRuntimeHost(
  ctx: Context,
  getDeps: () => AIRuntimeDeps,
): AIRuntimeHost {
  return createAIRuntimeLifecycle<AIRuntimeDeps, AIRuntime>(ctx, {
    getDeps,
    async createRuntime(deps) {
      const started = Date.now();
      const loop = startLoopProbe();
      let importMs = 0;
      let initializedMs = 0;
      let result: 'ok' | 'failed' = 'failed';
      try {
        const module = await import('./sdk-runtime');
        importMs = Date.now() - started;
        const runtime = await module.createSdkRuntime(deps);
        initializedMs = Date.now() - started - importMs;
        result = 'ok';
        return runtime;
      } finally {
        logBootDone(
          {
            totalMs: Date.now() - started,
            dynamicImportMs: importMs,
            runtimeInitMs: initializedMs,
            assemblyMs: 0,
          },
          stopLoopProbe(loop),
          result,
        );
      }
    },
  });
}
