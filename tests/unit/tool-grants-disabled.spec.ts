import { expect, it, vi } from 'vitest';
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
vi.mock('electron', () => ({ app: { getPath: () => '.' }, BrowserWindow: { getAllWindows: () => [] }, dialog: {} }));
vi.mock('../../packages/desktop/app/main/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../../packages/desktop/app/main/ipc/router', async importOriginal => {
  const actual = await importOriginal<typeof routerModule>();
  return {
    ...actual,
    register: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn),
    registerHandlers: (
      contributions: Array<{ id: string; value: (...args: unknown[]) => unknown }>,
    ) => {
      for (const contribution of contributions) {
        handlers.set(contribution.id, contribution.value);
      }
      return async () => {
        for (const contribution of contributions) handlers.delete(contribution.id);
      };
    },
  };
});
import {
  bindAiDeps,
  registerAiHandlers,
  type HandlerDeps,
} from '../../packages/desktop/app/main/ipc/ai-handlers';
import type { AIService } from '../../packages/desktop/app/main/ai/types';
import type * as routerModule from '../../packages/desktop/app/main/ipc/router';

it.each(['ai.userApproval.grantAlways', 'ai.userApproval.grantSession'])('rejects stale clients invoking %s', async channel => {
  registerAiHandlers({} as AIService);
  const result = await handlers.get(channel)!(null, { reqId: 'pending', toolName: 'pwsh', conversationId: 'conversation' });
  expect(result).toMatchObject({ ok: false, code: 'tool_grants_disabled' });
});

it('history observes the current runtime without starting AI', async () => {
  const start = vi.fn(async () => false);
  const restart = vi.fn(async () => false);
  const runtimeHost = {
    phase: 'idle',
    current: vi.fn(() => null),
    require: vi.fn(),
    start,
    restart,
    dispose: vi.fn(async () => {}),
  };
  registerAiHandlers({} as AIService);
  bindAiDeps({ runtimeHost } as unknown as HandlerDeps);

  const result = await handlers.get('ai.conversation.history')!(null, { id: 'conversation' });

  expect(result).toMatchObject({ ok: false, code: 'ai_not_ready' });
  expect(runtimeHost.current).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
  expect(restart).not.toHaveBeenCalled();
});
