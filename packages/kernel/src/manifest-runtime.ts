import type { Context, Fiber, Plugin } from '@deepseek-ai/cordis';
import { redactPluginError, type RedactedPluginError } from './diagnostics.js';
import {
  preparePluginManifest,
  type NormalizedPluginManifestEntry,
  type PluginManifest,
  type PluginShutdownPolicy,
  type PluginTier,
} from './manifest.js';

declare module '@deepseek-ai/cordis' {
  interface Context {
    shutdown: PluginShutdownContext;
  }
}

export interface PluginShutdownContext {
  readonly pluginId: string;
  readonly policy: PluginShutdownPolicy;
  readonly signal: AbortSignal;
}

export type PluginActivationState =
  | 'pending'
  | 'loading'
  | 'active'
  | 'degraded'
  | 'blocked'
  | 'failed'
  | 'stopping'
  | 'disposed';

export type StartupProjectionState =
  | 'starting'
  | 'core-ready'
  | 'ready'
  | 'degraded'
  | 'failed'
  | 'stopped';

export interface PluginRuntimeSnapshot {
  readonly id: string;
  readonly tier: PluginTier;
  readonly state: PluginActivationState;
  readonly requiredServices: readonly string[];
  readonly optionalServices: readonly string[];
  readonly provides: readonly string[];
  readonly shutdown: PluginShutdownPolicy;
  readonly missingServices: readonly string[];
  readonly error?: RedactedPluginError;
}

export interface StartupProjection {
  readonly state: StartupProjectionState;
  readonly plugins: readonly PluginRuntimeSnapshot[];
}

export interface ManifestDiagnostics extends StartupProjection {
  readonly generatedAt: string;
}

export interface PluginManifestRuntime {
  readonly startup: StartupProjection;
  retry(id?: string): Promise<StartupProjection>;
  updateConfig(id: string, config: unknown): Promise<StartupProjection>;
  restart(id: string): Promise<StartupProjection>;
  diagnostics(): ManifestDiagnostics;
  dispose(): Promise<void>;
}

export class UnknownPluginRuntimeError extends Error {
  readonly code = 'UNKNOWN_PLUGIN_RUNTIME';

  constructor(readonly pluginId: string) {
    super(`Plugin "${pluginId}" is not part of the active manifest.`);
    this.name = 'UnknownPluginRuntimeError';
  }
}

interface RuntimeRecord {
  readonly entry: NormalizedPluginManifestEntry;
  readonly shutdownController: AbortController;
  state: PluginActivationState;
  currentConfig: unknown;
  missingServices: string[];
  error?: RedactedPluginError;
  fiber?: Fiber;
}

class PluginManifestRuntimeImpl implements PluginManifestRuntime {
  private readonly records: RuntimeRecord[];
  private projectionState: StartupProjectionState = 'starting';
  private disposePromise: Promise<void> | undefined;

  constructor(
    private readonly ctx: Context,
    entries: readonly NormalizedPluginManifestEntry[],
  ) {
    this.records = entries.map(entry => ({
      entry,
      shutdownController: new AbortController(),
      state: 'pending',
      currentConfig: entry.config,
      missingServices: [],
    }));
  }

  get startup(): StartupProjection {
    return this.project();
  }

  async start(): Promise<StartupProjection> {
    for (const record of this.records.filter(record => record.entry.tier === 'core')) {
      await this.activate(record);
    }
    this.projectionState = this.coreFailed() ? 'failed' : 'core-ready';

    for (const record of this.records.filter(record => record.entry.tier === 'optional')) {
      await this.activate(record);
    }
    this.refreshProjectionState();
    return this.project();
  }

  async retry(id?: string): Promise<StartupProjection> {
    if (this.projectionState === 'stopped') return this.project();
    const targets = id
      ? this.records.filter(record => record.entry.id === id)
      : this.records.filter(record => (
          record.state === 'blocked' ||
          record.state === 'failed' ||
          record.state === 'pending'
        ));
    if (id && !targets.length) throw new UnknownPluginRuntimeError(id);

    for (const record of targets) {
      await this.activate(record);
    }

    let activated = true;
    while (activated) {
      activated = false;
      for (const record of this.records) {
        if (record.state !== 'blocked') continue;
        if (record.missingServices.some(service => !this.ctx.get(service, true))) continue;
        const state = await this.activate(record);
        activated = activated || state === 'active' || state === 'degraded';
      }
    }

    this.refreshProjectionState();
    return this.project();
  }

  async updateConfig(id: string, config: unknown): Promise<StartupProjection> {
    const record = this.requireRecord(id);
    record.currentConfig = config;
    await this.reconfigure(record, candidate => candidate.update(config));
    return this.project();
  }

  async restart(id: string): Promise<StartupProjection> {
    const record = this.requireRecord(id);
    await this.reconfigure(record, candidate => candidate.restart());
    return this.project();
  }

  diagnostics(): ManifestDiagnostics {
    return {
      ...this.project(),
      generatedAt: new Date().toISOString(),
    };
  }

