import { describe, expect, it, vi, beforeEach } from 'vitest';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWindowsShellOperations } from '../../src/main/ai/windows-shell';
import { inspectSandboxDirectory } from '../../src/main/ai/sandbox-local-path';
import type { ContainerRequest } from '@microsoft/mxc-sdk/v1';
import type { SandboxNetworkMode } from '../../src/shared/shell-execution';

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  support: vi.fn(() => ({ availableMethods: [] as string[], reason: 'native PSEC unavailable' })),
  probe: vi.fn(),
  local: vi.fn(async () => ({ exitCode: 0 })),
}));
vi.mock('@microsoft/mxc-sdk/v1', () => ({ getPlatformSupport: mocks.support, probe: mocks.probe, spawn: mocks.spawn }));
vi.mock('@earendil-works/pi-coding-agent', () => ({ createLocalPowerShellOperations: () => ({ exec: mocks.local }) }));

describe.skipIf(process.platform !== 'win32')('MXC Windows shell', () => {
  beforeEach(() => {
    mocks.support.mockReturnValue({ availableMethods: [], reason: 'native PSEC unavailable' });
    mocks.probe.mockReset(); mocks.spawn.mockReset();
  });
  it('rejects UNC grants before probing the directory', async () => {
    await expect(inspectSandboxDirectory('\\\\example.invalid\\share\\folder')).rejects.toThrow('沙箱目录必须位于本地磁盘');
  });
  it.each([true, false])('uses optional enumeration only when the host supports it (%s)', async supportsEnumeration => {
    const workspace = await mkdtemp(join(tmpdir(), 'mxc-enumeration-'));
    try {
      mocks.support.mockReturnValue({ availableMethods: ['processcontainer'], reason: '' });
      mocks.probe.mockImplementation((request?: ContainerRequest) => {
        if (!supportsEnumeration && request?.containment?.type === 'processcontainer' && request.containment.config?.filesystem?.enumeratePaths?.length) {
          return { error: 'processContainer.filesystem.enumeratePaths is not supported by this version of Windows', probes: { baseContainerSupportsEnumeratePaths: false } };
        }
        return { tier: 'base-container', probes: { baseContainerSupportsEnumeratePaths: supportsEnumeration } };
      });
      mocks.spawn.mockResolvedValue({ wait: async () => ({ exitCode: 0 }), dispose: vi.fn() });
      const readable = join(workspace, 'existing-root');
      const missing = join(workspace, 'missing-root');
      await mkdir(readable);
      let networkMode: SandboxNetworkMode = 'offline';
      const operations = createWindowsShellOperations({
        workspace, tempRoot: join(workspace, 'temp'), policy: () => ({ allowWrite: true, readonlyPaths: [readable, missing], networkMode }),
      });
      await expect(operations.exec('Write-Output hello', workspace, { onData() {} })).resolves.toMatchObject({ exitCode: 0 });
      const request = mocks.spawn.mock.calls[0][0] as ContainerRequest;
      expect(request.containment?.type).toBe('processcontainer');
      if (request.containment?.type === 'processcontainer') expect(!!request.containment.config?.filesystem?.enumeratePaths?.length).toBe(supportsEnumeration);
      expect(request.network).toEqual({ egress: { default: 'deny' }, ingress: { default: 'deny' } });
      expect(request.filesystem?.readwritePaths).toContain(workspace);
      expect(request.filesystem?.readonlyPaths).toContain(process.env.SystemRoot || 'C:\\Windows');
      expect(request.filesystem?.readonlyPaths).toContain(readable);
      expect(request.filesystem?.readonlyPaths).not.toContain(missing);
      expect(mocks.spawn).toHaveBeenCalledOnce();
      networkMode = 'outbound';
      await expect(operations.exec('Write-Output hello', workspace, { onData() {} })).resolves.toMatchObject({ exitCode: 0 });
      const outbound = mocks.spawn.mock.calls[1][0] as ContainerRequest;
      expect(outbound.network).toEqual({ egress: { default: 'allow' }, ingress: { default: 'deny' } });
    } finally { await rm(workspace, { recursive: true, force: true }); }
  });
  it('explains MXC ACL preparation failures without executing outside the sandbox', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'mxc-acl-'));
    try {
      mocks.support.mockReturnValue({ availableMethods: ['processcontainer'], reason: '' });
      mocks.probe.mockReturnValue({ tier: 'base-container', probes: { baseContainerSupportsEnumeratePaths: false } });
      mocks.spawn.mockRejectedValue(new Error('WRITE_DAC unavailable on path D:\\missing: 系统找不到指定的路径'));
      const operations = createWindowsShellOperations({ workspace, tempRoot: join(workspace, 'temp'), policy: () => ({ allowWrite: true }) });
      await expect(operations.exec('Write-Output hello', workspace, { onData() {} })).rejects.toThrow('PowerShell 沙箱无法准备路径权限，命令尚未启动');
      expect(mocks.spawn).toHaveBeenCalledOnce();
    } finally { await rm(workspace, { recursive: true, force: true }); }
  });
  it('rejects an extra write grant containing a protected directory', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'mxc-protected-'));
    try {
      const protectedPath = join(workspace, 'protected');
      await mkdir(protectedPath);
      mocks.support.mockReturnValue({ availableMethods: ['processcontainer'], reason: '' });
      mocks.probe.mockReturnValue({ tier: 'base-container', probes: { baseContainerSupportsEnumeratePaths: false } });
      const operations = createWindowsShellOperations({
        workspace, tempRoot: join(workspace, 'temp'),
        policy: () => ({ allowWrite: true, writableDirectories: [workspace], protectedWritePaths: [protectedPath] }),
      });
      await expect(operations.exec('Write-Output hello', workspace, { onData() {} })).rejects.toThrow('与受保护或只读目录重叠');
      expect(mocks.spawn).not.toHaveBeenCalled();
    } finally { await rm(workspace, { recursive: true, force: true }); }
  });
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
    expect(report.checks).toHaveLength(10);
    expect(report.checks).toContain('outbound policy starts in native MXC');
  }, 65000);
});
