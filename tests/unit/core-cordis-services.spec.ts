import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => '.', isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
}));

import { APP_SERVICE_KEYS } from '@ai-todo/contracts';
import { startCoreServices, type CoreServicesRuntime } from '../../packages/desktop/app/main/cordis/core-services';

const runtimes: CoreServicesRuntime[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const runtime of runtimes.splice(0).reverse()) {
    await runtime.dispose();
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('core Cordis services', () => {
  it('resolves settings, paths, logging, and startup from the root context', async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'core-cordis-'));
    directories.push(userDataDir);
    const runtime = await startCoreServices({ userDataDir, isPackaged: false });
    runtimes.push(runtime);

    expect(runtime.application.ctx.get(APP_SERVICE_KEYS.paths)).toBe(runtime.paths);
    expect(runtime.application.ctx.get(APP_SERVICE_KEYS.logging)).toBe(runtime.logging);
    expect(runtime.application.ctx.get(APP_SERVICE_KEYS.settings)).toBe(runtime.settings);
    expect(runtime.application.ctx.get(APP_SERVICE_KEYS.startup)).toBe(runtime.startup);
    expect(runtime.paths.defaultDataDir).toMatch(/\.todo-list-dev$/);
    expect(runtime.settings.getDataDir()).toBe(runtime.paths.defaultDataDir);

    const changes: string[] = [];
    const unsubscribe = runtime.settings.subscribe(change => {
      changes.push(change.logLevel);
    });
    runtime.settings.patch({ logLevel: 'warn' });
    unsubscribe();

    expect(changes).toEqual(['warn']);
    expect(runtime.settings.getLogLevel()).toBe('warn');
    expect(runtime.application.ctx.get(APP_SERVICE_KEYS.settings)?.read())
      .toMatchObject({ logLevel: 'warn' });
  });

  it('releases the root context and service registry on dispose', async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'core-cordis-'));
    directories.push(userDataDir);
    const runtime = await startCoreServices({ userDataDir, isPackaged: true });

    await runtime.dispose();
    expect(runtime.application.ctx.get(APP_SERVICE_KEYS.paths, true)).toBeUndefined();

    const replacement = await startCoreServices({ userDataDir, isPackaged: true });
    runtimes.push(replacement);
    expect(replacement.application.ctx.get(APP_SERVICE_KEYS.paths, true)).toBeDefined();
  });
});
