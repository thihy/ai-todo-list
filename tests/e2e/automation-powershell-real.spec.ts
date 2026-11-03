import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, openAiPane } from './helpers';

test('configured local model executes a PowerShell automation in an isolated workspace', async () => {
  test.skip(!process.env.TODO_E2E_REAL_AI_CONFIG, 'Explicit opt-in local model validation');
  test.setTimeout(180000);
  const h = await launchApp({ compactWindow: { enabled: false } });
  try {
    await openAiPane(h.win);
    await expect(h.win.getByRole('button', { name: '新建对话', exact: true })).toBeEnabled({ timeout: 30000 });
    const started = await h.win.evaluate(async () => {
      const settings = await window.todoList.settings.set({ shellExecutionMode: 'direct' });
      if (!settings.ok) throw Error(settings.message);
      const item = await window.todoList.automation.save({
        name: 'PowerShell 实机验证', enabled: false, permissionPreset: 'danger-full-access', timezone: 'Asia/Shanghai', schedule: { kind: 'interval', minutes: 60 },
        prompt: "现在执行此验证，不要创建待办或再次创建自动化。必须实际调用 pwsh 执行：Set-Content -LiteralPath './automation-runtime-proof.txt' -Value 'REAL_MODEL_POWERSHELL_OK' -Encoding UTF8; Get-Content -LiteralPath './automation-runtime-proof.txt'。这是已授权的完全访问验证，仅在当前工作区写入这个验证文件。成功后简短报告命令输出；失败如实报告，不要只给执行计划。",
      });
      if (!item.ok) throw Error(item.message);
      const run = await window.todoList.automation.run(item.data.id);
      if (!run.ok) throw Error(run.message); return run.data;
    });
    await expect.poll(async () => {
      const snapshot = await h.win.evaluate(() => window.todoList.automation.list());
      return snapshot.ok ? snapshot.data.runs.find(run => run.id === started.id)?.status : 'unavailable';
    }, { timeout: 150000 }).not.toBe('running');
    const snapshot = await h.win.evaluate(() => window.todoList.automation.list());
    if (!snapshot.ok) throw Error(snapshot.message);
    const run = snapshot.data.runs.find(run => run.id === started.id)!;
    const history = await h.win.evaluate(id => window.todoList.conversation.history(id), run.conversationId!);
    const tools = history.ok ? history.data.turns.filter(turn => turn.type === 'tool') : [];
    writeFileSync(test.info().outputPath('real-automation-receipt.json'), JSON.stringify({ status: run.status, result: run.result, tools }, null, 2));
    expect(run.status, run.result).toBe('succeeded');
    expect(readFileSync(join(h.dataDir, 'ai-workspace', 'automation-runtime-proof.txt'), 'utf8')).toContain('REAL_MODEL_POWERSHELL_OK');
    expect(tools.some(turn => turn.type === 'tool' && turn.name === 'pwsh' && turn.ok)).toBe(true);
  } finally { await h.app.close(); }
});
