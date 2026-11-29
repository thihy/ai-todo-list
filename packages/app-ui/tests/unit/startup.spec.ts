import { describe, expect, it, vi } from 'vitest';
import type { AppStartupSnapshot } from '@ai-todo/contracts';
import { createRendererHost, type RendererBridge, type RendererHostApi } from '../../src/index.js';
import { startRenderer } from '../../src/startup.js';

function snapshot(
  coreStatus: AppStartupSnapshot['core']['status'],
  aiStatus: AppStartupSnapshot['ai']['status'],
): AppStartupSnapshot {
  return {
    core: {
      status: coreStatus,
      phase: coreStatus === 'ready' ? 'core-ready' : coreStatus === 'failed' ? 'ipc' : 'boot',
      startedAt: 1,
      statusAt: 2,
      ...(coreStatus === 'failed' ? { errorMessage: 'core failed' } : {}),
    },
    ai: {
      status: aiStatus,
      phase: aiStatus === 'loading' ? 'ai-loading' : 'boot',
      startedAt: 1,
      statusAt: 2,
    },
    elapsedMs: 1,
  };
}

function fakeHost(initial: AppStartupSnapshot): {
  host: RendererHostApi;
  emit: (next: AppStartupSnapshot) => void;
  rendererReady: ReturnType<typeof vi.fn>;
} {
  let listener: ((next: AppStartupSnapshot) => void) | null = null;
  const rendererReady = vi.fn().mockResolvedValue({ ok: true });
  return {
    rendererReady,
    emit(next) {
      listener?.(next);
    },
    host: {
      startup: {
        readSnapshot: vi.fn().mockResolvedValue({ ok: true, snapshot: initial }),
        subscribe(next) {
          listener = next;
          return () => {
            listener = null;
          };
        },
        rendererReady,
      },
      navigation: {
        current: () => '#/',
        navigate: () => undefined,
        subscribe: () => () => undefined,
      },
    },
  };
}

describe('renderer startup handoff', () => {
  it('waits for core readiness even when AI is still loading', async () => {
    const fake = fakeHost(snapshot('loading', 'loading'));
    const splash = {
      setPhase: vi.fn(),
      showError: vi.fn(),
      remove: vi.fn(),
    };
    const onReady = vi.fn().mockResolvedValue(undefined);

    const stop = await startRenderer({
      host: fake.host,
      splash,
      onReady,
      afterPaint: async () => undefined,
      now: () => 10,
    });

    expect(onReady).not.toHaveBeenCalled();
    fake.emit(snapshot('ready', 'loading'));
    await vi.waitFor(() => expect(onReady).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(splash.remove).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(fake.rendererReady).toHaveBeenCalledOnce());
    stop();
  });

  it('mounts immediately from a ready snapshot and reports core failures', async () => {
    const ready = fakeHost(snapshot('ready', 'loading'));
    const readySplash = {
      setPhase: vi.fn(),
      showError: vi.fn(),
      remove: vi.fn(),
    };
    const readyMount = vi.fn().mockResolvedValue(undefined);
    const stop = await startRenderer({
      host: ready.host,
      splash: readySplash,
      onReady: readyMount,
      afterPaint: async () => undefined,
      now: () => 10,
    });
    await vi.waitFor(() => expect(readyMount).toHaveBeenCalledOnce());
    stop();

    const failed = fakeHost(snapshot('failed', 'pending'));
    const failedSplash = {
      setPhase: vi.fn(),
      showError: vi.fn(),
      remove: vi.fn(),
    };
    const failedMount = vi.fn();
    await startRenderer({
      host: failed.host,
      splash: failedSplash,
      onReady: failedMount,
      afterPaint: async () => undefined,
      now: () => 10,
    });
    await vi.waitFor(() =>
      expect(failedSplash.showError).toHaveBeenCalledWith('core failed', true),
    );
    expect(failedMount).not.toHaveBeenCalled();
  });
});

describe('public renderer host API', () => {
  it('normalizes navigation and exposes startup without leaking the bridge', async () => {
    let startupListener: ((next: AppStartupSnapshot) => void) | null = null;
    const bridge: RendererBridge = {
      app: {
        startupGet: vi.fn().mockResolvedValue({ ok: true, data: snapshot('ready', 'ready') }),
        rendererReady: vi.fn().mockResolvedValue({ ok: true }),
      },
      on(_event, listener) {
        startupListener = listener;
        return () => {
          startupListener = null;
        };
      },
    };
    const listeners = new Set<() => void>();
    const view = {
      location: { hash: '#/' },
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    } as unknown as Window;
    const host = createRendererHost(bridge, view);

    host.navigation.navigate('/settings');
    expect(view.location.hash).toBe('#/settings');
    const onNavigation = vi.fn();
    const unsubscribe = host.navigation.subscribe(onNavigation);
    for (const listener of listeners) listener();
    expect(onNavigation).toHaveBeenCalledWith('#/settings');
    unsubscribe();

    const result = await host.startup.readSnapshot();
    expect(result).toMatchObject({ ok: true, snapshot: { core: { status: 'ready' } } });
    await host.startup.rendererReady();
    expect(bridge.app.rendererReady).toHaveBeenCalledOnce();
    host.startup.subscribe(() => undefined);
    expect(startupListener).not.toBeNull();
  });
});
