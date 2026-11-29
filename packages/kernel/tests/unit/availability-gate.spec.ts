import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createApplicationRuntime,
  createAvailabilityGatePlugin,
  startPluginManifest,
  type ApplicationRuntime,
  type PluginManifestRuntime,
} from '../../src/index.js';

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

describe('availability-gated plugin fibers', () => {
  it('starts, stops, and restarts only its own child capability', async () => {
    const listeners = new Set<() => void>();
    let available = false;
    let live = 0;
    const events: string[] = [];
    const gate = createAvailabilityGatePlugin('test-gate', {
      available: () => available,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      createPlugin: () => ({
        name: 'test-gated-capability',
        apply() {
          live += 1;
          events.push(`start:${live}`);
          return async () => {
            events.push(`stop:${live}`);
            live -= 1;
          };
        },
      }),
    });
    const notify = () => {
      for (const listener of listeners) listener();
    };

    const application = await createApplicationRuntime();
    applications.push(application);
    const manifest = await startPluginManifest(application.ctx, {
      plugins: [{ id: 'test-gate', plugin: gate }],
    });
    manifests.push(manifest);

    await vi.waitFor(() => expect(live).toBe(0));
    available = true;
    notify();
    await vi.waitFor(() => expect(live).toBe(1));
    expect(events).toEqual(['start:1']);

    available = false;
    notify();
    await vi.waitFor(() => expect(live).toBe(0));
    expect(events).toEqual(['start:1', 'stop:1']);

    available = true;
    notify();
    await vi.waitFor(() => expect(live).toBe(1));
    expect(events).toEqual(['start:1', 'stop:1', 'start:1']);

    await manifest.dispose();
    expect(live).toBe(0);
    expect(listeners.size).toBe(0);
    expect(events.at(-1)).toBe('stop:1');
  });

  it('never overlaps old and replacement fibers during rapid availability changes', async () => {
    const listeners = new Set<() => void>();
    let available = false;
    let live = 0;
    let maximumLive = 0;
    const gate = createAvailabilityGatePlugin('replacement-gate', {
      available: () => available,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      createPlugin: () => ({
        name: 'replacement-capability',
        apply() {
          live += 1;
          maximumLive = Math.max(maximumLive, live);
          return async () => {
            await new Promise(resolve => setTimeout(resolve, 1));
            live -= 1;
          };
        },
      }),
    });

    const application = await createApplicationRuntime();
    applications.push(application);
    const manifest = await startPluginManifest(application.ctx, {
      plugins: [{ id: 'replacement-gate', plugin: gate }],
    });
    manifests.push(manifest);

    available = true;
    for (const listener of listeners) listener();
    await vi.waitFor(() => expect(live).toBe(1));
    available = false;
    for (const listener of listeners) listener();
    available = true;
    for (const listener of listeners) listener();

    await vi.waitFor(() => expect(live).toBe(1));
    expect(maximumLive).toBe(1);
  });
});
