import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  APP_SERVICE_KEYS,
  type PetHostService,
} from '@ai-todo/contracts';
import {
  createApplicationRuntime,
  startPluginManifest,
  type ApplicationRuntime,
  type PluginManifestRuntime,
} from '@ai-todo/kernel';
import { createAutomationPlugin } from '@ai-todo/plugin-automation';
import { createPetHostPlugin } from '@ai-todo/plugin-pet';

const applications: ApplicationRuntime[] = [];
const runtimes: PluginManifestRuntime[] = [];
const directories: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const runtime of runtimes.splice(0).reverse()) {
    await runtime.dispose();
  }
  for (const application of applications.splice(0).reverse()) {
    await application.dispose();
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

async function createHost(): Promise<ApplicationRuntime> {
  const application = await createApplicationRuntime();
  applications.push(application);
  return application;
}

function createDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'optional-plugins-'));
  directories.push(directory);
  return directory;
}

function settingsProvider(directory: string) {
  return {
    id: 'test-settings',
    provides: [APP_SERVICE_KEYS.settings],
    plugin: {
      name: 'test-settings',
      apply(ctx: Parameters<typeof startPluginManifest>[0]) {
        ctx.provide(APP_SERVICE_KEYS.settings, {
          getDataDir: () => directory,
        } as never);
      },
    },
  };
}

describe('optional plugin lifecycle', () => {
  it('keeps core and sibling plugins active when pet host creation fails', async () => {
    const application = await createHost();
    const sibling = vi.fn();
    const runtime = await startPluginManifest(application.ctx, {
      plugins: [
        settingsProvider(createDirectory()),
        {
          id: 'automation-sibling',
          tier: 'optional',
          plugin: {
            name: 'automation-sibling',
            apply: sibling,
          },
        },
        {
          id: 'pet-host',
          tier: 'optional',
          plugin: createPetHostPlugin({
            createHost: async () => {
              throw new Error('pet store is unavailable');
            },
            installIpc: () => async () => undefined,
          }),
          requiredServices: [APP_SERVICE_KEYS.settings],
          provides: [APP_SERVICE_KEYS.petHost],
        },
      ],
    });
    runtimes.push(runtime);

    expect(sibling).toHaveBeenCalledOnce();
    expect(runtime.startup.state).toBe('degraded');
    expect(runtime.startup.plugins).toMatchObject([
      { id: 'test-settings', state: 'active' },
      { id: 'automation-sibling', state: 'active' },
      { id: 'pet-host', state: 'failed' },
    ]);
    expect(application.ctx.get(APP_SERVICE_KEYS.petHost, true)).toBeUndefined();
  });

  it('closes a pet host when IPC installation fails', async () => {
    const application = await createHost();
    const close = vi.fn(async () => undefined);
    const host: PetHostService = { close };
    const runtime = await startPluginManifest(application.ctx, {
      plugins: [
        settingsProvider(createDirectory()),
        {
          id: 'pet-host',
          tier: 'optional',
          plugin: createPetHostPlugin({
            createHost: () => host,
            installIpc: () => {
              throw new Error('ipc collision');
            },
          }),
          requiredServices: [APP_SERVICE_KEYS.settings],
          provides: [APP_SERVICE_KEYS.petHost],
        },
      ],
    });
    runtimes.push(runtime);

    expect(close).toHaveBeenCalledOnce();
    expect(runtime.startup.state).toBe('degraded');
    expect(runtime.startup.plugins[1]).toMatchObject({
      id: 'pet-host',
      state: 'failed',
    });
    expect(application.ctx.get(APP_SERVICE_KEYS.petHost, true)).toBeUndefined();
  });

  it('removes pet IPC before closing the host', async () => {
    const application = await createHost();
    const events: string[] = [];
    const runtime = await startPluginManifest(application.ctx, {
      plugins: [
        settingsProvider(createDirectory()),
        {
          id: 'pet-host',
          tier: 'optional',
          plugin: createPetHostPlugin({
            createHost: () => ({
              close: async () => {
                events.push('host:close');
              },
            }),
            installIpc: () => async () => {
              events.push('ipc:dispose');
            },
          }),
          requiredServices: [APP_SERVICE_KEYS.settings],
          provides: [APP_SERVICE_KEYS.petHost],
        },
      ],
    });
    runtimes.push(runtime);

    await runtime.dispose();
    expect(events).toEqual(['ipc:dispose', 'host:close']);
    expect(application.ctx.get(APP_SERVICE_KEYS.petHost, true)).toBeUndefined();
  });

  it('does not start an automation timer when IPC installation fails', async () => {
    vi.useFakeTimers();
    const directory = createDirectory();
    const application = await createHost();
    const runtime = await startPluginManifest(application.ctx, {
      plugins: [
        settingsProvider(directory),
        {
          id: 'platform-startup',
          provides: [APP_SERVICE_KEYS.startup],
          plugin: {
            name: 'platform-startup',
            apply(ctx: Parameters<typeof startPluginManifest>[0]) {
              ctx.provide(APP_SERVICE_KEYS.startup, {
                snapshot: () => ({ ai: { status: 'ready' } }),
              } as never);
            },
          },
        },
        {
          id: 'automation',
          tier: 'optional',
          plugin: createAutomationPlugin({
            execute: async () => ({
              conversationId: 'unused',
              content: 'unused',
            }),
            installIpc: () => {
              throw new Error('ipc collision');
            },
          }),
          requiredServices: [
            APP_SERVICE_KEYS.settings,
            APP_SERVICE_KEYS.startup,
          ],
          provides: [APP_SERVICE_KEYS.automationScheduler],
        },
      ],
    });
    runtimes.push(runtime);

    expect(runtime.startup.state).toBe('degraded');
    expect(runtime.startup.plugins.find(plugin => plugin.id === 'automation'))
      .toMatchObject({ state: 'failed' });
    expect(vi.getTimerCount()).toBe(0);
    expect(
      application.ctx.get(APP_SERVICE_KEYS.automationScheduler, true),
    ).toBeUndefined();
  });
});
