import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, lstat } from 'node:fs/promises';
import { dirname, join, parse, resolve, sep } from 'node:path';
import { createLocalPowerShellOperations, type PowerShellOperations } from '@earendil-works/pi-coding-agent';
import type { ContainerRequest } from '@microsoft/mxc-sdk/v1';

export interface WindowsShellPolicy {
  allowWrite: boolean;
  unrestricted?: boolean;
  readonlyPaths?: string[];
}
export interface WindowsShellOptions {
  workspace: string;
  tempRoot: string;
  /** Packaged binaries live outside app.asar for native loading/execution. */
  nativeBinaryDir?: string;
  /** Read on every command, so changing the conversation preset takes effect. */
  policy: () => WindowsShellPolicy;
}

function powerShellPath(): string {
  const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const found = spawnSync(join(system, 'where.exe'), ['pwsh.exe'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  return found.status === 0 && found.stdout.trim()
    ? found.stdout.trim().split(/\r?\n/)[0]!
    : join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/** Pi owns the tool protocol; MXC owns the Windows process containment. */
export function createWindowsShellOperations(config: WindowsShellOptions): PowerShellOperations {
  return { async exec(command, cwd, options) {
    if (process.platform !== 'win32') throw new Error('Windows sandbox is unavailable on this platform');
    options.signal?.throwIfAborted();
    const policy = config.policy();
    if (policy.unrestricted) return createLocalPowerShellOperations().exec(command, cwd, options);
    const workspace = resolve(config.workspace), tempRoot = resolve(config.tempRoot);
    if (resolve(cwd).toLowerCase() !== workspace.toLowerCase()) throw new Error('Sandbox working directory must equal the configured workspace');
    if ((await lstat(workspace)).isSymbolicLink()) throw new Error('Sandbox workspace cannot be a link');
    if (config.nativeBinaryDir) {
      process.env.MXC_FFI_DIR = config.nativeBinaryDir;
      process.env.MXC_BIN_DIR = dirname(config.nativeBinaryDir);
    }
    const mxc = await import('@microsoft/mxc-sdk/v1');
    const support = mxc.getPlatformSupport();
    if (!support.availableMethods.includes('processcontainer')) throw new Error(`MXC ProcessContainer is unavailable: ${support.reason || 'unsupported host'}`);
    await mkdir(tempRoot, { recursive: true });
    const sandboxTemp = await mkdtemp(join(tempRoot, 'shell-'));
    if (!resolve(sandboxTemp).startsWith(`${tempRoot}${sep}`)) throw new Error('Invalid shell temp directory');
    let child: Awaited<ReturnType<typeof mxc.spawn>> | undefined;
    const abort = () => child?.kill();
    try {
      const shell = powerShellPath();
      const systemRoot = process.env.SystemRoot || 'C:\\Windows';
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
      const request: ContainerRequest = {
        containment: { type: 'processcontainer', config: { filesystem: { enumeratePaths: [...new Set([parse(workspace).root, parse(shell).root])] } } },
        // PowerShell needs Win32k. Clipboard, injection and the desktop namespace
        // remain restricted independently.
        ui: { disable: false, clipboard: 'none', allowInputInjection: false },
        command: `"${shell}" -NoLogo -NoProfile -NonInteractive -OutputFormat Text -EncodedCommand ${Buffer.from(script, 'utf16le').toString('base64')}`,
        workingDirectory: workspace,
        environment, inheritDefaultEnvironment: false,
        filesystem: {
          readonlyPaths: [...new Set([systemRoot, dirname(shell), ...(policy.readonlyPaths ?? []), ...(!policy.allowWrite ? [workspace] : [])])],
          readwritePaths: [sandboxTemp, ...(policy.allowWrite ? [workspace] : [])],
          clearPolicyOnExit: true,
        },
        network: { egress: { default: 'deny' }, ingress: { default: 'deny' } },
        timeoutMs: options.timeout ? options.timeout * 1000 : undefined,
      };
      const capabilities = mxc.probe(request);
      if (capabilities.tier !== 'base-container') throw new Error(`MXC native ProcessContainer cannot serve this request: ${capabilities.error || 'unsupported policy'}`);
      options.signal?.throwIfAborted();
      child = await mxc.spawn(request, { telemetry: { enabled: false } });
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
