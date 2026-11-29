import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSkillsFromDir } from '@earendil-works/pi-coding-agent';
import { TodoRepo } from '../../packages/desktop/app/main/files/todo-repo';
import { LinkAppStore } from '../../packages/desktop/app/main/settings/link-app-store';
import { SettingsStore } from '../../packages/desktop/app/main/settings/store';
import { LinkStore } from '../../packages/desktop/app/main/files/documents';
import {
  createSdkDomainTools,
  type SdkDomainTools,
} from '../../packages/desktop/app/main/ai/sdk-domain-tools';
import type { DomainToolDeps } from '../../packages/desktop/app/main/ai/domain-types';
import { AIContributionHost } from '@ai-todo/ai';
import { TaskMetaStore } from '../../packages/desktop/app/main/files/task-meta';
import { TaskDirectoryStore } from '../../packages/desktop/app/main/files/task-directories';
import { APP_LINK_PRESETS, renderAppLink, validateApplication } from '../../packages/desktop/app/shared/app-links';
import { tierFor } from '../../packages/desktop/app/shared/permission-tiers';
import { presentToolCall } from '../../packages/desktop/app/shared/tool-presentation';

const broadcast = vi.hoisted(() => vi.fn());
vi.mock('../../packages/desktop/app/main/ipc/broadcast', () => ({ broadcastDataChanged: broadcast }));
vi.mock('electron', () => ({
  app: { getApplicationNameForProtocol: () => 'fixture' },
  shell: { openExternal: vi.fn() },
}));

describe('application tools exposed through the real SDK adapter', () => {
  let repo: TodoRepo;
  let settingsDir: string;
  let settings: SettingsStore;
  let allowed = true;
  const authorize = vi.fn(async () => allowed);
  let tools: SdkDomainTools;
  let runtime: ReturnType<typeof createSdkDomainTools>;
  let taskMeta: TaskMetaStore;
  let links: LinkStore;
  const call = async (name: string, args = {}) =>
    (
      await tools
        .find((tool) => tool.name === name)!
        .execute('call', args, new AbortController().signal, undefined, {} as never)
    ).details as any;
  beforeEach(async () => {
    const todosDir = join(mkdtempSync(join(tmpdir(), 'app-link-tools-todos-')), 'todos');
    taskMeta = new TaskMetaStore(todosDir);
    repo = new TodoRepo(undefined, { store: taskMeta });
    // 应用链接配置在配置文件里 —— AI 工具和设置界面必须共用同一个 store。
    settingsDir = mkdtempSync(join(tmpdir(), 'app-link-tools-'));
    settings = new SettingsStore(settingsDir);
    allowed = true;
    vi.clearAllMocks();
    const directories = new TaskDirectoryStore(todosDir, taskMeta);
    links = new LinkStore(taskMeta);
    const deps = {
      repo,
      md: {},
      drawings: {},
      conversations: {},
      settings,
      attachmentsDir: '',
      taskMeta,
    } as unknown as DomainToolDeps;
    const services = {
      get: () => undefined,
      waterfall: async () => undefined,
    };
    const capabilities = new AIContributionHost({
      authorizeTool: request => authorize(
        request.tool.name,
        request.args,
        request.signal as AbortSignal,
      ),
    });
    runtime = createSdkDomainTools(deps, services, capabilities);
    tools = await runtime.createForSession(
      {},
      authorize,
      async blocks => blocks as never,
      services,
    );
  });
  afterEach(async () => {
    await runtime.dispose();
    rmSync(settingsDir, { recursive: true, force: true });
  });

  it('configures presets in the same store and repeats without overwriting user edits', async () => {
    const first = await call('appLink_installPreset', { presetId: 'obsidian' });
    const apps = new LinkAppStore(settings);
    const { pinned: _pinned, lastUsedAt: _last, ...config } = first.application;
    config.name = '我的知识库';
    apps.save(config);
    const again = await call('appLink_installPreset', { presetId: 'obsidian' });
    expect(again.created).toBe(false);
    expect(again.application.name).toBe('我的知识库');
    expect(apps.list()).toHaveLength(1);
    expect(broadcast).toHaveBeenCalledWith('content');
    expect(await call('appLink_list')).toEqual(apps.list());
  });
  it('uses real IDs, renders from templates, deduplicates and preserves instance snapshots', async () => {
    const { application } = await call('appLink_installPreset', { presetId: 'obsidian' });
    const todo = repo.create({ title: '应用工具验收' });
    const args = {
      todoId: todo.id,
      appId: application.id,
      templateId: application.templates[0].id,
      parametersJson: JSON.stringify({ vault: '团队 & 设计', file: '规范/交互' }),
    };
    await expect(call('appLink_linkAdd', { ...args, todoId: 'invented-task' })).rejects.toThrow(
      '待办不存在',
    );
    await expect(call('appLink_linkAdd', { ...args, parametersJson: '{}' })).rejects.toThrow(
      '请填写',
    );
    const preview = await call('appLink_preview', args);
    expect(links.list(todo.id)).toHaveLength(0);
    const first = await call('appLink_linkAdd', args);
    expect(first.link.url).toBe(preview.url);
    expect((await call('appLink_linkAdd', args)).created).toBe(false);
    expect(links.list(todo.id)).toHaveLength(1);
    await call('appLink_remove', { appId: application.id });
    const updated = await call('appLink_linkUpdate', {
      id: first.link.id,
      parametersJson: JSON.stringify({ vault: '团队', file: '新版' }),
    });
    expect(updated.appLink.template.version).toBe(1);
    expect(updated.url).toContain(encodeURIComponent('新版'));
    expect(await call('appLink_linkList', { todoId: todo.id })).toHaveLength(1);
    await call('appLink_linkRemove', { id: first.link.id });
    expect(links.list(todo.id)).toHaveLength(0);
  });
  it('authorization rejects settings and task mutations before executing them', async () => {
    allowed = false;
    await expect(call('appLink_installPreset', { presetId: 'outlook' })).rejects.toThrow(
      'User rejected',
    );
    expect(new LinkAppStore(settings).list()).toHaveLength(0);
    expect(broadcast).not.toHaveBeenCalled();
  });
  it('validates custom saves, preserves preferences and prevents duplicate schemes', async () => {
    const first = await call('appLink_installPreset', { presetId: 'slack' });
    const changed = await call('appLink_save', {
      applicationJson: JSON.stringify({ ...first.application, name: '团队 Slack' }),
    });
    expect(changed.name).toBe('团队 Slack');
    await expect(
      call('appLink_save', {
        applicationJson: JSON.stringify({ ...APP_LINK_PRESETS[0], id: 'invented-config' }),
      }),
    ).rejects.toThrow('应用 ID 不存在');
    const { id: _id, ...duplicate } = APP_LINK_PRESETS.find((app) => app.id === 'slack')!;
    await expect(
      call('appLink_save', { applicationJson: JSON.stringify(duplicate) }),
    ).rejects.toThrow('相同协议');
    const { id: _presetId, ...custom } = structuredClone(APP_LINK_PRESETS[0]!);
    custom.name = '用户提供示例的应用';
    custom.scheme = 'sampleapp';
    custom.source = 'User supplied sampleapp://open example';
    for (const template of custom.templates)
      template.content = template.content.replace('obsidian://', 'sampleapp://');
    const created = await call('appLink_save', { applicationJson: JSON.stringify(custom) });
    expect(created.id).toBeTruthy();
    expect(created.scheme).toBe('sampleapp');
    expect(new LinkAppStore(settings).list()).toHaveLength(2);
  });
  it('loads the bundled skill and every referenced app tool is actually registered with presentation and tiers', async () => {
    const directory = join(process.cwd(), 'resources', 'ai', 'skills');
    const catalog = loadSkillsFromDir({ dir: directory, source: 'application' });
    expect(catalog.skills.some((skill) => skill.name === 'application-connections')).toBe(true);
    const skill = readFileSync(join(directory, 'application-connections', 'SKILL.md'), 'utf8');
    const registered = new Set(tools.map((tool) => tool.name));
    for (const name of new Set(skill.match(/appLink_[A-Za-z]+/g))) {
      expect(registered.has(name), name).toBe(true);
      expect(presentToolCall(name, {}).title).not.toBe(name);
    }
    for (const name of [
      'appLink_list',
      'appLink_presets',
      'appLink_discover',
      'appLink_inspectProtocol',
      'appLink_preview',
      'appLink_linkList',
    ])
      expect(tierFor(name)).toBe('auto');
    for (const name of [
      'appLink_save',
      'appLink_installPreset',
      'appLink_linkAdd',
      'appLink_open',
      'appLink_remove',
    ])
      expect(tierFor(name)).toBe('block');
  });
});

