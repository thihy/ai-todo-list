import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, lstat, stat, realpath } from 'node:fs/promises';
import { dirname, join, parse, resolve, sep } from 'node:path';
import type { PowerShellOperations } from '@earendil-works/pi-coding-agent';
import type { ContainerRequest } from '@microsoft/mxc-sdk/v1';
import type { SandboxNetworkMode, ShellExecutionMode } from '../../shared/shell-execution';
import { isContained } from './path-guard';
import { inspectSandboxDirectory } from './sandbox-local-path';

export interface WindowsShellPolicy {
  allowWrite: boolean;
  /** Grant read-only access to every volume the Windows user can access. */
  readAllFiles?: boolean;
  readonlyPaths?: string[];
  writableDirectories?: string[];
  protectedWritePaths?: string[];
  networkMode?: SandboxNetworkMode;
}
export interface WindowsShellOptions {
  workspace: string;
  tempRoot: string;
  /** Packaged binaries live outside app.asar for native loading/execution. */
  nativeBinaryDir?: string;
  executionMode?: () => ShellExecutionMode;
  /** Read on every command, so changing the conversation preset takes effect. */
  policy: () => WindowsShellPolicy;
  onIsolationTier?: (tier: string) => void;
}

function isMissingPath(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

async function existingReadPaths(paths: string[]): Promise<string[]> {
  const available = await Promise.all([...new Set(paths)].map(async path => {
    try {
      await stat(path);
      return path;
    } catch (error) {
      // Optional skill roots may not be installed on this machine. Omitting
      // a missing grant reduces access, and a later run can pick it up.
      if (isMissingPath(error)) return null;
      throw error;
    }
  }));
  return available.filter(path => path !== null);
}

function sandboxAclError(cause: unknown): Error | undefined {
  const detail = cause instanceof Error ? cause.message : String(cause);
  if (!/WRITE_DAC/i.test(detail)) return undefined;
  return new Error(`PowerShell 沙箱无法准备路径权限，命令尚未启动。Windows 拒绝修改该路径的访问权限（WRITE_DAC）。请在“设置 → 安全”检查沙箱写入目录。MXC：${detail}`, { cause });
}

async function writableDirectories(paths: string[], protectedPaths: string[]): Promise<string[]> {
  const available = await existingLocalDirectories(paths);
  if (available.length === 0) return [];
  const protectedReal = await Promise.all(protectedPaths.map(async path => {
    try { return await realpath(path); }
    catch (error) { if (isMissingPath(error)) return resolve(path); throw error; }
  }));
  return Promise.all(available.map(async path => {
    const info = await lstat(path);
    const canonical = await realpath(path);
    if (!info.isDirectory() || info.isSymbolicLink() || canonical.toLowerCase() !== resolve(path).toLowerCase()) {
      throw new Error(`沙箱可读写路径必须是实际目录：${path}`);
    }
    if (parse(canonical).root === canonical || protectedReal.some(root =>
      isContained(root, root, canonical) || isContained(canonical, canonical, root))) {
      throw new Error(`沙箱可读写路径与受保护或只读目录重叠：${path}`);
    }
    return canonical;
  }));
}

async function existingLocalDirectories(paths: string[]): Promise<string[]> {
  const available = await Promise.all(paths.map(async path => {
    try { return await inspectSandboxDirectory(path); }
    catch (error) {
      if (isMissingPath(error)) return null;
      throw new Error(`无法使用沙箱目录 ${path}：${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }));
  return available.filter(path => path !== null);
}

/** Existing volume roots plus the local profile and temp roots bound broad reads. */
export function windowsReadableRoots(): string[] {
  if (process.platform !== 'win32') return [];
  const driveRoots = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    .split('')
    .map(letter => `${letter}:\\`)
    .filter(root => existsSync(root));
  const userProfile = process.env.USERPROFILE;
  const temporaryDirectory = process.env.TEMP || process.env.TMP;
  return [...new Set([
    ...(userProfile && existsSync(userProfile) ? [userProfile] : []),
    ...(temporaryDirectory && existsSync(temporaryDirectory) ? [temporaryDirectory] : []),
    ...driveRoots,
  ])];
}

export function powerShellPath(): string {
  const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const found = spawnSync(join(system, 'where.exe'), ['pwsh.exe'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  const executable = found.status === 0 && found.stdout.trim()
    ? found.stdout.trim().split(/\r?\n/)[0]!
    : join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (!existsSync(executable)) throw new Error('找不到 PowerShell，请确认已安装 PowerShell 7 或启用 Windows PowerShell。');
  return executable;
}

/** Explicit opt-in host execution. Tool schema, output rendering and jobs remain Pi-owned. */
function directPowerShell(command: string, cwd: string, options: Parameters<PowerShellOperations['exec']>[2]) {
  const shell = powerShellPath();
  const script = `[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false); $OutputEncoding = [Console]::OutputEncoding; $ProgressPreference = 'SilentlyContinue'; $ErrorActionPreference = 'Stop'; ${command}`;
  const timeoutMs = options.timeout === undefined ? undefined : options.timeout * 1000;
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647)) throw new Error('PowerShell 超时必须为有效的正数秒数');
  return new Promise<{ exitCode: number | null }>((resolveRun, reject) => {
    const child = spawn(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { cwd, env: options.env ?? process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let timedOut = false;
    let termination: Promise<void> | undefined;
    const stop = () => {
      termination ??= new Promise<void>(done => {
        if (!child.pid) { done(); return; }
        const killer = spawn(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' });
        killer.once('error', () => { child.kill(); done(); });
        killer.once('close', () => done());
      });
    };
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    const cleanup = () => { clearTimeout(timer); options.signal?.removeEventListener('abort', stop); };
    child.stdout.on('data', options.onData); child.stderr.on('data', options.onData);
    child.once('error', error => { cleanup(); reject(new Error(`PowerShell 无法启动：${error.message}`, { cause: error })); });
    child.once('close', async exitCode => {
      await termination; cleanup();
      if (options.signal?.aborted) reject(new Error('PowerShell 执行已取消'));
      else if (timedOut) reject(new Error(`Command timed out after ${options.timeout} seconds`));
      else resolveRun({ exitCode });
    });
    options.signal?.addEventListener('abort', stop, { once: true });
    if (options.signal?.aborted) stop();
  });
}

/** Pi owns the tool protocol; MXC owns the Windows process containment. */
export function createWindowsShellOperations(config: WindowsShellOptions): PowerShellOperations {
  return { async exec(command, cwd, options) {
    if (process.platform !== 'win32') throw new Error('Windows sandbox is unavailable on this platform');
    options.signal?.throwIfAborted();
    const policy = config.policy();
    const workspace = resolve(config.workspace), tempRoot = resolve(config.tempRoot);
    if (resolve(cwd).toLowerCase() !== workspace.toLowerCase()) throw new Error('Sandbox working directory must equal the configured workspace');
    const workspaceInfo = await lstat(workspace).catch(error => {
      if (isMissingPath(error)) throw new Error(`PowerShell 工作区不存在：${workspace}。可在“设置 → 安全”检查沙箱。`, { cause: error });
      throw error;
    });
    if (workspaceInfo.isSymbolicLink()) throw new Error('Sandbox workspace cannot be a link');
    if (!workspaceInfo.isDirectory()) throw new Error(`PowerShell 工作区必须是目录：${workspace}`);
    if (config.executionMode?.() === 'direct') {
      if (!policy.allowWrite) throw new Error('只读会话不允许直接执行 PowerShell，请切换执行权限或使用文件读取工具。');
      return directPowerShell(command, workspace, options);
    }
    if (config.nativeBinaryDir) {
      process.env.MXC_FFI_DIR = config.nativeBinaryDir;
      process.env.MXC_BIN_DIR = dirname(config.nativeBinaryDir);
    }
    const mxc = await import('@microsoft/mxc-sdk/v1');
    const support = mxc.getPlatformSupport();
    if (!support.availableMethods.includes('processcontainer')) throw new Error(`MXC ProcessContainer is unavailable: ${support.reason || 'unsupported host'}。请在“设置 → 安全 → PowerShell 执行方式”选择直接执行，或使用支持沙箱的 Windows 环境。`);
    // Enumeration-only access is optional and requires a newer Windows build
    // than basic ProcessContainer support. Never ask an older host for it.
    const supportsEnumeration = mxc.probe().probes.baseContainerSupportsEnumeratePaths;
    await mkdir(tempRoot, { recursive: true });
    const sandboxTemp = await mkdtemp(join(tempRoot, 'shell-'));
    if (!resolve(sandboxTemp).startsWith(`${tempRoot}${sep}`)) throw new Error('Invalid shell temp directory');
    let child: Awaited<ReturnType<typeof mxc.spawn>> | undefined;
    const abort = () => child?.kill();
    try {
      const shell = powerShellPath();
      const systemRoot = process.env.SystemRoot || 'C:\\Windows';
      const readAllRoots = policy.readAllFiles ? windowsReadableRoots() : [];
      const optionalReadPaths = [
        ...await existingReadPaths(policy.readonlyPaths ?? []),
        ...await existingReadPaths(readAllRoots),
      ];
      const readonlyPaths = [...new Set([systemRoot, dirname(shell), ...optionalReadPaths, ...(!policy.allowWrite ? [workspace] : [])])];
      const optionalRoots = [...new Set([...readAllRoots, parse(workspace).root, parse(shell).root])];
      const optionalRootKeys = new Set(optionalRoots.map(path => resolve(path).toLowerCase()));
      const extraWritePaths = policy.allowWrite
        ? await writableDirectories(policy.writableDirectories ?? [], [
            ...(policy.protectedWritePaths ?? []),
          ])
        : [];
      // Keep provider credentials and unrelated host environment out of the child.
      // Native ProcessContainer needs SystemRoot and LOCALAPPDATA explicitly.
      const environment = {
        SystemRoot: systemRoot, WINDIR: systemRoot, SystemDrive: parse(systemRoot).root.replace(/\\$/, ''),
        COMSPEC: join(systemRoot, 'System32', 'cmd.exe'),
        PATH: [dirname(shell), join(systemRoot, 'System32'), systemRoot].join(';'),
        PATHEXT: '.COM;.EXE;.BAT;.CMD',
        LOCALAPPDATA: sandboxTemp, APPDATA: sandboxTemp, USERPROFILE: sandboxTemp,
        TEMP: sandboxTemp, TMP: sandboxTemp,
      };
      const script = `[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false); $OutputEncoding = [Console]::OutputEncoding; $ProgressPreference = 'SilentlyContinue'; ${command}`;
      const enumeratePaths = policy.readAllFiles
        ? readAllRoots
        : [...new Set([parse(workspace).root, parse(shell).root])];
      const request: ContainerRequest = {
        containment: { type: 'processcontainer', ...(supportsEnumeration ? { config: { filesystem: { enumeratePaths } } } : {}) },
        // PowerShell needs Win32k. Clipboard, injection and the desktop namespace
        // remain restricted independently.
        ui: { disable: false, clipboard: 'none', allowInputInjection: false },
        command: `"${shell}" -NoLogo -NoProfile -NonInteractive -OutputFormat Text -EncodedCommand ${Buffer.from(script, 'utf16le').toString('base64')}`,
        workingDirectory: workspace,
        environment, inheritDefaultEnvironment: false,
        filesystem: {
          readonlyPaths,
          readwritePaths: [...new Set([sandboxTemp, ...(policy.allowWrite ? [workspace, ...extraWritePaths] : [])])],
          clearPolicyOnExit: true,
        },
        network: {
          egress: { default: policy.networkMode === 'outbound' ? 'allow' : 'deny' },
          ingress: { default: 'deny' },
        },
        timeoutMs: options.timeout ? options.timeout * 1000 : undefined,
      };
      const start = async (policyRequest: ContainerRequest) => {
        const capabilities = mxc.probe(policyRequest);
        const { tier, error } = capabilities;
        if (tier) config.onIsolationTier?.(tier);
        if (error) throw new Error(`MXC 无法应用沙箱策略：${error}`);
        const compatible = tier === 'appcontainer-bfs' || tier === 'appcontainer-dacl';
        if (compatible && policy.networkMode === 'outbound')
          throw new Error(`当前隔离级别 ${tier} 仅启用离线兼容模式。请在“设置 → 安全”将网络策略设为“离线隔离”并保存。`);
        if (tier !== 'base-container' && !compatible)
          throw new Error(`当前 Windows 的隔离级别 ${tier || 'unknown'} 不满足本应用沙箱要求。`);
        options.signal?.throwIfAborted();
        return mxc.spawn(policyRequest, { telemetry: { enabled: false } });
      };
      try {
        child = await start(request);
      } catch (error) {
        const acl = sandboxAclError(error);
        const root = acl?.message.match(/on path\s+([a-z]:\\)(?=[,:;\s]|$)/i)?.[1]?.toLowerCase();
        const requiredReadonlyPaths = readonlyPaths.filter(path => !optionalRootKeys.has(resolve(path).toLowerCase()));
        if (!root || !supportsEnumeration || !optionalRoots.some((path) => path.toLowerCase() === root)
          || [...requiredReadonlyPaths, workspace, ...extraWritePaths].some((path) => resolve(path).toLowerCase() === root)) {
          throw acl ?? error;
        }
        // Some hosts support enumeration in principle but deny changing a drive root ACL.
        // Retry without the optional enumeration grants, keeping all sandbox restrictions.
        try {
          child = await start({ ...request, containment: { type: 'processcontainer' } });
        } catch (retryError) {
          throw sandboxAclError(retryError) ?? retryError;
        }
      }
      options.signal?.addEventListener('abort', abort, { once: true });
      if (options.signal?.aborted) abort();
      child.standardOutput?.on('data', options.onData);
      child.standardError?.on('data', options.onData);
      const result = await child.wait();
      options.signal?.throwIfAborted();
      if (result.timedOut) throw new Error(`Command timed out after ${options.timeout} seconds`);
      return { exitCode: result.exitCode };
    } finally {
      options.signal?.removeEventListener('abort', abort);
      child?.dispose();
      await rm(sandboxTemp, { recursive: true, force: true });
    }
  } };
}
