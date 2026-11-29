import {
  APP_SERVICE_KEYS,
  type AppStartupComponentState,
  type AppStartupPhase,
  type AppStartupService,
  type AppStartupSnapshot,
  type AppLoggingService,
} from '@ai-todo/contracts';
import type { Plugin } from '@ai-todo/kernel';
import { redactSensitiveText } from './logging.js';

type StartupListener = (snapshot: AppStartupSnapshot) => void;

export interface StartupStateOptions {
  readonly processStartedAt?: number;
  readonly now?: () => number;
  readonly logger?: Pick<AppLoggingService, 'info' | 'warn' | 'error'>;
  readonly onSnapshot?: (snapshot: AppStartupSnapshot) => void;
}

export class StartupStateService implements AppStartupService {
  private core: AppStartupComponentState;
  private ai: AppStartupComponentState;
  private readonly listeners = new Set<StartupListener>();
  private readonly processStart: number;
  private readonly now: () => number;
  private readonly logger?: Pick<AppLoggingService, 'info' | 'warn' | 'error'>;
  private readonly onSnapshot?: (snapshot: AppStartupSnapshot) => void;
  private aiRetryInFlight = false;

  constructor(options: StartupStateOptions = {}) {
    this.now = options.now ?? Date.now;
    this.processStart = options.processStartedAt ?? this.now();
    this.logger = options.logger;
    this.onSnapshot = options.onSnapshot;
    this.core = this.fresh('boot');
    this.ai = this.fresh('boot');
  }

  setCorePhase(phase: AppStartupPhase): void {
    const now = this.now();
    this.core = { ...this.core, phase, startedAt: now };
    this.emit();
  }

  markCoreReady(): void {
    const now = this.now();
    this.core = {
      status: 'ready',
      phase: 'core-ready',
      startedAt: this.core.startedAt,
      statusAt: now,
    };
    this.logger?.info(`startup: core ready in ${now - this.processStart}ms`);
    this.emit();
  }

  markCoreFailed(message: string): void {
    const now = this.now();
    this.core = {
      status: 'failed',
      phase: this.core.phase,
      startedAt: this.core.startedAt,
      statusAt: now,
      errorMessage: redactSensitiveText(message).slice(0, 200),
    };
    this.logger?.error(`startup: core failed: ${this.core.errorMessage}`);
    this.emit();
  }

  setAiPhase(phase: AppStartupPhase): void {
    const now = this.now();
    this.ai = { ...this.ai, phase, startedAt: now };
    this.emit();
  }

  markAiReady(): void {
    const now = this.now();
    this.ai = {
      status: 'ready',
      phase: 'ai-ready',
      startedAt: this.ai.startedAt,
      statusAt: now,
    };
    this.logger?.info(`startup: ai ready (local Pi SDK ready) in ${now - this.processStart}ms`);
    this.emit();
  }

  markAiFailed(message: string): void {
    const now = this.now();
    this.ai = {
      status: 'failed',
      phase: 'ai-failed',
      startedAt: this.ai.startedAt,
      statusAt: now,
      errorMessage: redactSensitiveText(message).slice(0, 200),
    };
    this.logger?.warn(
      `startup: ai failed (local Pi SDK initialization): ${this.ai.errorMessage}`,
    );
    this.emit();
  }

  tryStartAiRetry(): boolean {
    if (this.aiRetryInFlight || this.ai.status !== 'failed') return false;
    this.aiRetryInFlight = true;
    const now = this.now();
    this.ai = {
      status: 'loading',
      phase: 'ai-loading',
      startedAt: this.ai.startedAt,
      statusAt: now,
    };
    this.logger?.info(`startup: ai retry requested @ ${now - this.processStart}ms`);
    this.emit();
    return true;
  }

  finishAiRetry(): void {
    this.aiRetryInFlight = false;
  }

  snapshot(): AppStartupSnapshot {
    return {
      core: { ...this.core },
      ai: { ...this.ai },
      elapsedMs: this.now() - this.processStart,
    };
  }

  subscribe(listener: StartupListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.listeners.clear();
  }

  private fresh(phase: AppStartupPhase): AppStartupComponentState {
    const now = this.now();
    return {
      status: 'pending',
      phase,
      startedAt: now,
      statusAt: now,
    };
  }

  private emit(): void {
    const snapshot = this.snapshot();
    try {
      this.onSnapshot?.(snapshot);
    } catch (error) {
      this.logger?.warn(`startup emit failed: ${String(error)}`);
    }
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch (error) {
        this.logger?.warn(`startup listener failed: ${String(error)}`);
      }
    }
  }
}

export interface StartupStatePluginOptions {
  readonly processStartedAt?: number;
  readonly onSnapshot?: (snapshot: AppStartupSnapshot) => void;
}

export function createStartupStatePlugin(
  options: StartupStatePluginOptions = {},
): Plugin<unknown> {
  return {
    name: 'platform-startup',
    apply(ctx) {
      const logger = ctx.get(APP_SERVICE_KEYS.logging);
      if (!logger) throw new Error('app.logging is unavailable');
      const service = new StartupStateService({
        ...(options.processStartedAt === undefined
          ? {}
          : { processStartedAt: options.processStartedAt }),
        logger,
        ...(options.onSnapshot ? { onSnapshot: options.onSnapshot } : {}),
      });
      ctx.provide(APP_SERVICE_KEYS.startup, service);
      return () => service.dispose();
    },
  };
}