describe('vendor-sourced presets and fixed HTTPS handoffs', () => {
  it('ships Outlook and WorkBuddy together with verified native app presets', () => {
    expect(APP_LINK_PRESETS.map((app) => app.id)).toEqual(
      expect.arrayContaining(['outlook', 'workbuddy', 'obsidian', 'vscode', 'slack', 'telegram']),
    );
    for (const app of APP_LINK_PRESETS) expect(validateApplication(app)).toEqual(app);
    const outlook = APP_LINK_PRESETS.find((app) => app.id === 'outlook')!;
    expect(
      renderAppLink(outlook.templates[0]!, outlook.scheme, { to: 'user+tag@example.com' }),
    ).toBe('https://outlook.office.com/mail/deeplink/compose?to=user%2Btag%40example.com');
    const work = APP_LINK_PRESETS.find((app) => app.id === 'workbuddy')!;
    expect(() => renderAppLink(work.templates[0]!, work.scheme, {})).toThrow('请填写');
    const result = renderAppLink(work.templates[0]!, work.scheme, {
      appId: 'real-app',
      kid: 'real-key',
      message: 'Ab+/=',
      nonce: 'a'.repeat(32),
      timestamp: '1794000000',
      sig: 'signed+/=',
    });
    expect(new URL(result).searchParams.get('message')).toBe('Ab+/=');
    expect(new URL(result).searchParams.get('sig')).toBe('signed+/=');
  });
  it('rejects dynamic hosts, credentials, port and executable URLs', () => {
    const base = structuredClone(APP_LINK_PRESETS[0]!);
    for (const content of [
      'https://{vault}/?file={file}',
      'https://user:pass@example.com/?vault={vault}&file={file}',
      'https://example.com:8080/?vault={vault}&file={file}',
      'javascript:alert(1)',
    ]) {
      base.templates[0]!.content = content;
      expect(() => validateApplication(base)).toThrow();
    }
  });
  it('does not scan after cancellation and parses protocol candidates as data', async () => {
    const { discoverApplications, registrySchemes, inspectProtocol } =
      await import('../../packages/desktop/app/main/app-links/discovery');
    const controller = new AbortController();
    controller.abort();
    await expect(discoverApplications([], controller.signal)).rejects.toThrow();
    await expect(inspectProtocol('slack', controller.signal)).rejects.toThrow();
    await expect(inspectProtocol("bad'; exit")).rejects.toThrow('此协议不能');
    expect(
      registrySchemes(
        'HKEY_CLASSES_ROOT\\workbuddy\nHKEY_CLASSES_ROOT\\javascript\nHKEY_CLASSES_ROOT\\slack\nHKEY_CLASSES_ROOT\\slack',
      ),
    ).toEqual(['workbuddy', 'slack']);
  });
});
