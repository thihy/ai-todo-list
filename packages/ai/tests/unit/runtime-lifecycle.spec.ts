import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_SERVICE_KEYS } from '@ai-todo/contracts';
import { createApplicationRuntime } from '@ai-todo/kernel';
import {
  AIRuntimeNotReadyError,
  createAIRuntimeLifecycle,
  type AIRuntimePhase,
} from '../../src/runtime-lifecycle';

interface FakeRuntime {
  readonly generation: number;
  dispose(): Promise<void>;
}

const applications: Array<Awaited<ReturnType<typeof createApplicationRuntime>>> = [];

afterEach(async () => {
  await Promise.all(applications.splice(0).map(app => app.dispose()));
});

describe('AI runtime lifecycle', () => {
  it('starts once, exposes the ready runtime synchronously and disposes it', async () => {
    const application = await createApplicationRuntime();
    applications.push(application);
    let generation = 0;
    const createRuntime = vi.fn(async (): Promise<FakeRuntime> => ({
      generation: ++generation,
      dispose: vi.fn(async () => undefined),
    }));
    const phases: AIRuntimePhase[] = [];
    const lifecycle = createAIRuntimeLifecycle(application.ctx, {
      createRuntime,
      getDeps: () => ({}),
      onPhaseChange: phase => phases.push(phase),
    });

    expect(lifecycle.current()).toBeNull();
    expect(() => lifecycle.require()).toThrow(AIRuntimeNotReadyError);
    await expect(lifecycle.start()).resolves.toBe(true);
    await expect(lifecycle.start()).resolves.toBe(true);

    expect(createRuntime).toHaveBeenCalledOnce();
    expect(lifecycle.phase).toBe('ready');
    expect(lifecycle.require()).toMatchObject({ generation: 1 });
    expect(application.ctx.get(APP_SERVICE_KEYS.aiRuntime)).toBe(lifecycle);
    expect(phases).toEqual(['starting', 'ready']);

    const runtime = lifecycle.require();
    await lifecycle.dispose();
    expect(runtime.dispose).toHaveBeenCalledOnce();
    expect(lifecycle.current()).toBeNull();
    expect(lifecycle.phase).toBe('disposed');
    expect(application.ctx.get(APP_SERVICE_KEYS.aiRuntime)).toBeUndefined();
  });

  it('restarts the plugin fiber with a fresh runtime after failure', async () => {
    const application = await createApplicationRuntime();
    applications.push(application);
    let generation = 0;
    const createRuntime = vi.fn(async (): Promise<FakeRuntime> => {
      generation++;
      if (generation === 1) throw new Error('missing persona');
      return {
        generation,
        dispose: vi.fn(async () => undefined),
      };
    });
    const lifecycle = createAIRuntimeLifecycle(application.ctx, {
      createRuntime,
      getDeps: () => ({}),
    });

    await expect(lifecycle.start()).resolves.toBe(false);
    expect(lifecycle.phase).toBe('failed');
    expect(lifecycle.error).toContain('missing persona');

    await expect(lifecycle.restart()).resolves.toBe(true);
    expect(createRuntime).toHaveBeenCalledTimes(2);
    expect(lifecycle.phase).toBe('ready');
    expect(lifecycle.error).toBeUndefined();
    expect(lifecycle.require()).toMatchObject({ generation: 2 });
  });

  it('disposes the previous runtime before a restart activates a replacement', async () => {
    const application = await createApplicationRuntime();
    applications.push(application);
    const order: string[] = [];
    let generation = 0;
    const lifecycle = createAIRuntimeLifecycle(application.ctx, {
      createRuntime: async (): Promise<FakeRuntime> => {
        const current = ++generation;
        order.push(`create:${current}`);
        return {
          generation: current,
          dispose: async () => { order.push(`dispose:${current}`); },
        };
      },
      getDeps: () => ({}),
    });

    await lifecycle.start();
    await lifecycle.restart();

    expect(order).toEqual(['create:1', 'dispose:1', 'create:2']);
    expect(lifecycle.require()).toMatchObject({ generation: 2 });
  });
});
