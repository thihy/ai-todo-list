import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApplicationRuntime, startPluginManifest } from '@ai-todo/kernel';
import type { ApplicationRuntime, PluginManifestRuntime } from '@ai-todo/kernel';
import { createOfficeCapabilitiesPlugin } from '../../packages/desktop/app/main/cordis/office-capabilities-plugin';

const applications: ApplicationRuntime[] = [];
const manifests: PluginManifestRuntime[] = [];

afterEach(async () => {
  for (const manifest of manifests.splice(0).reverse()) {
    await manifest.dispose();
  }
  for (const application of applications.splice(0).reverse()) {
    await application.dispose();
  }
});

describe('office AI capabilities plugin', () => {
  it('registers and unregisters the capability pack with plugin availability', async () => {
    const listeners = new Set<() => void>();
    let available = false;
    const registeredPacks: object[] = [];
    const disposedPacks: object[] = [];
    const pack = {
      prompts: [{
        id: 'office-test-prompt',
        content: 'office test',
        order: 10,
      }],
    };

    const application = await createApplicationRuntime();
    applications.push(application);
    const manifest = await startPluginManifest(application.ctx, {
      plugins: [
        {
          id: 'office-test-ai-tools',
          plugin: {
            name: 'office-test-ai-tools',
            apply(ctx) {
              ctx.provide('ai.tools', {
                registerPack(input) {
                  registeredPacks.push(input);
                  return () => {
                    disposedPacks.push(input);
                  };
                },
              });
            },
          },
          provides: ['ai.tools'],
        },
        {
          id: 'office-test-package-resources',
          plugin: {
            name: 'office-test-package-resources',
            apply(ctx) {
              ctx.provide('plugin.packages', {
                available: () => available,
                subscribe(listener) {
                  listeners.add(listener);
                  return () => listeners.delete(listener);
                },
                packageFile: () => undefined,
              });
            },
          },
          provides: ['plugin.packages'],
        },
        {
          id: 'editor-office',
          plugin: createOfficeCapabilitiesPlugin({
            availability: {
              available: () => available,
              subscribe(listener) {
                listeners.add(listener);
                return () => listeners.delete(listener);
              },
              packageFile: () => undefined,
            },
            loadPack: async () => pack,
          }),
          requiredServices: ['ai.tools'],
        },
      ],
    });
    manifests.push(manifest);

    expect(manifest.startup.state).toBe('ready');
    expect(manifest.startup.plugins[1]).toMatchObject({ state: 'active' });
    expect(registeredPacks).toEqual([]);

    available = true;
    for (const listener of listeners) listener();
    await vi.waitFor(() => {
      expect(manifest.startup.plugins[1]).toMatchObject({ state: 'active' });
    });
    await vi.waitFor(() => {
      expect(registeredPacks).toEqual([pack]);
    });
    expect(disposedPacks).toEqual([]);

    available = false;
    for (const listener of listeners) listener();
    await vi.waitFor(() => {
      expect(disposedPacks).toEqual([pack]);
    });
    expect(listeners.size).toBe(1);
  });
});
