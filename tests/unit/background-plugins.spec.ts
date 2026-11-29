import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_SERVICE_KEYS } from '@ai-todo/contracts';
import {
  createApplicationRuntime,
  startPluginManifest,
  type ApplicationRuntime,
  type PluginManifestRuntime,
} from '@ai-todo/kernel';
import {
  createDesktopShellPlugin,
  createIpcContributionPlugin,
  createMaintenancePlugin,
  createSdkBridgePlugin,
  type BackgroundHandle,
  type DesktopShellPluginOptions,
} from '../../packages/desktop/app/main/background/plugins';

const applications: ApplicationRuntime[] = [];
const runtimes: PluginManifestRuntime[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const runtime of runtimes.splice(0).reverse()) {
    await runtime.dispose();
  }
  for (const application of applications.splice(0).reverse()) {
    await application.dispose();
  }
});

async function createHost(): Promise<ApplicationRuntime> {
  const application = await createApplicationRuntime();
  applications.push(application);
  return application;
}

function settingsProvider() {
  return {
    id: 'test-settings',
    provides: [APP_SERVICE_KEYS.settings],
    plugin: {
      name: 'test-settings',
      apply(ctx: Parameters<typeof startPluginManifest>[0]) {
        ctx.provide(APP_SERVICE_KEYS.settings, {
          read: () => ({}),
        } as never);
      },
    },
  };
}

function makeDesktopOptions(
  events: string[],
  overrides: Partial<DesktopShellPluginOptions> = {},
): DesktopShellPluginOptions {
  let instance = 0;
  const options: DesktopShellPluginOptions = {
    readCaptureHotkey: () => 'CommandOrControl+Shift+T',
    createCapture: () => {
      const id = ++instance;
      events.push(`capture:create:${id}`);
      return {
        setHotkey: hotkey => events.push(`capture:hotkey:${id}:${hotkey}`),
        registerHotkey: () => {
          events.push(`capture:register:${id}`);
          return true;
        },
        toggle: () => events.push(`capture:toggle:${id}`),
        destroy: () => events.push(`capture:destroy:${id}`),
      };
    },
    createTray: () => {
      const id = instance;
      events.push(`tray:create:${id}`);
      return {
        setHandlers: () => events.push(`tray:handlers:${id}`),
        setCompactHandler: () => events.push(`tray:compact:${id}`),
        setClipboardPaused: () => events.push(`tray:clipboard:${id}`),
        install: () => events.push(`tray:install:${id}`),
        refreshMenu: () => {
          events.push(`tray:refresh:${id}`);
          return true;
        },
        destroy: () => events.push(`tray:destroy:${id}`),
      };
    },
    createClipboard: () => {
      const id = instance;
      events.push(`clipboard:create:${id}`);
      let paused = false;
      return {
        setHandlers: () => events.push(`clipboard:handlers:${id}`),
        setPaused: value => {
          paused = value;
          events.push(`clipboard:paused:${id}`);
        },
        isPaused: () => paused,
      };
    },
    configureClipboard: () => {
      events.push(`clipboard:configure:${instance}`);
    },
    installMenu: () => {
      events.push(`menu:install:${instance}`);
      return () => events.push(`menu:dispose:${instance}`);
    },
    getMainWindow: () => null,
    registerCompactVisibility: () => {
      events.push(`compact:visibility:${instance}`);
      return () => events.push(`compact:visibility-dispose:${instance}`);
    },
    onTrayReady: () => events.push(`tray:ready:${instance}`),
    toggleCompact: () => events.push(`compact:toggle:${instance}`),
    isCompactEnabled: () => false,
  };
  return { ...options, ...overrides };
}

