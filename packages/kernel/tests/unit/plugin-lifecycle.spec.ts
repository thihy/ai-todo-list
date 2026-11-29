import { afterEach, describe, expect, it } from 'vitest';
import {
  createApplicationRuntime,
  startPluginManifest,
  type ApplicationRuntime,
  type PluginManifestRuntime,
} from '../../src/index.js';

declare module '@deepseek-ai/cordis' {
  interface Events {
    'lifecycle:ping'(): void;
  }
}

const applicationRuntimes: ApplicationRuntime[] = [];
const manifestRuntimes: PluginManifestRuntime[] = [];

async function createHost(): Promise<ApplicationRuntime> {
  const runtime = await createApplicationRuntime();
  applicationRuntimes.push(runtime);
  return runtime;
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

afterEach(async () => {
  for (const runtime of manifestRuntimes.splice(0).reverse()) {
    await runtime.dispose();
  }
  for (const runtime of applicationRuntimes.splice(0).reverse()) {
    await runtime.dispose();
  }
});

describe('plugin lifecycle', () => {
  it('unloads async plugins in reverse dependency order', async () => {
    const events: string[] = [];
    const host = await createHost();
    const runtime = await startPluginManifest(host.ctx, {
      plugins: [
        {
          id: 'dependant',
          plugin: {
            name: 'dependant',
            apply: () => {
              events.push('dependant:start');
              return async () => {
                await delay(15);
                events.push('dependant:dispose');
              };
            },
          },
          requiredServices: ['lifecycle.capability'],
        },
        {
          id: 'provider',
          plugin: {
            name: 'provider',
            apply: (ctx: Parameters<typeof startPluginManifest>[0]) => {
              events.push('provider:start');
              ctx.provide('lifecycle.capability', {});
              return async () => {
                await delay(15);
                events.push('provider:dispose');
              };
            },
          },
          provides: ['lifecycle.capability'],
        },
      ],
    });
    manifestRuntimes.push(runtime);

    await runtime.dispose();
    expect(events).toEqual([
      'provider:start',
      'dependant:start',
      'dependant:dispose',
      'provider:dispose',
    ]);
  });

  it('releases timers, listeners, windows, and in-flight jobs', async () => {
    const host = await createHost();
    let ticks = 0;
    let listenerCalls = 0;
    let windowDestroyed = false;
    let drainFinished = false;
    let cancelObserved = false;

    const runtime = await startPluginManifest(host.ctx, {
      plugins: [
        {
          id: 'resources',
          shutdown: 'drain',
          plugin: {
            name: 'resources',
            apply: (ctx: Parameters<typeof startPluginManifest>[0]) => {
              const timer = setInterval(() => {
                ticks += 1;
              }, 5);
              ctx.on('lifecycle:ping', () => {
                listenerCalls += 1;
              });
              const window = {
                destroy(): void {
                  windowDestroyed = true;
                },
              };
              return async () => {
                clearInterval(timer);
                await delay(20);
                drainFinished = true;
                window.destroy();
              };
            },
          },
        },
        {
          id: 'cancel-work',
          shutdown: 'cancel',
          tier: 'optional',
          plugin: {
            name: 'cancel-work',
            apply: (ctx: Parameters<typeof startPluginManifest>[0]) => {
              const work = new AbortController();
              ctx.shutdown.signal.addEventListener('abort', () => {
                cancelObserved = true;
                work.abort();
              }, { once: true });
              return async () => {
                if (!work.signal.aborted) {
                  await new Promise<void>(resolve => {
                    work.signal.addEventListener('abort', () => resolve(), { once: true });
                  });
                }
              };
            },
          },
        },
      ],
    });
    manifestRuntimes.push(runtime);

    await delay(20);
    const ticksBeforeDispose = ticks;
    await runtime.dispose();
    host.ctx.emit('lifecycle:ping');
    await delay(25);

    expect(ticks).toBe(ticksBeforeDispose);
    expect(listenerCalls).toBe(0);
    expect(windowDestroyed).toBe(true);
    expect(drainFinished).toBe(true);
    expect(cancelObserved).toBe(true);
  });

  it('updates plugin configuration and restarts only that plugin fiber', async () => {
    const host = await createHost();
    const observed: unknown[] = [];
    const runtime = await startPluginManifest(host.ctx, {
      plugins: [
        {
          id: 'configurable',
          config: { version: 1 },
          plugin: {
            name: 'configurable',
            apply: (_ctx: Parameters<typeof startPluginManifest>[0], config: unknown) => {
              observed.push(config);
            },
          },
        },
      ],
    });
    manifestRuntimes.push(runtime);

    await runtime.updateConfig('configurable', { version: 2 });
    await runtime.restart('configurable');

    expect(observed).toEqual([
      { version: 1 },
      { version: 2 },
      { version: 2 },
    ]);
    expect(runtime.startup.state).toBe('ready');
    expect(runtime.startup.plugins[0]?.state).toBe('active');
  });
});
