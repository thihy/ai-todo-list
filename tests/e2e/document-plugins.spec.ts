import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { launchApp, openAiPane } from './helpers';
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };

test('installs and reinstalls the Office plugin without restarting', async () => {
  test.skip(!process.env.TODO_E2E_DOCUMENT_PLUGINS, 'Requires the thin release build and local plugin payloads');
  test.setTimeout(120_000);
  const { app, win, dataDir } = await launchApp({ compactWindow: { enabled: false } });
  const action = (action: 'status' | 'install' | 'remove') =>
    win.evaluate(request => window.todoList.app.pluginPackages(request), { action, id: 'office' as const });
  try {
    const installed = resolve(dirname(dataDir), 'plugin-packages', 'office');
    const { packaged, resourcesPath } = await app.evaluate(({ app }) => ({
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
    }));
    if (packaged) {
      expect(existsSync(resolve(resourcesPath, 'licenses/opendesk-office/LICENSE'))).toBe(true);
      expect(existsSync(resolve(resourcesPath, 'licenses/opendesk-office/NOTICE'))).toBe(true);
    }
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = async () => {
        throw new Error('Bundled plugins must install without a file picker');
      };
    });
    await app.evaluate(({ app, session }) => {
      const officeSession = session.fromPartition('office-editor');
      const requests: string[] = [];
      Object.assign(officeSession, { officeNetworkRequests: requests });
      officeSession.webRequest.onBeforeRequest(
        { urls: ['http://*/*', 'https://*/*'] },
        ({ url }, callback) => {
          requests.push(new URL(url).origin);
          callback({ cancel: true });
        },
      );
      app.on('web-contents-created', (_event, contents) => {
        const errors: string[] = [];
        contents.on('console-message', (details, _level, message) => errors.push(details.message ?? message));
        contents.on('preload-error', (_event, _path, error) => errors.push(error.message));
        Object.assign(contents, { officeTestErrors: errors });
      });
    });
    expect(await action('status')).toMatchObject({
      ok: true,
      data: {
        managed: true,
        packages: {
          office: {
            installed: true,
            metadata: {
              name: 'Office',
              contribution: {
                editorEntries: [
                  expect.objectContaining({ documentKinds: ['docx'] }),
                  expect.objectContaining({ documentKinds: ['xlsx'] }),
                  expect.objectContaining({ documentKinds: ['pptx'] }),
                ],
              },
            },
          },
          drawing: { installed: true },
          mindmap: { installed: true },
        },
      },
    });
    for (const page of ['office-word.html', 'office-sheets.html', 'office-slides.html']) {
      expect(existsSync(resolve(installed, page))).toBe(true);
    }
    const pptMasterLicense = resolve(installed, 'licenses/ppt-master.txt');
    expect(existsSync(pptMasterLicense)).toBe(true);
    expect(readFileSync(pptMasterLicense, 'utf8')).toContain(
      'Copyright (c) 2025-2026 Hugo He',
    );
    const pptMasterSkill = resolve(installed, 'skills/office_ppt_master/SKILL.md');
    expect(existsSync(pptMasterSkill)).toBe(true);
    expect(readFileSync(pptMasterSkill, 'utf8')).toContain(
      'upstream_version: "6.10.1"',
    );
    try {
      await win.evaluate(async () => {
        await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
        const task = await window.todoList.todo.create({ title: 'Office fixture' });
        if (!task.ok) throw new Error(task.message);
        location.hash = '/todo/' + task.data.id;
      });
      for (const [label, format] of [['Word', 'word'], ['Excel', 'sheets'], ['PPT', 'slides']]) {
        await win.getByRole('button', { name: '新增文档', exact: true }).click();
        await win.getByRole('button', { name: label, exact: true }).click();
        const view = win.locator('.docs-workspace__pane.is-active webview');
        await expect(view).toBeVisible();
        await expect(view).toHaveAttribute('src', new RegExp(`office-${format}\\.html`));
        const waitForEditorReady = () => expect.poll(() => app.evaluate(async ({ webContents }, format) => {
          const guest = webContents.getAllWebContents().find(contents =>
            contents.getType() === 'webview' && contents.getURL().includes(`office-${format}.html`));
          return guest ? guest.executeJavaScript(
            "document.querySelector('.autosave-toggle input')?.checked ? 'ready' : document.body.innerText || 'loading'",
          ) : 'no guest';
        }, format), { timeout: 20_000, message: label }).toBe('ready');
        await waitForEditorReady();
        const getGuestId = () => app.evaluate(({ webContents }, format) =>
          webContents.getAllWebContents().find(contents =>
            contents.getType() === 'webview' && contents.getURL().includes(`office-${format}.html`))?.id,
        format);
        if (format === 'sheets') {
          const guestId = await getGuestId();
          await win.getByRole('tab', { name: '进展', exact: true }).click();
          await win.getByRole('tab', { name: /Excel_/ }).click();
          await expect(view).toBeVisible();
          await waitForEditorReady();
          expect(await getGuestId()).toBe(guestId);
        }
        const taskInfo = win.locator('.editor-pane__section--basic');
        const fullscreen = win.locator('.task-detail--fullscreen');
        await expect(taskInfo).toBeVisible();
        await win.getByRole('button', { name: '全屏编辑', exact: true }).click();
        await expect(fullscreen.locator('.docs-workspace__pane.is-active webview')).toBeVisible();
        await expect(taskInfo).toBeHidden();
        await waitForEditorReady();
        await fullscreen.locator('.docs-workspace').getByRole('button', { name: '退出全屏', exact: true }).click();
        await expect(fullscreen).toHaveCount(0);
        await expect(taskInfo).toBeVisible();
        await waitForEditorReady();
        const guestId = await getGuestId();
        if (format === 'slides') {
          await app.evaluate(async ({ webContents }, id) => {
            const guest = webContents.fromId(id!);
            if (!guest) throw new Error('PPT editor unavailable');
            await guest.executeJavaScript(`
              window.testClipboardKeys = [];
              window.addEventListener('keydown', event => {
                if (!event.ctrlKey && !event.metaKey) return;
                if (!['c', 'v'].includes(event.key.toLowerCase())) return;
                window.testClipboardKeys.push(event.key.toLowerCase());
                event.preventDefault();
                event.stopImmediatePropagation();
              }, { capture: true });
            `);
            guest.focus();
            const modifiers: Electron.KeyboardInputEvent['modifiers'] =
              process.platform === 'darwin' ? ['meta'] : ['control'];
            for (const keyCode of ['C', 'V']) {
              guest.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
              guest.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
            }
          }, guestId);
          await expect.poll(() => app.evaluate(({ webContents }, id) =>
            webContents.fromId(id!)?.executeJavaScript('window.testClipboardKeys'), guestId),
          ).toEqual(['c', 'v']);
        }
      }
    } catch (error) {
      await test.info().attach('Office window text', {
        body: JSON.stringify(await app.evaluate(({ webContents }) => webContents.getAllWebContents()
          .filter(contents => /\/office-(word|sheets|slides)\.html\b/.test(contents.getURL()))
          .map(contents => [new URL(contents.getURL()).pathname, Reflect.get(contents, 'officeTestErrors')]))),
        contentType: 'text/plain',
      });
      throw error;
    }
    expect(await action('remove')).toMatchObject({ ok: true, data: { packages: { office: { installed: false } } } });
    expect(existsSync(installed)).toBe(false);
    expect(await action('install')).toMatchObject({ ok: true, data: { packages: { office: { installed: true } } } });
    expect(await app.evaluate(({ session }) =>
      Reflect.get(session.fromPartition('office-editor'), 'officeNetworkRequests'),
    )).toEqual([]);
  } finally {
    await app.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (/\/office-(word|sheets|slides)\.html\b/.test(window.webContents.getURL())) window.destroy();
      }
    });
    await app.close();
  }
});

