import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  APP_SERVICE_KEYS,
  type AutomationSchedulerService,
} from '@ai-todo/contracts';
import {
  createApplicationRuntime,
  type ApplicationRuntime,
} from '@ai-todo/kernel';
const mocks = vi.hoisted(() => ({ handlers: new Map<string, Function>(), ask: vi.fn(), ready: true, send: vi.fn() }));
vi.mock('../../packages/desktop/app/main/ipc/router', () => ({
  register: (name: string, fn: Function) => {
    mocks.handlers.set(name, fn);
    return async () => mocks.handlers.delete(name);
  },
  collectIpcHandlerContributions: (install: () => void) => {
    const contributions: Array<{ id: string; value: Function }> = [];
    const previous = mocks.handlers;
    void previous;
    const originalSet = mocks.handlers.set.bind(mocks.handlers);
    mocks.handlers.set = (name: string, value: Function) => {
      contributions.push({ id: name, value });
      return mocks.handlers;
    };
    try {
      install();
      return contributions;
    } finally {
      mocks.handlers.set = originalSet;
    }
  },
  registerHandlers: (contributions: Array<{ id: string; value: Function }>) => {
    for (const contribution of contributions) {
      mocks.handlers.set(contribution.id, contribution.value);
    }
    return async () => {
      for (const contribution of contributions) {
        mocks.handlers.delete(contribution.id);
      }
    };
  },
  okResult: (data: unknown) => ({ ok: true, data }),
  failResult: (code: string, message: string) => ({ ok: false, code, message }),
}));
vi.mock('../../packages/desktop/app/main/logger', () => ({ logger: { error: vi.fn() } }));
vi.mock('../../packages/desktop/app/main/ipc/ai-handlers', () => ({ askAi: mocks.ask }));
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: mocks.send } }] } }));
import { createAutomationRuntimePlugin } from '../../packages/desktop/app/main/automation/service';
import { assistantToolDefinitions } from '../../packages/desktop/app/main/automation/tools';

