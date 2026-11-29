import {
  startPluginManifest,
  type Context,
  type Plugin,
  type PluginManifestRuntime,
} from '@ai-todo/kernel';
import {
  APP_SERVICE_KEYS,
  type AIRuntimeLifecycleService,
  type AIRuntimePhase,
} from '@ai-todo/contracts';

export type { AIRuntimePhase } from '@ai-todo/contracts';

export interface DisposableAIRuntime {
  dispose(): Promise<void>;
}

export interface AIRuntimeLifecycleSnapshot<Runtime> {
  readonly phase: AIRuntimePhase;
  readonly error?: string;
  current(): Runtime | null;
  require(): Runtime;
}

export interface AIRuntimeLifecycleOptions<Deps, Runtime extends DisposableAIRuntime> {
  readonly createRuntime: (deps: Deps) => Promise<Runtime>;
  readonly getDeps: () => Deps;
  readonly onPhaseChange?: (
    phase: AIRuntimePhase,
    details: { error?: string },
  ) => void;
  readonly onReady?: (runtime: Runtime) => void;
}

export interface AIRuntimeLifecycle<Runtime extends DisposableAIRuntime>
  extends AIRuntimeLifecycleSnapshot<Runtime>,
    AIRuntimeLifecycleService<Runtime> {}

export class AIRuntimeNotReadyError extends Error {
  readonly code = 'AI_RUNTIME_NOT_READY';

  constructor(readonly phase: AIRuntimePhase) {
    super(`AI runtime is not ready (phase=${phase}).`);
    this.name = 'AIRuntimeNotReadyError';
  }
}

const AI_RUNTIME_PLUGIN_ID = 'ai-runtime';

class AIRuntimeLifecycleImpl<Deps, Runtime extends DisposableAIRuntime>
implements AIRuntimeLifecycle<Runtime> {
  private currentPhase: AIRuntimePhase = 'idle';
  private runtime: Runtime | null = null;
  private loadError: string | undefined;
  private manifest: PluginManifestRuntime | undefined;
  private tail: Promise<void> = Promise.resolve();
  private disposePromise: Promise<void> | undefined;

  constructor(
    private readonly ctx: Context,
    private readonly options: AIRuntimeLifecycleOptions<Deps, Runtime>,
  ) {}

  get error(): string | undefined {
    return this.loadError;
  }

  get phase(): AIRuntimePhase {
    return this.currentPhase;
  }

  current(): Runtime | null {
    return this.runtime;
  }

  require(): Runtime {
    if (!this.runtime || this.currentPhase !== 'ready') {
      throw new AIRuntimeNotReadyError(this.currentPhase);
    }
    return this.runtime;
  }

  start(): Promise<boolean> {
    return this.serialize(async () => {
      if (this.runtime && this.currentPhase === 'ready') return true;
      if (this.manifest) {
        await this.manifest.restart(AI_RUNTIME_PLUGIN_ID);
        return this.runtime !== null;
      }

      this.manifest = await startPluginManifest(this.ctx, {
        plugins: [{
          id: AI_RUNTIME_PLUGIN_ID,
          tier: 'optional',
          plugin: this.plugin(),
          provides: [APP_SERVICE_KEYS.aiRuntime],
          shutdown: 'cancel',
        }],
      });
      return this.runtime !== null;
    });
  }

  restart(): Promise<boolean> {
    return this.serialize(async () => {
      if (this.disposePromise) {
        throw new Error('AI runtime lifecycle is already disposed.');
      }
      if (!this.manifest) {
        this.manifest = await startPluginManifest(this.ctx, {
          plugins: [{
            id: AI_RUNTIME_PLUGIN_ID,
            tier: 'optional',
            plugin: this.plugin(),
            provides: [APP_SERVICE_KEYS.aiRuntime],
            shutdown: 'cancel',
          }],
        });
      } else {
        await this.manifest.restart(AI_RUNTIME_PLUGIN_ID);
      }
      return this.runtime !== null;
    });
  }

  dispose(): Promise<void> {
    this.disposePromise ??= this.serialize(async () => {
      this.setPhase('stopping');
      await this.manifest?.dispose();
      this.manifest = undefined;
      if (this.runtime) {
        await this.runtime.dispose();
        this.runtime = null;
      }
      this.setPhase('disposed');
    });
    return this.disposePromise;
  }

  private plugin(): Plugin<unknown> {
    return {
      name: AI_RUNTIME_PLUGIN_ID,
      apply: (ctx: Context) => {
        let disposed = false;
        return (async () => {
          this.loadError = undefined;
          this.setPhase('starting');
          let runtime: Runtime;
          try {
            runtime = await this.options.createRuntime(this.options.getDeps());
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.loadError = message;
            this.setPhase('failed', message);
            throw error;
          }

          if (disposed) {
            await runtime.dispose();
            return;
          }

          this.runtime = runtime;
          this.setPhase('ready');
          ctx.provide(APP_SERVICE_KEYS.aiRuntime, this);
          this.options.onReady?.(runtime);

          return async () => {
            if (disposed) return;
            disposed = true;
            this.setPhase('stopping');
            this.runtime = null;
            await runtime.dispose();
            this.setPhase(this.disposePromise ? 'disposed' : 'idle');
          };
        })();
      },
    };
  }

  private setPhase(phase: AIRuntimePhase, error?: string): void {
    this.currentPhase = phase;
    if (error) this.loadError = error;
    this.options.onPhaseChange?.(phase, error ? { error } : {});
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.tail.then(operation, operation);
    this.tail = pending.then(() => undefined, () => undefined);
    return pending;
  }
}

export function createAIRuntimeLifecycle<
  Deps,
  Runtime extends DisposableAIRuntime,
>(
  ctx: Context,
  options: AIRuntimeLifecycleOptions<Deps, Runtime>,
): AIRuntimeLifecycle<Runtime> {
  return new AIRuntimeLifecycleImpl(ctx, options);
}
