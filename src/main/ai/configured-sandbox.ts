import { app } from 'electron';
import { stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SettingsStore } from '../settings/store';
import type { SandboxDiagnostic } from '../../shared/shell-execution';
import { globalSkillRoots } from './file-access';
import { createWindowsShellOperations } from './windows-shell';
import { inspectSandboxDirectory } from './sandbox-local-path';

export function configuredShell(settings: SettingsStore, root: string, workspace: string, allowWrite: () => boolean, diagnostic = false, onIsolationTier?: (tier: string) => void) {
  return createWindowsShellOperations({
    // 沙箱临时目录不是用户数据 —— 放在系统临时目录里，数据目录只留
    // ai-workspace / todos / 配置文件三类东西。
    workspace, tempRoot: join(tmpdir(), 'ai-todo-shell-temp'),
    nativeBinaryDir: app.isPackaged ? join(process.resourcesPath, 'ai', 'mxc', process.arch) : undefined,
    executionMode: () => diagnostic ? 'sandbox' : settings.get().shellExecutionMode,
    onIsolationTier,
    policy: () => {
      const current = settings.get();
      const builtin = app.isPackaged ? join(process.resourcesPath, 'ai', 'skills') : join(app.getAppPath(), 'resources', 'ai', 'skills');
      return {
        allowWrite: allowWrite(),
        readonlyPaths: [builtin, ...globalSkillRoots(), ...current.skillDirs, ...current.externalReadDirs],
        readonlyDirectories: current.sandboxReadDirs,
        writableDirectories: current.sandboxWriteDirs,
        networkMode: current.sandboxNetworkMode,
        protectedWritePaths: [root, app.getPath('userData')],
      };
    },
  });
}

export async function checkConfiguredSandbox(settings: SettingsStore, root: string): Promise<SandboxDiagnostic> {
  const workspace = settings.getAIWorkspaceDir();
  const { sandboxReadDirs, sandboxWriteDirs, skillDirs, externalReadDirs, shellExecutionMode: mode } = settings.get();
  const entries = [
    { path: workspace, access: 'workspace' as const },
    ...[...new Set([...sandboxReadDirs, ...skillDirs, ...externalReadDirs])].map(path => ({ path, access: 'read' as const })),
    ...sandboxWriteDirs.map(path => ({ path, access: 'write' as const })),
  ];
  const paths = await Promise.all(entries.map(async entry => {
    try {
      if (entry.access === 'write' || sandboxReadDirs.includes(entry.path)) {
        await inspectSandboxDirectory(entry.path);
        return entry;
      }
      return (await stat(entry.path)).isDirectory() ? entry : { ...entry, issue: '路径不是目录' };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return { ...entry, issue: code === 'ENOENT' || code === 'ENOTDIR' ? '目录不存在' : error instanceof Error ? error.message : String(error) };
    }
  }));
  let isolationTier: string | undefined;
  try {
    let output = '';
    const result = await configuredShell(settings, root, workspace, () => true, true, tier => { isolationTier = tier; })
      .exec("Write-Output 'TODO_SANDBOX_OK'", workspace, { timeout: 8, onData: bytes => { output += bytes.toString('utf8'); } });
    if (result.exitCode !== 0 || !output.includes('TODO_SANDBOX_OK')) throw new Error(`MXC 测试命令未成功（退出码 ${result.exitCode}）`);
    return { mode, workspace, paths, launched: true, isolationTier };
  } catch (error) {
    return { mode, workspace, paths, launched: false, isolationTier, error: error instanceof Error ? error.message : String(error) };
  }
}
