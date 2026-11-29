import { join } from 'node:path';
import {
  APP_SERVICE_KEYS,
  type AppSettingsService,
  type AppStartupService,
  type Automation,
  type AutomationInput,
  type AutomationRun,
  type AutomationSchedulerService,
  type AutomationSnapshot,
} from '@ai-todo/contracts';
import type { ContributionDisposer, Plugin } from '@ai-todo/kernel';
import {
  AutomationScheduler,
  type ExecutionResult,
} from './scheduler.js';

export {
  AutomationScheduler,
  nextRun,
  scheduleExpression,
  validateAutomation,
  type ExecutionResult,
} from './scheduler.js';

export interface AutomationPluginOptions {
  execute(
    automation: Automation,
    reportConversation: (conversationId: string) => void,
  ): Promise<ExecutionResult>;
  installIpc(service: AutomationSchedulerService): ContributionDisposer;
  recoverRuns?(snapshot: AutomationSnapshot): void;
  onChanged?(): void;
  onError?(error: unknown): void;
  now?(): number;
}

class AutomationService implements AutomationSchedulerService {
  constructor(
    readonly scheduler: AutomationScheduler | undefined,
    readonly error: string | undefined,
  ) {}

  get available(): boolean {
    return this.scheduler !== undefined;
  }

  snapshot(): AutomationSnapshot {
    return this.requireScheduler().snapshot();
  }

  save(input: AutomationInput, id?: string): Automation {
    return this.requireScheduler().save(input, id);
  }

  remove(id: string): void {
    this.requireScheduler().remove(id);
  }

  startRun(id: string): AutomationRun {
    return this.requireScheduler().startRun(id);
  }

  private requireScheduler(): AutomationScheduler {
    if (!this.scheduler) throw new Error(this.error);
    return this.scheduler;
  }
}

export function createAutomationPlugin(
  options: AutomationPluginOptions,
): Plugin<unknown> {
  return {
    name: 'optional-automation',
    inject: [APP_SERVICE_KEYS.settings, APP_SERVICE_KEYS.startup],
    apply(ctx) {
      const settings = ctx.get(APP_SERVICE_KEYS.settings) as
        | AppSettingsService
        | undefined;
      const startup = ctx.get(APP_SERVICE_KEYS.startup) as
        | AppStartupService
        | undefined;
      if (!settings) throw new Error('app.settings is unavailable');
      if (!startup) throw new Error('app.startup is unavailable');

      return (async () => {
        let scheduler: AutomationScheduler | undefined;
        let loadError: string | undefined;
        try {
          scheduler = new AutomationScheduler(
            join(settings.getDataDir(), 'ai-automations.json'),
            options.execute,
            () => startup.snapshot().ai.status === 'ready',
            options.onError ?? (() => undefined),
            options.now ?? Date.now,
            options.onChanged,
          );
          options.recoverRuns?.(scheduler.snapshot());
        } catch (error) {
          loadError = `自动化数据无法加载：${
            error instanceof Error ? error.message : String(error)
          }`;
          options.onError?.(error);
        }

        const service = new AutomationService(scheduler, loadError);
        ctx.provide(APP_SERVICE_KEYS.automationScheduler, service);
        let disposeIpc: ContributionDisposer;
        try {
          disposeIpc = ctx.effect(
            () => options.installIpc(service),
            'automation ipc',
          );
        } catch (error) {
          scheduler?.stop();
          throw error;
        }

        scheduler?.start();
        return async () => {
          scheduler?.stop();
          await disposeIpc();
        };
      })();
    },
  };
}