  dispose(): Promise<void> {
    this.disposePromise ??= (async () => {
      for (const record of [...this.records].reverse()) {
        record.state = 'stopping';
        record.shutdownController.abort(this.shutdownContext(record));
        await record.fiber?.dispose();
        record.fiber = undefined;
        record.state = 'disposed';
      }
      this.projectionState = 'stopped';
    })();
    return this.disposePromise;
  }

  private requireRecord(id: string): RuntimeRecord {
    const record = this.records.find(candidate => candidate.entry.id === id);
    if (!record) throw new UnknownPluginRuntimeError(id);
    return record;
  }

  private async reconfigure(
    record: RuntimeRecord,
    operation: (fiber: Fiber) => Promise<void> | void,
  ): Promise<void> {
    if (this.projectionState === 'stopped') return;
    record.error = undefined;
    record.missingServices = this.missingRequired(record);
    if (record.missingServices.length) {
      await record.fiber?.dispose();
      record.fiber = undefined;
      record.state = 'blocked';
      this.refreshProjectionState();
      return;
    }

    if (!record.fiber) {
      await this.activate(record);
      this.refreshProjectionState();
      return;
    }

    record.state = 'loading';
    try {
      await operation(record.fiber);
      record.missingServices = record.entry.optionalServices.filter(
        service => !this.ctx.get(service, true),
      );
      record.state = record.missingServices.length ? 'degraded' : 'active';
    } catch (error) {
      record.state = 'failed';
      record.error = redactPluginError(error);
      await record.fiber.dispose().catch(() => undefined);
      record.fiber = undefined;
    }
    this.refreshProjectionState();
  }

  private async activate(record: RuntimeRecord): Promise<PluginActivationState> {
    if (record.state === 'active' || record.state === 'degraded') return record.state;
    if (record.state === 'disposed' || record.state === 'stopping') return record.state;
    if (record.fiber) {
      await record.fiber.dispose();
      record.fiber = undefined;
    }

    record.error = undefined;
    record.missingServices = this.missingRequired(record);
    if (record.missingServices.length) {
      record.state = 'blocked';
      return record.state;
    }

    record.state = 'loading';
    let fiber: Fiber | undefined;
    try {
      const wrapped = this.wrapPlugin(record);
      fiber = this.ctx
        .extend({ shutdown: this.shutdownContext(record) })
        .plugin(wrapped, record.currentConfig as never);
      record.fiber = fiber;
      await fiber;

      const missingProvides = record.entry.provides.filter(
        service => !this.ctx.get(service, true),
      );
      if (missingProvides.length) {
        throw new Error(`Plugin did not provide: ${missingProvides.join(', ')}`);
      }

      record.missingServices = record.entry.optionalServices.filter(
        service => !this.ctx.get(service, true),
      );
      record.state = record.missingServices.length ? 'degraded' : 'active';
    } catch (error) {
      record.state = 'failed';
      record.missingServices = [];
      record.error = redactPluginError(error);
      await fiber?.dispose().catch(() => undefined);
      record.fiber = undefined;
    }
    return record.state;
  }

  private wrapPlugin(record: RuntimeRecord): Plugin<unknown> {
    return {
      name: record.entry.id,
      inject: [...record.entry.requiredServices],
      apply: (ctx: Context, config: unknown) => {
        const inner = ctx.plugin(record.entry.plugin, config as never);
        return (async () => {
          await inner;
          return () => inner.dispose();
        })();
      },
    };
  }

  private shutdownContext(record: RuntimeRecord): PluginShutdownContext {
    return {
      pluginId: record.entry.id,
      policy: record.entry.shutdown,
      signal: record.shutdownController.signal,
    };
  }

  private missingRequired(record: RuntimeRecord): string[] {
    return record.entry.requiredServices.filter(
      service => !this.ctx.get(service, true),
    );
  }

  private coreFailed(): boolean {
    return this.records.some(record => (
      record.entry.tier === 'core' &&
      (record.state === 'failed' || record.state === 'blocked')
    ));
  }

  private optionalFailed(): boolean {
    return this.records.some(record => (
      record.entry.tier === 'optional' &&
      (record.state === 'failed' || record.state === 'blocked')
    ));
  }

  private refreshProjectionState(): void {
    this.projectionState = this.coreFailed()
      ? 'failed'
      : this.optionalFailed() ? 'degraded' : 'ready';
  }

  private project(): StartupProjection {
    return {
      state: this.projectionState,
      plugins: this.records.map(record => ({
        id: record.entry.id,
        tier: record.entry.tier,
        state: record.state,
        requiredServices: record.entry.requiredServices,
        optionalServices: record.entry.optionalServices,
        provides: record.entry.provides,
        shutdown: record.entry.shutdown,
        missingServices: this.missingRequired(record),
        ...(record.error ? { error: record.error } : {}),
      })),
    };
  }
}

export async function startPluginManifest(
  ctx: Context,
  manifest: PluginManifest,
): Promise<PluginManifestRuntime> {
  const entries = preparePluginManifest(manifest);
  const runtime = new PluginManifestRuntimeImpl(ctx, entries);
  await runtime.start();
  return runtime;
}