test('loads independently installed editors and preserves documents on removal', async () => {
  test.skip(!process.env.TODO_E2E_DOCUMENT_PLUGINS, 'Requires the thin release build and local plugin payloads');
  test.setTimeout(90_000);
  const { app, win, dataDir } = await launchApp({ compactWindow: { enabled: false } });
  const action = (action: 'status' | 'install' | 'remove', id?: 'drawing' | 'mindmap') =>
    win.evaluate(request => window.todoList.app.pluginPackages(request), { action, id });
  const refreshPluginStatus = async () => {
    const taskHash = await win.evaluate(() => {
      const hash = location.hash;
      location.hash = '/settings';
      return hash;
    });
    const settings = win.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByRole('button', { name: '插件管理', exact: true }).click();
    await settings.getByRole('button', { name: '刷新状态' }).click();
    await expect(settings.getByRole('button', { name: '刷新状态' })).toBeEnabled();
    await settings.getByRole('button', { name: '关闭', exact: true }).click();
    await win.evaluate(hash => { location.hash = hash; }, taskHash);
  };
  try {
    expect(await action('status')).toMatchObject({ ok: true, data: {
      managed: true,
      packages: { drawing: { installed: true }, mindmap: { installed: true } },
    } });
    await expect(action('remove', 'drawing')).resolves.toMatchObject({ ok: true });
    await expect(action('remove', 'mindmap')).resolves.toMatchObject({ ok: true });
    await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '插件测试任务' });
      if (!task.ok) throw new Error(task.message);
      location.hash = '/todo/' + task.data.id;
    });
    const add = win.getByRole('button', { name: '新增文档', exact: true });
    await add.click();
    await expect(win.getByRole('button', { name: '绘图', exact: true })).toHaveCount(0);
    await expect(win.getByRole('button', { name: '思维导图', exact: true })).toHaveCount(0);
    await win.getByRole('button', { name: 'Markdown文档', exact: true }).click();
    await expect(win.getByRole('tab', { name: /文档/ })).toBeVisible();

    for (const [id, label, canvas] of [
      ['mindmap', '思维导图', '[aria-label="思维导图画布"]'],
      ['drawing', '绘图', '.docs-workspace__excalidraw .excalidraw'],
    ] as const) {
      expect(await action('install', id)).toMatchObject({ ok: true });
      await refreshPluginStatus();
      await add.click();
      await win.getByRole('button', { name: label, exact: true }).click();
      await expect(win.locator(canvas)).toBeVisible();
      const tab = win.getByRole('tab', { name: new RegExp(label) });
      await expect(tab).toBeVisible();
      await win.locator('.docs-workspace__editor').getByRole('button', { name: '版本历史' }).click();
      const versions = win.locator('.document-versions-dialog');
      await versions.getByRole('button', { name: '创建版本', exact: true }).click();
      await versions.getByLabel('版本描述').fill('插件版本预览');
      await versions.getByRole('button', { name: '创建版本', exact: true }).click();
      const preview = versions.locator('.document-versions-canvases');
      await expect(id === 'drawing' ? preview.locator('.excalidraw') : preview.getByText('思维导图', { exact: true })).toBeVisible();
      await versions.getByRole('button', { name: '关闭' }).click();
      expect(await action('remove', id)).toMatchObject({ ok: true });
      await refreshPluginStatus();
      await tab.click();
      await expect(win.locator(canvas)).toHaveCount(0);
      expect(existsSync(resolve(dirname(dataDir), 'plugin-packages', id))).toBe(false);
      await win.locator('.docs-workspace__editor').getByRole('button', { name: '安装' + label + '插件' }).click();
      await expect(win.locator(canvas)).toBeVisible();
    }
  } finally {
    await app.close();
  }
});