describe('automation AI integration', () => {
  let directory: string;
  let application: ApplicationRuntime | undefined;
  let stop: (() => Promise<void>) | undefined;
  const create = vi.fn();
  const setPermissionPreset = vi.fn().mockReturnValue(true);
  const call = (name: string, req?: unknown) => mocks.handlers.get(`automation.${name}`)!(undefined, req);
  beforeEach(() => {
    vi.clearAllMocks(); mocks.handlers.clear(); mocks.ready = true;
    directory = mkdtempSync(join(tmpdir(), 'automation-service-'));
    create.mockReturnValue({ id: 'database-generated-conversation' });
    setPermissionPreset.mockReturnValue(true);
    mocks.ask.mockResolvedValue({ ok: true, data: { content: '周报完成' } });
  });
  afterEach(async () => {
    await stop?.();
    rmSync(directory, { recursive: true, force: true });
  });
  const setup = async () => {
    application = await createApplicationRuntime();
    await application.ctx.plugin({
      name: 'automation-test-services',
      apply(ctx) {
        ctx.provide(APP_SERVICE_KEYS.settings, {
          getDataDir: () => directory,
        } as never);
        ctx.provide(APP_SERVICE_KEYS.startup, {
          snapshot: () => ({ ai: { status: mocks.ready ? 'ready' : 'loading' } }),
        } as never);
      },
    });
    await application.ctx.plugin(
      createAutomationRuntimePlugin({ create, setPermissionPreset } as never),
    );
    stop = async () => {
      await application?.dispose();
      application = undefined;
    };
  };
  const scheduler = (): AutomationSchedulerService => {
    const service = application?.ctx.get(APP_SERVICE_KEYS.automationScheduler);
    if (!service) throw new Error('automation scheduler is unavailable');
    return service;
  };
  const save = () => call('save', { input: { name: '周报', prompt: '使用周报 Skill 读取 D:\\Work\\Report.md', timezone: 'Asia/Shanghai', enabled: false,
    schedule: { kind: 'interval', minutes: 60 } } }).data;

  it('routes the saved instruction through the existing AI request implementation with a real conversation', async () => {
    await setup(); const item = save();
    await call('run', { id: item.id });
    await vi.waitFor(() => expect(call('list').data.runs[0].status).toBe('succeeded'));
    expect(create).toHaveBeenCalledWith({ title: '自动化 · 周报', automationId: item.id });
    expect(setPermissionPreset).toHaveBeenCalledWith('database-generated-conversation', 'auto');
    expect(mocks.ask).toHaveBeenCalledWith({ conversationId: 'database-generated-conversation', prompt: '使用周报 Skill 读取 D:\\Work\\Report.md', intent: 'chat' }, { automation: true });
    expect(call('list').data.runs[0]).toMatchObject({ status: 'succeeded', result: '周报完成', conversationId: 'database-generated-conversation' });
    expect(mocks.send).toHaveBeenCalledWith('app:data-changed', { scope: 'conversations' });
    expect(mocks.send.mock.calls.filter(call => call[0] === 'app:data-changed' && call[1]?.scope === 'conversations')).toHaveLength(2);
  });

  it('uses the same scheduler for conversational tools and UI management', async () => {
    await setup();
    const tools = assistantToolDefinitions(scheduler());
    const saveTool = tools.find((tool) => tool.name === 'automation_save')!;
    const saved = await saveTool.execute({ name: '对话创建', prompt: '汇总今日待办', timezone: 'Asia/Shanghai', scheduleJson: '{"kind":"cron","expression":"0 9 * * 1-5"}', enabled: true } as never) as { id: string };
    expect(mocks.send).toHaveBeenCalledWith('app:data-changed', { scope: 'automations' });
    expect(call('list').data.automations).toEqual([expect.objectContaining({ id: saved.id, name: '对话创建' })]);
    mocks.send.mockClear();
    await saveTool.execute({ id: saved.id, name: '已修改', prompt: '整理今日未完成事项', timezone: 'Asia/Shanghai', scheduleJson: '{"kind":"interval","minutes":60}', enabled: false } as never);
    expect(mocks.send).toHaveBeenCalledWith('app:data-changed', { scope: 'automations' });
    expect(call('list').data.automations[0]).toMatchObject({ id: saved.id, name: '已修改', enabled: false, prompt: '整理今日未完成事项' });
    mocks.send.mockClear();
    await tools.find((tool) => tool.name === 'automation_remove')!.execute({ id: saved.id } as never);
    expect(mocks.send).toHaveBeenCalledWith('app:data-changed', { scope: 'automations' });
    expect(call('list').data.automations).toHaveLength(0);
  });

  it.each(['auto', 'read-only', 'workspace-write', 'danger-full-access'])('pins %s before starting the AI', async permissionPreset => {
    await setup(); const base = save();
    const item = call('save', { id: base.id, input: { ...base, permissionPreset } }).data;
    mocks.ask.mockImplementation(async () => {
      expect(setPermissionPreset).toHaveBeenCalledWith('database-generated-conversation', permissionPreset);
      return { ok: true, data: { content: 'done' } };
    });
    await call('run', { id: item.id });
    await vi.waitFor(() => expect(call('list').data.runs[0].status).toBe('succeeded'));
  });

  it('does not start AI when permission application fails', async () => {
    await setup(); const item = save(); setPermissionPreset.mockReturnValue(false);
    await call('run', { id: item.id });
    expect(mocks.ask).not.toHaveBeenCalled();
    expect(call('list').data.runs[0]).toMatchObject({ status: 'failed', conversationId: 'database-generated-conversation' });
  });

  it('stays running until the AI result arrives and then publishes completed history', async () => {
    await setup(); const item = save();
    let finish!: (value: unknown) => void;
    mocks.ask.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const running = call('run', { id: item.id });
    await vi.waitFor(() => expect(mocks.ask).toHaveBeenCalledOnce());
    expect(call('list').data.runs[0]).toMatchObject({ status: 'running' });
    expect(mocks.send.mock.calls.filter(call => call[1]?.scope === 'conversations')).toHaveLength(1);
    finish({ ok: true, data: { content: 'AI 实际执行完成' } });
    await running;
    await vi.waitFor(() => expect(call('list').data.runs[0].status).toBe('succeeded'));
    expect(call('list').data.runs[0]).toMatchObject({ status: 'succeeded', result: 'AI 实际执行完成' });
    expect(mocks.send.mock.calls.filter(call => call[1]?.scope === 'conversations')).toHaveLength(2);
  });

  it('preserves the conversation reference and records an AI failure', async () => {
    await setup(); const item = save(); mocks.ask.mockResolvedValue({ ok: false, message: '请设置 API Key' });
    await call('run', { id: item.id });
    await vi.waitFor(() => expect(call('list').data.runs[0].status).toBe('failed'));
    expect(call('list').data.runs[0]).toMatchObject({ status: 'failed', result: '请设置 API Key', conversationId: 'database-generated-conversation' });
    expect(mocks.send.mock.calls.filter(call => call[0] === 'app:data-changed' && call[1]?.scope === 'conversations')).toHaveLength(2);
  });
  it('does not announce a catalog change when a tool rejects invalid input', async () => {
    await setup(); mocks.send.mockClear();
    await expect(assistantToolDefinitions(scheduler()).find((tool) => tool.name === 'automation_save')!.execute({ name: '无效', prompt: '整理任务', timezone: 'invalid', scheduleJson: '{"kind":"interval","minutes":60}', enabled: true } as never)).rejects.toThrow();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(call('list').data.automations).toHaveLength(0);
  });

  it('reports malformed saved data without stopping core services or starting AI', async () => {
    writeFileSync(join(directory, 'ai-automations.json'), '{broken'); await setup();
    expect(application?.ctx.get(APP_SERVICE_KEYS.settings, true)).toBeDefined();
    expect(scheduler()).toMatchObject({ available: false });
    expect(call('list')).toMatchObject({ ok: false, code: 'automation_unavailable' });
    expect(mocks.ask).not.toHaveBeenCalled();
  });

  it('registers optional IPC only while the plugin is active', async () => {
    await setup();
    expect(mocks.handlers.has('automation.list')).toBe(true);
    await stop?.();
    stop = undefined;
    expect(mocks.handlers.has('automation.list')).toBe(false);
  });
});
