import { createAutomationPlugin } from '@ai-todo/plugin-automation';
import type {
  AutomationSchedulerService,
} from '@ai-todo/contracts';
import type { Plugin } from '@ai-todo/kernel';
import { broadcastDataChanged } from '../ipc/broadcast';
import {
  collectIpcHandlerContributions,
  failResult,
  okResult,
  register,
  registerHandlers,
} from '../ipc/router';
import type { ConversationStore } from '../files/conversation-store';
import { logger } from '../logger';

function installAutomationIpc(
  service: AutomationSchedulerService,
) {
  const contributions = collectIpcHandlerContributions(() => {
    const unavailable = () =>
      failResult(
        'automation_unavailable',
        service.error ?? '自动化服务不可用',
      );

    register('automation.list', () =>
      service.available ? okResult(service.snapshot()) : unavailable(),
    );
    register('automation.save', (_event, req) =>
      service.available
        ? okResult(service.save(req?.input, req?.id))
        : unavailable(),
    );
    register('automation.remove', (_event, req) => {
      if (!service.available) return unavailable();
      service.remove(req?.id);
      return okResult(undefined);
    });
    register('automation.run', (_event, req) =>
      service.available
        ? okResult(service.startRun(req?.id))
        : unavailable(),
    );
  });
  return registerHandlers(contributions);
}

export function createAutomationRuntimePlugin(
  conversations: ConversationStore,
): Plugin<unknown> {
  return createAutomationPlugin({
    async execute(item, reportConversation) {
      const conversation = conversations.create({
        title: `自动化 · ${item.name}`,
        automationId: item.id,
      });
      reportConversation(conversation.id);
      if (
        !conversations.setPermissionPreset(
          conversation.id,
          item.permissionPreset ?? 'auto',
        )
      ) {
        throw new Error('无法应用自动化权限预设');
      }
      broadcastDataChanged('conversations');

      // Lazy import keeps AI boot out of the core startup path.
      const { askAi } = await import('../ipc/ai-handlers');
      try {
        const result = await askAi(
          {
            conversationId: conversation.id,
            prompt: item.prompt,
            intent: 'chat',
          },
          { automation: true },
        );
        if (!result.ok) throw new Error(result.message);
        return {
          conversationId: conversation.id,
          content: result.data.content ?? '',
        };
      } finally {
        broadcastDataChanged('conversations');
      }
    },
    installIpc: installAutomationIpc,
    recoverRuns(snapshot) {
      for (const run of snapshot.runs) {
        if (run.conversationId) {
          conversations.associateAutomation(run.conversationId, run.automationId);
        }
      }
    },
    onChanged() {
      broadcastDataChanged('automations');
    },
    onError(error) {
      logger.error(`automation: ${String(error)}`);
    },
  });
}
