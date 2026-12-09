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
        const runtime = await module.createSdkRuntime(deps, {
          systemPrompt: conversationId => {
            const conversation = deps.conversations.get(conversationId);
            if (!conversation?.todoId || !conversation.documentFileName) return '';
            const task = deps.repo.get(conversation.todoId as never);
            return [
              '## Detached document binding',
              'This conversation is permanently bound to one document editor window.',
              `- Task: ${task?.title ?? conversation.todoId} (${conversation.todoId})`,
              `- Document: ${conversation.documentFileName}`,
              `- Document kind: ${conversation.documentKind ?? 'unknown'}`,
              'Treat that exact document as the current context even if another window changes the global focus.',
              'Do not silently retarget document operations to another task or file; ask first if the user explicitly wants different targets.',
            ].join('\n');
          },
        });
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
