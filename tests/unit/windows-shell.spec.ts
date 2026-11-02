import { describe, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWindowsShellOperations } from '../../src/main/ai/windows-shell';

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  support: vi.fn(() => ({ availableMethods: [], reason: 'native PSEC unavailable' })),
  local: vi.fn(async () => ({ exitCode: 0 })),
}));
vi.mock('@microsoft/mxc-sdk/v1', () => ({ getPlatformSupport: mocks.support, spawn: mocks.spawn }));
vi.mock('@earendil-works/pi-coding-agent', () => ({ createLocalPowerShellOperations: () => ({ exec: mocks.local }) }));

describe.skipIf(process.platform !== 'win32')('MXC Windows shell', () => {
  it('fails explicitly on an unsupported host without invoking the local backend', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'mxc-unsupported-'));
    try {
      mocks.local.mockClear(); mocks.spawn.mockClear();
      const operations = createWindowsShellOperations({ workspace, tempRoot: join(workspace, 'temp'), policy: () => ({ allowWrite: true }) });
      await expect(operations.exec('echo hello', workspace, { onData() {} })).rejects.toThrow('native PSEC unavailable');
      expect(mocks.spawn).not.toHaveBeenCalled(); expect(mocks.local).not.toHaveBeenCalled();
    } finally { await rm(workspace, { recursive: true, force: true }); }
  });
  it('never bypasses the network-denying container in full-access mode', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'mxc-full-access-'));
    try {
      mocks.local.mockClear(); mocks.spawn.mockClear();
      const operations = createWindowsShellOperations({ workspace, tempRoot: join(workspace, 'temp'), policy: () => ({ allowWrite: true, unrestricted: true }) });
      await expect(operations.exec('echo hello', workspace, { onData() {} })).rejects.toThrow('native PSEC unavailable');
      expect(mocks.local).not.toHaveBeenCalled(); expect(mocks.spawn).not.toHaveBeenCalled();
    } finally { await rm(workspace, { recursive: true, force: true }); }
  });
  it('enforces filesystem and network policy, exits, timeout and cancellation in the Electron runtime', async ({ skip }) => {
    const electron = createRequire(import.meta.url)('electron') as string;
    const { stdout } = await promisify(execFile)(electron, ['--import', 'tsx', resolve('resources/probe-mxc.ts')], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, timeout: 60000,
    });
    const report = JSON.parse(stdout.trim().split(/\r?\n/).at(-1)!);
    if (!report.supported) { console.warn(`MXC host unavailable: ${report.reason}`); skip(); return; }
    expect(report.tier).toBe('base-container');
    expect(report.checks).toHaveLength(8);
  }, 65000);
});
