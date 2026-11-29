import {
  Context,
  Service,
  type Fiber,
} from '@deepseek-ai/cordis';
import {
  APP_SERVICE_KEYS,
  type AIRuntimeLifecycleService,
  type AppLoggingService,
  type AppPathsService,
  type AppSettingsService,
  type AppStartupService,
  type ExtensionServiceRegistryService,
  type KernelPhase,
  type KernelService,
} from '@ai-todo/contracts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    'app.kernel': KernelService;
    'app.paths': AppPathsService;
    'app.logging': AppLoggingService;
    'app.settings': AppSettingsService;
    'app.startup': AppStartupService;
    'app.extensions': ExtensionServiceRegistryService;
    'ai.runtime': AIRuntimeLifecycleService;
  }
}

export const CORDIS_VERSION = '4.1.0' as const;

export type ApplicationContext = Context;

class ApplicationKernelService extends Service implements KernelService {
  readonly instanceId: string;
  readonly cordisVersion = CORDIS_VERSION;
  phase: KernelPhase = 'starting';

  constructor(ctx: Context, config: { instanceId: string }) {
    super(ctx, APP_SERVICE_KEYS.kernel);
    this.instanceId = config.instanceId;
  }

  start(): void {
    this.phase = 'running';
  }

  stop(): void {
    this.phase = 'stopping';
  }
}

export class DuplicateApplicationContextError extends Error {
  readonly code = 'DUPLICATE_APPLICATION_CONTEXT';

  constructor() {
    super('An application Cordis context is already active in this process.');
    this.name = 'DuplicateApplicationContextError';
  }
}

export interface ApplicationRuntime {
  readonly ctx: ApplicationContext;
  readonly instanceId: string;
  readonly cordisVersion: typeof CORDIS_VERSION;
  dispose(): Promise<void>;
}

const ACTIVE_OWNER = Symbol.for('@ai-todo/cordis.active-application-owner');

function ownerSlot(): Record<PropertyKey, unknown> {
  return globalThis as unknown as Record<PropertyKey, unknown>;
}

function claimOwner(): object {
  const slot = ownerSlot();
  if (slot[ACTIVE_OWNER] !== undefined) {
    throw new DuplicateApplicationContextError();
  }
  const owner = {};
  slot[ACTIVE_OWNER] = owner;
  return owner;
}

function releaseOwner(owner: object): void {
  const slot = ownerSlot();
  if (slot[ACTIVE_OWNER] === owner) {
    delete slot[ACTIVE_OWNER];
  }
}

function nextInstanceId(): string {
  return `cordis-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function createApplicationRuntime(): Promise<ApplicationRuntime> {
  const owner = claimOwner();
  const ctx = new Context() as ApplicationContext;
  const instanceId = nextInstanceId();
  let kernelFiber: Fiber | undefined;
  let disposePromise: Promise<void> | undefined;

  try {
    kernelFiber = ctx.plugin(ApplicationKernelService, { instanceId });
    await kernelFiber;

    const service: KernelService | undefined = ctx.get(APP_SERVICE_KEYS.kernel);
    if (!service) {
      throw new Error('The application kernel service did not start.');
    }
    (service as ApplicationKernelService).start();

    return {
      ctx,
      instanceId,
      cordisVersion: CORDIS_VERSION,
      dispose(): Promise<void> {
        disposePromise ??= (async () => {
          const runningService = ctx.get(APP_SERVICE_KEYS.kernel);
          (runningService as ApplicationKernelService | undefined)?.stop();
          await kernelFiber?.dispose();
          await ctx.fiber.dispose();
          releaseOwner(owner);
        })();
        return disposePromise;
      },
    };
  } catch (error) {
    await kernelFiber?.dispose().catch(() => undefined);
    await ctx.fiber.dispose().catch(() => undefined);
    releaseOwner(owner);
    throw error;
  }
}