test('AI edits Word, Excel and PPT through the installed Office MCP', async () => {
  test.skip(!process.env.TODO_E2E_DOCUMENT_PLUGINS, 'Requires the thin release build and local plugin payloads');
  test.setTimeout(240_000);
  let serverError = '';
  let advertised: string[] = [];
  let wordAfter = '';
  let sheetAfter = '';
  let slidesAfter = '';
  let slidesComposeAfter = '';

  const messageText = (value: unknown): string => {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) {
      return value.map(part => (
        part && typeof part === 'object' && 'text' in part
          ? String(part.text)
          : ''
      )).join('');
    }
    return JSON.stringify(value ?? '');
  };
  const parseTool = (message: { content?: unknown }) => {
    const raw = messageText(message.content).replace(/^Error:\s*/, '');
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return { raw } as Record<string, unknown>;
    }
  };
  const server = createServer((request, result) => {
    void (async () => {
      if (request.method === 'GET') {
        result.end(JSON.stringify({ data: [] }));
        return;
      }
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw) as {
        tools?: Array<{ function: { name: string } }>;
        messages?: Array<{ role?: string; content?: unknown }>;
      };
      const messages = body.messages ?? [];
      const lastUserIndex = messages.findLastIndex(message => message.role === 'user');
      const turnMessages = messages.slice(lastUserIndex + 1);
      const tools = turnMessages.filter(message => message.role === 'tool');
      const prompt = messages[lastUserIndex]
        ? messageText(messages[lastUserIndex]?.content)
        : '';
      let call: { name: string; arguments: Record<string, unknown> } | undefined;

      if (body.tools?.length) {
        advertised = body.tools.map(tool => tool.function.name);
        const inspectResult = parseTool(tools[0] ?? { content: '{}' });
        const session = typeof inspectResult['session'] === 'string'
          ? inspectResult['session']
          : undefined;

        if (prompt.includes('OFFICE_WORD_EDIT')) {
          if (tools.length === 0) {
            call = { name: 'office_inspect', arguments: {} };
          } else if (tools.length === 1) {
            call = {
              name: 'word_read_document',
              arguments: { session },
            };
          } else if (tools.length === 2) {
            const read = parseTool(tools[1]!);
            call = {
              name: 'word_edit_document',
              arguments: {
                session,
                revision: read['revision'],
                operation: 'insert_content',
                afterBlockIndex: -1,
                html: '<h1>OFFICE_WORD_MARKER</h1><p>由本地 MCP 编辑。</p>',
              },
            };
          } else if (tools.length === 3) {
            call = { name: 'office_save', arguments: { session } };
          } else if (tools.length === 4) {
            call = { name: 'word_read_document', arguments: { session } };
          } else if (tools.length >= 5) {
            wordAfter = messageText(tools.at(-1)?.content);
          }
        } else if (prompt.includes('OFFICE_EXCEL_EDIT')) {
          if (tools.length === 0) {
            call = { name: 'office_inspect', arguments: {} };
          } else if (tools.length === 1) {
            call = {
              name: 'sheet_read_workbook',
              arguments: { session },
            };
          } else if (tools.length === 2) {
            const read = parseTool(tools[1]!);
            const content = read['content'];
            const context = content && typeof content === 'object'
              ? (content as Record<string, unknown>)['context']
              : undefined;
            const sheetId = context && typeof context === 'object'
              ? (context as Record<string, unknown>)['sheetId']
              : undefined;
            call = {
              name: 'sheet_edit_workbook',
              arguments: {
                session,
                revision: read['revision'],
                ops: [
                  {
                    op: 'set_cell',
                    sheetId,
                    address: 'A1',
                    value: 'OFFICE_EXCEL_MARKER',
                  },
                  { op: 'set_cell', sheetId, address: 'B1', value: 2 },
                  { op: 'set_cell', sheetId, address: 'B2', value: 3 },
                  {
                    op: 'set_cell',
                    sheetId,
                    address: 'B3',
                    value: '=SUM(B1:B2)',
                  },
                ],
              },
            };
          } else if (tools.length === 3) {
            call = { name: 'office_save', arguments: { session } };
          } else if (tools.length === 4) {
            call = {
              name: 'sheet_read_workbook',
              arguments: { session, addresses: ['A1', 'B3'] },
            };
          } else if (tools.length >= 5) {
            sheetAfter = messageText(tools.at(-1)?.content);
          }
        } else if (prompt.includes('OFFICE_PPT_EDIT')) {
          if (tools.length === 0) {
            call = { name: 'office_inspect', arguments: {} };
          } else if (tools.length === 1) {
            call = {
              name: 'slides_get_capabilities',
              arguments: {
                topics: ['inspection'],
                detail: 'summary',
                operation: 'read',
              },
            };
          } else if (tools.length === 2) {
            call = {
              name: 'slides_read_presentation',
              arguments: { session },
            };
          } else if (tools.length === 3) {
            const read = parseTool(tools[2]!);
            call = {
              name: 'slides_compose_presentation',
              arguments: {
                session,
                revision: read['revision'],
                presentation: {
                  mode: 'replace',
                  theme: { preset: 'fresh' },
                  slides: [
                    {
                      layout: 'cover',
                      eyebrow: 'OFFICE_PPT_MARKER',
                      title: '由 PPT Master 工作流生成的演示文稿',
                      subtitle: '通过 GenOffice 原生元素写入。',
                    },
                    {
                      layout: 'metrics',
                      title: '质量与效率同时提升',
                      metrics: [
                        { value: '1×', label: '一次结构化生成' },
                        { value: '100%', label: '原生可编辑' },
                      ],
                    },
                  ],
                },
              },
            };
          } else if (tools.length === 4) {
            slidesComposeAfter = messageText(tools[3]?.content);
            call = {
              name: 'slides_read_presentation',
              arguments: { session },
            };
          } else if (tools.length >= 5) {
            slidesAfter = messageText(tools.at(-1)?.content);
          }
        }
      }

      const delta = call
        ? {
            role: 'assistant',
            tool_calls: [{
              index: 0,
              id: `office-${tools.length}`,
              type: 'function',
              function: {
                name: call.name,
                arguments: JSON.stringify(call.arguments),
              },
            }],
          }
        : {
            role: 'assistant',
            content: prompt.includes('OFFICE_WORD_EDIT')
              ? 'OFFICE_WORD_OK'
              : prompt.includes('OFFICE_EXCEL_EDIT')
                ? 'OFFICE_EXCEL_OK'
                : prompt.includes('OFFICE_PPT_EDIT')
                  ? 'OFFICE_PPT_OK'
                  : 'Office 验证',
          };
      const frame = (value: unknown, finishReason: string | null) =>
        `data: ${JSON.stringify({
          id: 'office-test',
          object: 'chat.completion.chunk',
          model: 'office-test',
          created: 1,
          choices: [{
            index: 0,
            delta: value,
            finish_reason: finishReason,
          }],
        })}\n\n`;
      result.writeHead(200, { 'Content-Type': 'text/event-stream' });
      result.write(frame(delta, null));
      result.write(frame({}, call ? 'tool_calls' : 'stop'));
      result.end('data: [DONE]\n\n');
    })().catch(error => {
      serverError = String(error);
      if (!result.headersSent) result.writeHead(500);
      result.end(serverError);
    });
  });
  await new Promise<void>(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const port = (server.address() as { port: number }).port;
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });

  try {
    const archive = resolve('dist', `ai-todo-list-plugin-office-${version}.zip`);
    await app.evaluate(({ dialog }, pluginArchive) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [pluginArchive],
      });
    }, archive);
    const action = (value: 'status' | 'install') =>
      win.evaluate(request => window.todoList.app.pluginPackages(request), {
        action: value,
        id: 'office' as const,
      });
    if (!(await action('status')).ok) throw new Error('Office plugin status failed');
    expect(await action('install')).toMatchObject({
      ok: true,
      data: { packages: { office: { installed: true } } },
    });

    await openAiPane(win);
    await win.evaluate(async portValue => {
      await window.todoList.settings.set({
        provider: 'custom',
        customProviderId: 'office-test',
        customProviders: [{
          id: 'office-test',
          name: 'Office Test',
          protocol: 'openai',
          baseUrl: `http://127.0.0.1:${portValue}/v1`,
          apiKey: 'test',
          model: 'office-test',
        }],
      });
      const task = await window.todoList.todo.create({ title: 'Office MCP 验证' });
      if (!task.ok) throw new Error(task.message);
      location.hash = `/todo/${task.data.id}`;
    }, port);
    const guide = win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) {
      await guide.getByRole('button', { name: '关闭', exact: true }).click();
    }

    const createAndWait = async (label: string, format: string) => {
      await win.getByRole('button', { name: '新增文档', exact: true }).click();
      await win.getByRole('button', { name: label, exact: true }).click();
      const view = win.locator('.docs-workspace__pane.is-active webview');
      await expect(view).toBeVisible();
      await expect(view).toHaveAttribute(
        'src',
        new RegExp(`office-${format}\\.html`),
      );
      await expect.poll(() => app.evaluate(async ({ webContents }, kind) => {
        const guest = webContents.getAllWebContents().find(contents =>
          contents.getType() === 'webview'
          && contents.getURL().includes(`office-${kind}.html`));
        return guest ? guest.executeJavaScript(
          "document.querySelector('.autosave-toggle input')?.checked ? 'ready' : document.body.innerText || 'loading'",
        ) : 'no guest';
      }, format), { timeout: 30_000, message: label }).toBe('ready');
    };
    const ask = async (prompt: string) => {
      const result = await win.evaluate(async ({ prompt: text }) => {
        const conversation = await window.todoList.conversation.create({
          title: text,
        });
        if (!conversation.ok) throw new Error(conversation.message);
        const conversationId = conversation.data.conversation.id;
        await window.todoList.aiPermissionPreset.set({
          conversationId,
          preset: 'danger-full-access',
        });
        return window.todoList.ai.ask({
          conversationId,
          prompt: text,
          history: [],
        });
      }, { prompt, portValue: port });
      expect(result.ok).toBe(true);
      return result.ok ? result.data.content ?? '' : '';
    };

    await createAndWait('Word', 'word');
    expect(await ask('OFFICE_WORD_EDIT：请修改当前 Word。')).toContain(
      'OFFICE_WORD_OK',
    );
    expect(advertised).toEqual(expect.arrayContaining([
      'office_inspect',
      'word_read_document',
      'word_edit_document',
      'office_save',
    ]));
    expect(wordAfter).toContain('OFFICE_WORD_MARKER');

    await createAndWait('Excel', 'sheets');
    expect(await ask('OFFICE_EXCEL_EDIT：请修改当前 Excel。')).toContain(
      'OFFICE_EXCEL_OK',
    );
    expect(advertised).toEqual(expect.arrayContaining([
      'sheet_read_workbook',
      'sheet_edit_workbook',
    ]));
    expect(sheetAfter).toContain('OFFICE_EXCEL_MARKER');
    expect(sheetAfter).toContain('5');

    await createAndWait('PPT', 'slides');
    expect(await ask('OFFICE_PPT_EDIT：请修改当前 PPT。')).toContain(
      'OFFICE_PPT_OK',
    );
    expect(advertised).toEqual(expect.arrayContaining([
      'slides_get_capabilities',
      'slides_read_presentation',
      'slides_edit_presentation',
      'slides_compose_presentation',
    ]));
    expect(slidesAfter, slidesComposeAfter).toContain('OFFICE_PPT_MARKER');
    expect(serverError).toBe('');
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>(resolveClose => server.close(() => resolveClose()));
  }
});