describe('background plugin lifecycle', () => {
  it('does not start a disabled SDK bridge', async () => {
    const application = await createHost();
    const createBridge = vi.fn();
    const runtime = await startPluginManifest(application.ctx, {
      plugins: [
        settingsProvider(),
        {
          id: 'sdk-bridge',
          plugin: createSdkBridgePlugin({
            readConfig: () => ({ enabled: false, token: null }),
            createBridge,
          }),
          requiredServices: [APP_SERVICE_KEYS.settings],
        },
      ],
    });
    runtimes.push(runtime);

    expect(createBridge).not.toHaveBeenCalled();
    expect(runtime.startup.plugins[1]).toMatchObject({
      id: 'sdk-bridge',
      state: 'active',
    });
  });

  it('stops the SDK bridge before activating its replacement', async () => {
    const application = await createHost();
    const events: string[] = [];
    let instance = 0;
    const runtime = await startPluginManifest(application.ctx, {
      plugins: [
        settingsProvider(),
        {
          id: 'sdk-bridge',
          plugin: createSdkBridgePlugin({
            readConfig: () => ({ enabled: true, token: 'secret' }),
            createBridge: () => {
              const id = ++instance;
              events.push(`create:${id}`);
              return {
                start: () => events.push(`start:${id}`),
                stop: () => events.push(`stop:${id}`),
              };
            },
          }),
          requiredServices: [APP_SERVICE_KEYS.settings],
        },
      ],
    });
    runtimes.push(runtime);

    await runtime.restart('sdk-bridge');
    expect(events).toEqual([
      'create:1',
      'start:1',
      'stop:1',
      'create:2',
      'start:2',
    ]);

    await runtime.dispose();
    expect(events.at(-1)).toBe('stop:2');
  });

  it('rolls back a bridge whose startup fails', async () => {
    const application = await createHost();
    const stop = vi.fn();
    const runtime = await startPluginManifest(application.ctx, {
      plugins: [
        settingsProvider(),
        {
          id: 'sdk-bridge',
          tier: 'optional',
          plugin: createSdkBridgePlugin({
            readConfig: () => ({ enabled: true, token: 'secret' }),
            createBridge: () => ({
              start: () => {
                throw new Error('listen failed');
              },
              stop,
            }),
          }),
          requiredServices: [APP_SERVICE_KEYS.settings],
        },
      ],
    });
    runtimes.push(runtime);

    expect(stop).toHaveBeenCalledOnce();
    expect(runtime.startup.state).toBe('degraded');
    expect(runtime.startup.plugins[1]).toMatchObject({
      id: 'sdk-bridge',
      state: 'failed',
    });
  });

  it('owns and replaces tray, capture, menu, and compact visibility resources', async () => {
    const application = await createHost();
    const events: string[] = [];
    const runtime = await startPluginManifest(application.ctx, {
      plugins: [
        settingsProvider(),
        {
          id: 'desktop-shell',
          plugin: createDesktopShellPlugin(makeDesktopOptions(events)),
          requiredServices: [APP_SERVICE_KEYS.settings],
        },
      ],
    });
    runtimes.push(runtime);

    expect(events).toContain('tray:install:1');
    await runtime.restart('desktop-shell');

    const firstMenuDispose = events.indexOf('menu:dispose:1');
    const secondCaptureCreate = events.indexOf('capture:create:2');
    expect(firstMenuDispose).toBeGreaterThanOrEqual(0);
    expect(secondCaptureCreate).toBeGreaterThan(firstMenuDispose);
    expect(events.indexOf('compact:visibility-dispose:1')).toBeLessThan(secondCaptureCreate);
    expect(events.indexOf('tray:destroy:1')).toBeLessThan(secondCaptureCreate);
    expect(events.indexOf('capture:destroy:1')).toBeLessThan(secondCaptureCreate);

    await runtime.dispose();
    expect(events.at(-1)).toBe('capture:destroy:2');
  });

  it('rolls back desktop resources when menu installation fails', async () => {
    const application = await createHost();
    const events: string[] = [];
    const runtime = await startPluginManifest(application.ctx, {
      plugins: [
        settingsProvider(),
        {
          id: 'desktop-shell',
          tier: 'optional',
          plugin: createDesktopShellPlugin(makeDesktopOptions(events, {
            installMenu: () => {
              throw new Error('menu failed');
            },
          })),
          requiredServices: [APP_SERVICE_KEYS.settings],
        },
      ],
    });
    runtimes.push(runtime);

    expect(runtime.startup.state).toBe('degraded');
    expect(events).toContain('tray:destroy:1');
    expect(events).toContain('capture:destroy:1');
    expect(events).not.toContain('tray:ready:1');
  });

  it('owns updater IPC contributions across restarts', async () => {
    const application = await createHost();
    const events: string[] = [];
    let instance = 0;
    const runtime = await startPluginManifest(application.ctx, {
      plugins: [
        {
          id: 'background-updater',
          plugin: createIpcContributionPlugin('background-updater', () => {
            const id = ++instance;
            events.push(`install:${id}`);
            return () => events.push(`dispose:${id}`);
          }),
        },
      ],
    });
    runtimes.push(runtime);

    await runtime.restart('background-updater');
    expect(events).toEqual(['install:1', 'dispose:1', 'install:2']);
    await runtime.dispose();
    expect(events.at(-1)).toBe('dispose:2');
  });

  it('stops maintenance timers in reverse order and leaves none behind', async () => {
    vi.useFakeTimers();
    const application = await createHost();
    const events: string[] = [];
    const makeHandle = (name: string): BackgroundHandle => {
      events.push(`${name}:start`);
      const timer = setInterval(() => undefined, 60_000);
      return {
        stop: () => {
          clearInterval(timer);
          events.push(`${name}:stop`);
        },
      };
    };
    const runtime = await startPluginManifest(application.ctx, {
      plugins: [
        {
          id: 'maintenance',
          plugin: createMaintenancePlugin({
            startArchiveSweep: () => makeHandle('archive'),
            startPlanReminder: () => makeHandle('plan'),
            startWorkReminder: () => makeHandle('work'),
          }),
        },
      ],
    });
    runtimes.push(runtime);

    expect(vi.getTimerCount()).toBe(3);
    await runtime.restart('maintenance');
    expect(vi.getTimerCount()).toBe(3);
    await runtime.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(events.slice(-3)).toEqual([
      'work:stop',
      'plan:stop',
      'archive:stop',
    ]);
  });

  it('rolls back earlier maintenance work and keeps a sibling active', async () => {
    vi.useFakeTimers();
    const application = await createHost();
    const events: string[] = [];
    let archiveTimer: ReturnType<typeof setInterval> | undefined;
    const runtime = await startPluginManifest(application.ctx, {
      plugins: [
        {
          id: 'maintenance',
          tier: 'optional',
          plugin: createMaintenancePlugin({
            startArchiveSweep: () => {
              events.push('archive:start');
              archiveTimer = setInterval(() => undefined, 60_000);
              return {
                stop: () => {
                  if (archiveTimer) clearInterval(archiveTimer);
                  events.push('archive:stop');
                },
              };
            },
            startPlanReminder: () => {
              throw new Error('notification unavailable');
            },
            startWorkReminder: () => {
              events.push('work:start');
            },
          }),
        },
        {
          id: 'maintenance-sibling',
          tier: 'optional',
          plugin: createMaintenancePlugin({
            startArchiveSweep: () => makeIntervalHandle('sibling'),
            startPlanReminder: () => undefined,
            startWorkReminder: () => undefined,
          }),
        },
      ],
    });
    runtimes.push(runtime);

    expect(runtime.startup.state).toBe('degraded');
    expect(runtime.startup.plugins).toMatchObject([
      { id: 'maintenance', state: 'failed' },
      { id: 'maintenance-sibling', state: 'active' },
    ]);
    expect(events).toEqual(['archive:start', 'archive:stop']);
    expect(vi.getTimerCount()).toBe(1);

    await runtime.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});

function makeIntervalHandle(name: string): BackgroundHandle {
  const timer = setInterval(() => undefined, 60_000);
  return {
    stop: () => {
      clearInterval(timer);
      void name;
    },
  };
}
