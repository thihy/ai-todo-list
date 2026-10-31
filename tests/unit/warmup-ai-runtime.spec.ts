import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIRuntime, AIRuntimeDeps } from '../../src/main/ai/runtime';
const factory = vi.hoisted(() => vi.fn());
vi.mock('../../src/main/ai/sdk-runtime', () => ({ createSdkRuntime: factory }));
import { getAIRuntime, peekAIRuntime, warmupAIRuntime, resetAIRuntimeForRetry, AIBootFailedError } from '../../src/main/ai/runtime';
const deps = {} as AIRuntimeDeps;
const makeRuntime = () => ({ dispose: vi.fn(async () => {}) }) as unknown as AIRuntime;
beforeEach(async () => { await resetAIRuntimeForRetry(); factory.mockReset(); });
describe('native runtime startup', () => {
  it('shares one native initialization and exposes only the resolved runtime', async () => {
    let resolve!: (value: AIRuntime) => void;
    factory.mockImplementation(() => new Promise<AIRuntime>(done => { resolve = done; }));
    expect(peekAIRuntime()).toBeNull();
    const one = getAIRuntime(deps), two = getAIRuntime(deps);
    expect(one).toBe(two); expect(peekAIRuntime()).toBeNull();
    await vi.waitFor(() => expect(factory).toHaveBeenCalledOnce());
    const runtime = makeRuntime(); resolve(runtime);
    expect(await warmupAIRuntime(deps)).toBe(runtime);
    expect(await one).toBe(runtime); expect(peekAIRuntime()).toBe(runtime);
  });
  it('reports failed initialization and allows a later retry', async () => {
    factory.mockRejectedValueOnce(new Error('missing persona'));
    await expect(warmupAIRuntime(deps)).rejects.toBeInstanceOf(AIBootFailedError);
    expect(peekAIRuntime()).toBeNull();
    const runtime = makeRuntime(); factory.mockResolvedValueOnce(runtime);
    expect(await warmupAIRuntime(deps)).toBe(runtime);
  });
  it('disposes an old in-flight initialization without overwriting a newer one', async () => {
    let resolveOld!: (value: AIRuntime) => void;
    factory.mockImplementationOnce(() => new Promise<AIRuntime>(done => { resolveOld = done; }));
    const old = getAIRuntime(deps);
    await vi.waitFor(() => expect(factory).toHaveBeenCalledOnce());
    const reset = resetAIRuntimeForRetry();
    const current = makeRuntime(); factory.mockResolvedValueOnce(current);
    expect(await getAIRuntime(deps)).toBe(current);
    const stale = makeRuntime(); resolveOld(stale);
    await reset; expect(await old).toBeNull();
    expect(stale.dispose).toHaveBeenCalledOnce(); expect(peekAIRuntime()).toBe(current);
  });
});
