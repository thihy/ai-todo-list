import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp, createConversation, askViaIpc } from './helpers';

test('AI discovers the bundled skill and native handlers, configures Outlook and saves a link visible in the UI', async () => {
  test.setTimeout(90000);
  const root = mkdtempSync(join(tmpdir(), 'app-links-ai-'));
  const requests: any[] = [];
  let taskId = '';
  let step = 0;
  let installed: any;
  let discovery: any;
  let skills: any;
  let mode: 'configure' | 'readonly' = 'configure';
  let denied: unknown;
  let protocol: any;
  const decode = (value: any): any => {
    if (Array.isArray(value)) return decode(value.find((block) => block.type === 'text')?.text);
    if (typeof value === 'string') {
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    }
    return value;
  };
  const server = createServer(async (request, response) => {
    if (request.method === 'GET') {
      response.end(JSON.stringify({ data: [] }));
      return;
    }
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const payload = JSON.parse(raw);
    requests.push(payload);
    const results = new Map(
      payload.messages
        .filter((item: any) => item.role === 'tool')
        .map((item: any) => [item.tool_call_id, decode(item.content)]),
    );
    skills = results.get('skills') ?? skills;
    discovery = results.get('discover') ?? discovery;
    installed = results.get('install') ?? installed;
    denied = results.get('denied') ?? denied;
    protocol = results.get('protocol') ?? protocol;
    const actions =
      mode === 'readonly'
        ? [
            ['readonly-discover', 'appLink_discover', {}],
            ['denied', 'appLink_installPreset', { presetId: 'slack' }],
          ]
        : [
            ['skills', 'skill_list', {}],
            [
              'guidance',
              'read',
              {
                path: join(
                  process.cwd(),
                  'resources',
                  'ai',
                  'skills',
                  'application-connections',
                  'SKILL.md',
                ),
              },
            ],
            ['existing', 'appLink_list', {}],
            ['presets', 'appLink_presets', {}],
            ['discover', 'appLink_discover', {}],
            ['protocol', 'appLink_inspectProtocol', { scheme: discovery?.candidates?.[0]?.scheme }],
            ['install', 'appLink_installPreset', { presetId: 'outlook' }],
            [
              'preview',
              'appLink_preview',
              {
                appId: installed?.application?.id,
                templateId: installed?.application?.templates?.[0]?.id,
                parametersJson: '{"to":"user+tag@example.com"}',
              },
            ],
            [
              'save',
              'appLink_linkAdd',
              {
                todoId: taskId,
                appId: installed?.application?.id,
                templateId: installed?.application?.templates?.[0]?.id,
                parametersJson: '{"to":"user+tag@example.com"}',
                title: '联系客户',
              },
            ],
            ['readback', 'appLink_linkList', { todoId: taskId }],
          ];
    const action = actions[step++];
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const emit = (delta: unknown, reason: string | null) =>
      response.write(
        `data: ${JSON.stringify({ id: 'app-links-ai', model: 'fixture', choices: [{ index: 0, delta, finish_reason: reason }], usage: { prompt_tokens: 500, completion_tokens: 20, total_tokens: 520 } })}\n\n`,
      );
    if (action) {
      emit(
        {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: action[0],
              type: 'function',
              function: { name: action[1], arguments: JSON.stringify(action[2]) },
            },
          ],
        },
        null,
      );
      emit({}, 'tool_calls');
    } else {
      emit({ role: 'assistant', content: '应用链接联调完成' }, null);
      emit({}, 'stop');
    }
    response.end('data: [DONE]\n\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const config = join(root, 'config.json');
  writeFileSync(
    config,
    JSON.stringify({
      provider: 'custom',
      customProviderId: 'app-links',
      customProviders: [
        {
          id: 'app-links',
          name: 'Local integration fixture',
          protocol: 'openai',
          baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
          apiKey: 'fixture',
          model: 'fixture',
        },
      ],
    }),
  );
  const handle = await launchApp({ aiConfigPath: config, compactWindow: { enabled: false } });
  try {
    const conversationId = await createConversation(handle.win, '应用发现联调');
    taskId = await handle.win.evaluate(async (id) => {
      const permission = await window.todoList.aiPermissionPreset.set({
        conversationId: id,
        preset: 'danger-full-access',
      });
      if (!permission.ok) throw Error(permission.message);
      const result = await window.todoList.todo.create({ title: '联系客户' });
      if (!result.ok) throw Error(result.message);
      return result.data.id;
    }, conversationId);
    const outcome = await askViaIpc(handle.win, {
      conversationId,
      prompt: '扫描本机支持 DeepLink 的应用，配置 Outlook，并给已有待办添加用户提供的收件人链接。',
      timeoutMs: 60000,
    });
    expect(outcome.ipc.ok, JSON.stringify(outcome)).toBe(true);
    expect(step).toBe(11);
    expect(skills).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'application-connections' })]),
    );
    expect(discovery).toMatchObject({ supported: true, candidates: expect.any(Array) });
    expect(discovery.candidates.length).toBeGreaterThan(0);
    expect(protocol).toMatchObject({
      supported: true,
      registered: true,
      scheme: discovery.candidates[0].scheme,
    });
    const declared = requests[0].tools.map((tool: any) => tool.function.name);
    for (const name of [
      'appLink_list',
      'appLink_presets',
      'appLink_discover',
      'appLink_inspectProtocol',
      'appLink_installPreset',
      'appLink_preview',
      'appLink_linkAdd',
    ])
      expect(declared).toContain(name);
    expect(JSON.stringify(requests[0].messages)).toContain('application-connections');
    const state = await handle.win.evaluate(
      async (id) => ({
        apps: await window.todoList.appLink.list(),
        links: await window.todoList.link.list(id),
      }),
      taskId,
    );
    expect(state.apps.ok && state.apps.data).toEqual([
      expect.objectContaining({ name: 'Outlook' }),
    ]);
    expect(state.links.ok && state.links.data).toEqual([
      expect.objectContaining({
        title: '联系客户',
        url: 'https://outlook.office.com/mail/deeplink/compose?to=user%2Btag%40example.com',
      }),
    ]);
    await handle.win.evaluate(() => {
      location.hash = '/settings';
    });
    const settings = handle.win.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByRole('button', { name: '链接', exact: true }).click();
    await expect(settings.locator('.link-settings__identity h2')).toHaveText('Outlook');
    await expect(settings.locator('.link-settings__template')).toHaveCount(3);
    await settings.screenshot({ path: test.info().outputPath('ai-configured-outlook.png') });
    await settings.getByRole('button', { name: '关闭', exact: true }).click();
    await handle.win.evaluate((id) => {
      location.hash = '/todo/' + id;
    }, taskId);
    await expect(handle.win.locator('.app-instance')).toContainText('联系客户');
    await handle.win.screenshot({ path: test.info().outputPath('ai-created-task-link.png') });
    mode = 'readonly';
    step = 0;
    await handle.win.evaluate(async (id) => {
      const result = await window.todoList.aiPermissionPreset.set({
        conversationId: id,
        preset: 'read-only',
      });
      if (!result.ok) throw Error(result.message);
    }, conversationId);
    const readonly = await askViaIpc(handle.win, {
      conversationId,
      prompt: '只读模式验证：扫描可以执行，但不得安装 Slack。',
      timeoutMs: 30000,
    });
    expect(readonly.ipc.ok, JSON.stringify(readonly)).toBe(true);
    expect(String(denied)).toContain('只读');
    const after = await handle.win.evaluate(() => window.todoList.appLink.list());
    expect(after.ok && after.data.map((item) => item.name)).toEqual(['Outlook']);
  } finally {
    await handle.app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});
