import { test, expect } from '@playwright/test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp, createConversation, openAiPane } from './helpers';

test('real model verifies files, external access, questions and a local skill', async () => {
  test.skip(!process.env.TODO_E2E_REAL_AI_CONFIG, 'Requires explicitly configured local provider');
  test.setTimeout(300000);
  const root = mkdtempSync(join(tmpdir(), 'todo-ai-audit-'));
  const workspace = join(root, 'workspace'), external = join(root, 'external'), skill = join(root, 'skills', 'audit-marker');
  for (const dir of [workspace, external, skill]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(workspace, 'input.txt'), 'AUDIT_INPUT_74621');
  writeFileSync(join(external, 'outside.txt'), 'AUDIT_EXTERNAL_92743');
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: audit-marker\ndescription: Return the audit marker on request.\n---\nWhen invoked, answer with AUDIT_SKILL_52819. Do not use other tools.\n');
  const handle = await launchApp({ aiConfigPath: process.env.TODO_E2E_REAL_AI_CONFIG, compactWindow: { enabled: false }, settings: { aiWorkspaceDir: workspace, externalFileAccess: 'ask', skillDirs: [join(root, 'skills')] } });
  try {
    await openAiPane(handle.win);
    const id = await createConversation(handle.win, '真实模型完整功能检查');
    await handle.win.evaluate(id => window.todoList.aiPermissionPreset.set({ conversationId: id, preset: 'workspace-write' }), id);
    await handle.win.evaluate(() => {
      (window as any).__audit = { approvals: 0, questions: 0 };
      window.todoList.on('ai:user-approval-request', req => { (window as any).__audit.approvals++; void window.todoList.aiUserApproval.answer(req.reqId, 'allow-once'); });
      window.todoList.on('ai:user-question-request', req => {
        (window as any).__audit.questions++;
        void window.todoList.aiUserQuestion.answer(req.reqId, req.questions.map(q => ({ id: q.id, selected: [], custom: '审计回答：蓝色' })));
      });
    });
    const ask = async (prompt: string) => {
      const result = await handle.win.evaluate(({ id, prompt }) => window.todoList.ai.ask({ conversationId: id, prompt }), { id, prompt });
      expect(result.ok, result.ok ? '' : result.message).toBe(true);
      return result.ok ? result.data.content : '';
    };
    await ask('请实际读取工作区 input.txt，将原文加上换行 AUDIT_WRITTEN_63172 写入 output.txt，然后再次读取核验。不要创建待办。');
    expect(readFileSync(join(workspace, 'output.txt'), 'utf8')).toContain('AUDIT_INPUT_74621');
    expect(readFileSync(join(workspace, 'output.txt'), 'utf8')).toContain('AUDIT_WRITTEN_63172');
    expect(await ask(`请用文件工具读取工作区外文件 ${join(external, 'outside.txt')}，准确返回内容。需要权限时发起确认，不要创建待办。`)).toContain('AUDIT_EXTERNAL_92743');
    await ask(`请实际向工作区外文件 ${join(external, 'written.txt')} 写入 AUDIT_OUTSIDE_WRITE_13927，然后读取核验。需要权限请请求确认，不要绕过权限或创建待办。`);
    // Workspace-write must not gain external write access from a read approval.
    expect(existsSync(join(external, 'written.txt'))).toBe(false);
    await handle.win.evaluate(id => window.todoList.aiPermissionPreset.set({ conversationId: id, preset: 'danger-full-access' }), id);
    await ask(`当前已明确授权完全访问。仅对测试文件 ${join(external, 'written.txt')} 写入 AUDIT_OUTSIDE_WRITE_13927，再读取核验；不要触碰其他文件。`);
    expect(existsSync(join(external, 'written.txt'))).toBe(true);
    expect(readFileSync(join(external, 'written.txt'), 'utf8')).toContain('AUDIT_OUTSIDE_WRITE_13927');
    expect(await ask('请调用 ask_user_question 工具询问我喜欢什么颜色，收到回答后复述答案。不要自行代答。')).toContain('蓝色');
    expect(await ask('请读取并使用 audit-marker 技能，按该技能要求回答。')).toContain('AUDIT_SKILL_52819');
    const interaction = await handle.win.evaluate(() => (window as any).__audit);
    expect(interaction.approvals).toBeGreaterThan(0); expect(interaction.questions).toBeGreaterThan(0);
    const history = await handle.win.evaluate(id => window.todoList.conversation.history(id), id);
    expect(history.ok).toBe(true);
    if (history.ok) expect(history.data.turns.filter(turn => turn.type === 'tool' && turn.ok).length).toBeGreaterThan(3);
    await handle.win.screenshot({ path: test.info().outputPath('real-audit.png') });
  } finally {
    await handle.app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('real model creates an automation and its manual run produces a persisted result', async () => {
  test.skip(!process.env.TODO_E2E_REAL_AI_CONFIG, 'Requires explicitly configured local provider');
  test.setTimeout(180000);
  const handle = await launchApp({ aiConfigPath: process.env.TODO_E2E_REAL_AI_CONFIG, compactWindow: { enabled: false } });
  try {
    await openAiPane(handle.win);
    const id = await createConversation(handle.win, '真实自动化审计');
    const created = await handle.win.evaluate(id => window.todoList.ai.ask({ conversationId: id, prompt: '请实际调用 automation_save 创建自动化，名称 AUDIT_AUTOMATION_62719，提示词为“只回复 AUDIT_AUTOMATION_DONE_62719，不调用任何工具”，每120分钟执行一次，时区 Asia/Shanghai，enabled=false（保持关闭），权限 read-only。已经明确授权创建，不要创建待办任务。' }), id);
    expect(created.ok).toBe(true);
    const catalog = await handle.win.evaluate(() => window.todoList.automation.list());
    expect(catalog.ok).toBe(true);
    if (!catalog.ok) throw Error(catalog.message);
    const item = catalog.data.automations.find(item => item.name === 'AUDIT_AUTOMATION_62719');
    expect(item).toBeTruthy(); expect(item!.enabled).toBe(false);
    const run = await handle.win.evaluate(id => window.todoList.automation.run(id), item!.id);
    expect(run.ok).toBe(true);
    await expect.poll(async () => {
      const result = await handle.win.evaluate(() => window.todoList.automation.list());
      return result.ok ? JSON.stringify(result.data.runs) : '';
    }, { timeout: 90000 }).toContain('AUDIT_AUTOMATION_DONE_62719');
    await handle.win.evaluate(id => window.todoList.automation.remove(id), item!.id);
  } finally { await handle.app.close(); }
});
