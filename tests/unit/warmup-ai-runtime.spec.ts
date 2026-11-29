import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_SERVICE_KEYS, type AIRuntimeLifecycleService } from '@ai-todo/contracts';
import { createApplicationRuntime } from '@ai-todo/kernel';
import type { AIRuntime, AIRuntimeDeps } from '../../packages/desktop/app/main/ai/runtime';
import {
  createAIRuntimeHost,
  type AIRuntimeHost,
} from '../../packages/desktop/app/main/ai/runtime-host';

const factory = vi.hoisted(() => vi.fn());
vi.mock('../../packages/desktop/app/main/ai/sdk-runtime', () => ({ createSdkRuntime: factory }));
vi.mock('../../packages/desktop/app/main/ai/boot-probe', () => ({
  startLoopProbe: vi.fn(() => 0),
  stopLoopProbe: vi.fn(() => 0),
  logBootDone: vi.fn(),
}));

const deps = {} as AIRuntimeDeps;
const applications: Array<Awaited<ReturnType<typeof createApplicationRuntime>>> = [];
const hosts: AIRuntimeHost[] = [];

function makeRuntime(dispose = vi.fn(async () => {})): AIRuntime {
  return { dispose } as unknown as AIRuntime;
}

async function createHost(): Promise<AIRuntimeHost> {
  const application = await createApplicationRuntime();
  applications.push(application);
  const host = createAIRuntimeHost(application.ctx, () => deps);
  hosts.push(host);
  return host;
}

beforeEach(() => {
  factory.mockReset();
});

afterEach(async () => {
  await Promise.all(hosts.splice(0).map(host => host.dispose()));
  await Promise.all(applications.splice(0).map(application => application.dispose()));
});

describe('native runtime lifecycle host', () => {
  it('shares one native initialization and publishes the ready service', async () => {
    let resolveRuntime!: (runtime: AIRuntime) => void;
    factory.mockImplementation(() => new Promise<AIRuntime>(resolve => {
      resolveRuntime = resolve;
    }));
    const host = await createHost();
    const application = applications.at(-1)!;

    expect(host.current()).toBeNull();
    const firstStart = host.start();
    const secondStart = host.start();
    expect(host.current()).toBeNull();
    await vi.waitFor(() => expect(factory).toHaveBeenCalledOnce());

    const runtime = makeRuntime();
    resolveRuntime(runtime);

    await expect(firstStart).resolves.toBe(true);
    await expect(secondStart).resolves.toBe(true);
    expect(host.current()).toBe(runtime);
    expect(factory).toHaveBeenCalledOnce();

    const service = application.ctx.get(APP_SERVICE_KEYS.aiRuntime);
    expect(service).toBe(host);
    expect((service as AIRuntimeLifecycleService).require()).toBe(runtime);
  });

  it('restarts the failed fiber and clears the previous error', async () => {
    factory.mockRejectedValueOnce(new Error('missing persona'));
    const host = await createHost();

    await expect(host.start()).resolves.toBe(false);
    expect(host.current()).toBeNull();
    expect(host.phase).toBe('failed');
    expect(host.error).toContain('missing persona');

    const runtime = makeRuntime();
    factory.mockResolvedValueOnce(runtime);
    await expect(host.restart()).resolves.toBe(true);

    expect(host.current()).toBe(runtime);
    expect(host.phase).toBe('ready');
    expect(host.error).toBeUndefined();
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('disposes an old in-flight initialization before the replacement becomes current', async () => {
    let resolveOld!: (runtime: AIRuntime) => void;
    factory.mockImplementationOnce(() => new Promise<AIRuntime>(resolve => {
      resolveOld = resolve;
    }));
    const host = await createHost();
    const oldDispose = vi.fn(async () => {});
    const old = makeRuntime(oldDispose);
    const current = makeRuntime();
    factory.mockResolvedValueOnce(current);

    const firstStart = host.start();
    await vi.waitFor(() => expect(factory).toHaveBeenCalledOnce());
    const restart = host.restart();

    resolveOld(old);

    await expect(firstStart).resolves.toBe(true);
    await expect(restart).resolves.toBe(true);
    expect(oldDispose).toHaveBeenCalledOnce();
    expect(host.current()).toBe(current);
    expect(factory).toHaveBeenCalledTimes(2);
  });
});
