import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { register, okResult, failResult } from '../ipc/router';
import { pickDirectory } from '../ipc/pick-directory';
import { installBundledSkill, installLocalSkill } from './install';
import type { AIRuntimeHost } from '../ai/runtime-host';

function bundledSkillRoot(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'ai', 'skill-packages')
    : join(app.getAppPath(), 'resources', 'ai', 'skill-packages');
}

export function registerSkillHandlers(runtimeHost: AIRuntimeHost): void {
  register('skill.list', async () => {
    const runtime = runtimeHost.current();
    if (!runtime) return failResult('ai_not_ready', 'AI 正在启动，请稍后刷新技能清单');
    return okResult(await runtime.skillCatalog());
  });
  register('skill.install', async (event, req) => {
    let source = req?.source;
    if (!source) {
      try {
        const path = await pickDirectory(BrowserWindow.fromWebContents(event.sender), { title: '选择包含 SKILL.md 的技能文件夹' });
        if (path === null) return okResult(null);
        source = path;
      } catch (error) {
        return failResult('pick_failed', error instanceof Error ? error.message : String(error));
      }
    }
    return okResult(await installLocalSkill(source));
  });
  register('skill.installBundled', async (_event, req) =>
    okResult(await installBundledSkill(req?.name, bundledSkillRoot())),
  );
  register('ai.commands', async () => {
    const runtime = runtimeHost.current();
    if (!runtime) return failResult('ai_not_ready', 'AI 正在启动，请稍后重试');
    // Catalog discovery is read-only and must not allocate an arbitrary agent.
    return okResult(await runtime.commandCatalog());
  });
}
