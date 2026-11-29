import { test, expect } from '@playwright/test';
import { readdirSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { launchApp } from './helpers';

/**
 * 打包产物的数据目录布局冒烟。
 *
 * 2.0.1 起数据目录根下只允许三类东西：todos/（任务数据）、ai-workspace/
 * （AI 工作区）、以及少量状态文件。任何根级遗留目录（drawings/、
 * inbox-attachments/、pi-sdk/ 之类）都不该在启动后被重新造出来。
 */
test('booting leaves only the three data kinds in the data root', async () => {
  const handle = await launchApp();
  try {
    // 等主窗口真的挂上 —— 只看 IPC 可用不够，要确认启动流程跑完了。
    await expect(handle.win.getByRole('button', { name: '新建对话', exact: true })).toBeEnabled({ timeout: 30000 });

    const entries = readdirSync(handle.dataDir, { withFileTypes: true });
    const allowed = new Set(['todos', 'ai-workspace', 'pet-agent']);
    const allowedFiles = new Set(['ai-automations.json']);
    for (const entry of entries) {
      if (entry.isDirectory()) {
        expect(allowed.has(entry.name), `unexpected data directory: ${entry.name}`).toBe(true);
      } else {
        expect(allowedFiles.has(entry.name), `unexpected data file: ${entry.name}`).toBe(true);
      }
    }

    // 旧版根级目录必须不存在。
    for (const legacy of ['drawings', 'inbox-attachments', 'pi-sdk', 'dsh_workspace', 'dsh_sessions', 'dsh_attachments']) {
      expect(existsSync(join(handle.dataDir, legacy)), `legacy directory must not exist: ${legacy}`).toBe(false);
    }

    // 任务目录与 AI 工作区必须在。
    expect(existsSync(join(handle.dataDir, 'todos'))).toBe(true);
    expect(existsSync(join(handle.dataDir, 'ai-workspace'))).toBe(true);

    const destination = join(dirname(handle.dataDir), 'backup-smoke');
    mkdirSync(destination);
    const backup = await handle.win.evaluate(path => window.todoList.app.backupCreate(path), destination);
    expect(backup.ok).toBe(true);
    if (backup.ok) expect(existsSync(backup.data.path)).toBe(true);
  } finally {
    await handle.app.close();
  }
});
