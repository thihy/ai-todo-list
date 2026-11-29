import { afterEach, describe, expect, it } from 'vitest';
import {
  PluginManifestValidationError,
  preparePluginManifest,
  startPluginManifest,
  type ApplicationRuntime,
  type PluginManifest,
  type PluginManifestRuntime,
} from '../../src/index.js';
import { createApplicationRuntime } from '../../src/index.js';

const applicationRuntimes: ApplicationRuntime[] = [];
const manifestRuntimes: PluginManifestRuntime[] = [];

async function createHost(): Promise<ApplicationRuntime> {
  const runtime = await createApplicationRuntime();
  applicationRuntimes.push(runtime);
  return runtime;
}

afterEach(async () => {
  for (const runtime of manifestRuntimes.splice(0).reverse()) {
    await runtime.dispose();
  }
  for (const runtime of applicationRuntimes.splice(0).reverse()) {
    await runtime.dispose();
  }
});

describe('plugin manifest runtime', () => {
  it('validates cycles and activates required dependencies first', async () => {
    const provider = {
      name: 'provider',
      apply: (ctx: Parameters<typeof startPluginManifest>[0]) => {
        return ctx.provide('test.capability', { value: 42 });
      },
    };
    const order: string[] = [];
    const orderedProvider = {
      name: 'provider',
      apply: (ctx: Parameters<typeof startPluginManifest>[0]) => {
        order.push('provider');
        return ctx.provide('test.capability', { value: 42 });
      },
    };
    const orderedDependent = {
      name: 'dependent',
      apply: () => {
        order.push('dependent');
      },
    };

    const cycleManifest: PluginManifest = {
      plugins: [
        {
          id: 'cycle-a',
          plugin: provider,
          requiredServices: ['cycle.b'],
          provides: ['cycle.a'],
        },
        {
          id: 'cycle-b',
          plugin: provider,
          requiredServices: ['cycle.a'],
          provides: ['cycle.b'],
        },
      ],
    };
    expect(() => preparePluginManifest(cycleManifest)).toThrow(PluginManifestValidationError);

    const host = await createHost();
    const runtime = await startPluginManifest(host.ctx, {
      plugins: [
        {
          id: 'dependent',
          plugin: orderedDependent,
          requiredServices: ['test.capability'],
        },
        {
          id: 'provider',
          plugin: orderedProvider,
          provides: ['test.capability'],
        },
      ],
    });
    manifestRuntimes.push(runtime);

    expect(order).toEqual(['provider', 'dependent']);
    expect(runtime.startup.state).toBe('ready');
    expect(runtime.startup.plugins.map(plugin => plugin.state)).toEqual(['active', 'active']);
  });

  it('keeps core active when a missing dependency blocks an optional plugin', async () => {
    const blockedActivation = {
      name: 'blocked-plugin',
      apply: () => {
        throw new Error('must not activate');
      },
    };
    const host = await createHost();
    const runtime = await startPluginManifest(host.ctx, {
      plugins: [
        {
          id: 'core',
          plugin: () => undefined,
        },
        {
          id: 'blocked',
          tier: 'optional',
          plugin: blockedActivation,
          requiredServices: ['missing.service'],
        },
      ],
    });
    manifestRuntimes.push(runtime);

    expect(runtime.startup.state).toBe('degraded');
    expect(runtime.startup.plugins).toMatchObject([
      { id: 'core', state: 'active' },
      { id: 'blocked', state: 'blocked', missingServices: ['missing.service'] },
    ]);
  });

  it('isolates optional failures and redacts diagnostics', async () => {
    const host = await createHost();
    const secret = 'sk-abcdefghijklmnop';
    const runtime = await startPluginManifest(host.ctx, {
      plugins: [
        {
          id: 'core',
          plugin: () => undefined,
        },
        {
          id: 'optional-failure',
          tier: 'optional',
          plugin: () => {
            throw new Error(`failed at C:\\Users\\Alice\\private.txt apiKey=${secret}`);
          },
        },
      ],
    });
    manifestRuntimes.push(runtime);

    const diagnostics = JSON.stringify(runtime.diagnostics());
    expect(runtime.startup.state).toBe('degraded');
    expect(runtime.startup.plugins[0]).toMatchObject({ id: 'core', state: 'active' });
    expect(runtime.startup.plugins[1]).toMatchObject({
      id: 'optional-failure',
      state: 'failed',
      error: { name: 'Error' },
    });
    expect(diagnostics).not.toContain('Alice');
    expect(diagnostics).not.toContain(secret);
    expect(diagnostics).toContain('[path]');
    expect(diagnostics).toContain('[redacted]');
  });

  it('retries a failed provider and wakes blocked dependants', async () => {
    let attempts = 0;
    const host = await createHost();
    const runtime = await startPluginManifest(host.ctx, {
      plugins: [
        {
          id: 'provider',
          plugin: (ctx: Parameters<typeof startPluginManifest>[0]) => {
            attempts += 1;
            if (attempts === 1) throw new Error('temporary failure');
            return ctx.provide('retry.capability', { ready: true });
          },
          provides: ['retry.capability'],
        },
        {
          id: 'dependant',
          plugin: () => undefined,
          requiredServices: ['retry.capability'],
        },
      ],
    });
    manifestRuntimes.push(runtime);

    expect(runtime.startup.state).toBe('failed');
    expect(runtime.startup.plugins).toMatchObject([
      { id: 'provider', state: 'failed' },
      { id: 'dependant', state: 'blocked' },
    ]);

    await runtime.retry('provider');
    expect(runtime.startup.state).toBe('ready');
    expect(runtime.startup.plugins.map(plugin => plugin.state)).toEqual(['active', 'active']);
    expect(attempts).toBe(2);
  });
});
