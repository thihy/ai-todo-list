import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { launchApp } from './helpers';
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };

test('installs and reinstalls the Office plugin without restarting', async () => {
  test.skip(!process.env.TODO_E2E_DOCUMENT_PLUGINS, 'Requires the thin release build and local plugin payloads');
  test.setTimeout(120_000);
  const { app, win, dataDir } = await launchApp({ compactWindow: { enabled: false } });
  const action = (action: 'status' | 'install' | 'remove') =>
    win.evaluate(request => window.todoList.app.documentPlugins(request), { action, id: 'office' as const });
  try {
    const archive = resolve('dist', `ai-todo-list-plugin-office-${version}.zip`);
    const installed = resolve(dirname(dataDir), 'document-plugins', 'office');
    const { packaged, resourcesPath } = await app.evaluate(({ app }) => ({
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
    }));
    if (packaged) {
      expect(existsSync(resolve(resourcesPath, 'licenses/opendesk-office/LICENSE'))).toBe(true);
      expect(existsSync(resolve(resourcesPath, 'licenses/opendesk-office/NOTICE'))).toBe(true);
    } else {
      expect(existsSync(archive)).toBe(true);
    }
    await app.evaluate(({ dialog }, { packaged, archive }) => {
      dialog.showOpenDialog = async () => {
        if (packaged) throw new Error('Bundled plugins must install without a file picker');
        return { canceled: false, filePaths: [archive] };
      };
    }, { packaged, archive });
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
        editors: { office: packaged },
        catalog: { office: { name: 'Office', contribution: { editorEntries: [
          expect.objectContaining({ documentKinds: ['docx'] }),
          expect.objectContaining({ documentKinds: ['xlsx'] }),
          expect.objectContaining({ documentKinds: ['pptx'] }),
        ] } } },
      },
    });
    if (!packaged) expect(await action('install')).toMatchObject({ ok: true, data: { editors: { office: true } } });
    for (const page of ['office-word.html', 'office-sheets.html', 'office-slides.html']) {
      expect(existsSync(resolve(installed, page))).toBe(true);
    }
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
        const view = win.locator('.docs-workspace__editor webview');
        await expect(view).toBeVisible();
        await expect(view).toHaveAttribute('src', new RegExp(`office-${format}\\.html`));
        await expect.poll(() => app.evaluate(async ({ webContents }, format) => {
          const guest = webContents.getAllWebContents().find(contents =>
            contents.getType() === 'webview' && contents.getURL().includes(`office-${format}.html`));
          return guest ? guest.executeJavaScript(
            "document.querySelector('.autosave-toggle input')?.checked ? 'ready' : document.body.innerText || 'loading'",
          ) : 'no guest';
        }, format), { timeout: 20_000, message: label }).toBe('ready');
        const getGuestId = () => app.evaluate(({ webContents }, format) =>
          webContents.getAllWebContents().find(contents =>
            contents.getType() === 'webview' && contents.getURL().includes(`office-${format}.html`))?.id,
        format);
        const guestId = await getGuestId();
        expect(guestId).toBeDefined();
        await win.getByRole('button', { name: '全屏编辑', exact: true }).click();
        await expect(win.locator('.docs-workspace--workspace-expanded')).toBeVisible();
        expect(await getGuestId()).toBe(guestId);
        await win.getByRole('button', { name: '退出全屏', exact: true }).click();
        await expect(win.locator('.docs-workspace--workspace-expanded')).toHaveCount(0);
        expect(await getGuestId()).toBe(guestId);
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
    expect(await action('remove')).toMatchObject({ ok: true, data: { editors: { office: false } } });
    expect(existsSync(installed)).toBe(false);
    expect(await action('install')).toMatchObject({ ok: true, data: { editors: { office: true } } });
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
    win.evaluate(request => window.todoList.app.documentPlugins(request), { action, id });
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
    expect(await action('status')).toMatchObject({ ok: true, data: { managed: true, drawing: false, mindmap: false } });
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
      const archive = resolve('dist', `ai-todo-list-plugin-${id}-${version}.zip`);
      expect(existsSync(archive)).toBe(true);
      await app.evaluate(({ dialog }, archive) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [archive] });
      }, archive);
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
      expect(existsSync(resolve(dirname(dataDir), 'document-plugins', id))).toBe(false);
      await win.locator('.docs-workspace__editor').getByRole('button', { name: '安装' + label + '插件' }).click();
      await expect(win.locator(canvas)).toBeVisible();
    }
  } finally {
    await app.close();
  }
});
