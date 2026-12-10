import { expect, test } from '@playwright/test';
import { drawingFileId } from '@ai-todo/contracts';
import { installDocumentPlugin, launchApp } from './helpers';

test('opens one document in an independent AI-bound window', async () => {
  test.setTimeout(60_000);
  const handle = await launchApp();
  const { app, win } = handle;
  try {
    const fixture = await win.evaluate(async () => {
      await window.todoList.settings.set({
        lastPlanGuideDate: new Date().toLocaleDateString('sv-SE'),
      });
      const task = await window.todoList.todo.create({ title: '独立窗口任务' });
      if (!task.ok) throw new Error(task.message);
      const document = await window.todoList.document.create({
        todoId: task.data.id,
        title: '独立文档',
        kind: 'note_md',
      });
      if (!document.ok) throw new Error(document.message);
      const tabId = `d:${document.data.fileName}`;
      await window.todoList.todo.setSelectedDoc(task.data.id, tabId);
      location.hash = `/todo/${task.data.id}`;
      return { todoId: task.data.id, fileName: document.data.fileName, tabId };
    });

    await expect(win.getByRole('tab', { name: /独立文档/ })).toBeVisible();
    await win.getByRole('button', { name: '在独立窗口中打开', exact: true }).click();

    await expect.poll(
      () => app.windows().find(page => page.url().includes('#/document-window'))?.url(),
      { timeout: 15_000 },
    ).toContain('#/document-window');
    const detached = app.windows().find(page => page.url().includes('#/document-window'));
    if (!detached) throw new Error('detached document window missing');
    await detached.waitForLoadState('domcontentloaded');

    await expect(detached.locator('.docs-workspace--single')).toBeVisible();
    await expect(detached.locator('.docs-workspace__tabbar')).toHaveCount(0);
    await expect(detached.getByLabel('对话历史')).toBeHidden();
    await expect(detached.getByLabel('新建对话')).toBeHidden();
    await expect(detached.getByRole('button', { name: '自动化', exact: true })).toHaveCount(0);
    await expect(detached.getByRole('button', { name: '技能', exact: true })).toHaveCount(0);

    await expect(win.getByText('已在独立窗口打开', { exact: true })).toBeVisible();
    await expect(win.getByText('聚焦独立窗口', { exact: true })).toBeVisible();
    await expect(win.getByRole('tab', { name: /独立文档/ })).toBeVisible();

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find(window => window.webContents.getURL().includes('#/document-window'))
        ?.close();
    });
    await expect.poll(
      () => app.windows().filter(page => page.url().includes('#/document-window')).length,
      { timeout: 15_000 },
    ).toBe(0);

    await expect(win.getByText('已在独立窗口打开', { exact: true })).toHaveCount(0);
    await expect(win.locator('.docs-workspace__tabbar')).toBeVisible();
    expect(fixture.fileName).toContain('.md');
    expect(fixture.tabId).toBe(`d:${fixture.fileName}`);
  } finally {
    await app.close().catch(() => undefined);
  }
});

test('opens every document type in an independent window', async () => {
  test.setTimeout(120_000);
  const handle = await launchApp({ compactWindow: { enabled: false } });
  const { app, win } = handle;
  try {
    for (const id of ['drawing', 'mindmap', 'office'] as const) {
      await installDocumentPlugin(app, win, id);
    }

    const fixture = await win.evaluate(async () => {
      await window.todoList.settings.set({
        lastPlanGuideDate: new Date().toLocaleDateString('sv-SE'),
      });
      const task = await window.todoList.todo.create({ title: '独立窗口全类型测试' });
      if (!task.ok) throw new Error(task.message);
      const created = [];
      for (const [kind, title] of [
        ['note_md', 'Markdown 文档'],
        ['drawing', '绘图文档'],
        ['mindmap', '思维导图'],
        ['docx', 'Word 文档'],
        ['xlsx', 'Excel 工作簿'],
        ['pptx', 'PowerPoint 演示文稿'],
      ] as const) {
        const document = await window.todoList.document.create({
          todoId: task.data.id,
          title,
          kind,
        });
        if (!document.ok) throw new Error(`${kind}: ${document.message}`);
        created.push(document.data);
      }
      const drawing = created.find(document => document.kind === 'drawing');
      if (!drawing) throw new Error('drawing fixture missing');
      const saved = await window.todoList.document.write(
        task.data.id,
        drawing.fileName,
        JSON.stringify({
          type: 'excalidraw',
          version: 2,
          source: 'document-windows-e2e',
          elements: [],
          appState: {},
          files: {},
        }),
      );
      if (!saved.ok) throw new Error(saved.message);
      const listed = await window.todoList.document.list(task.data.id);
      if (!listed.ok) throw new Error(listed.message);
      return { todoId: task.data.id, documents: listed.data.files };
    });

    const runs = [
      'progress',
      'note_md',
      'drawing',
      'mindmap',
      'docx',
      'xlsx',
      'pptx',
      'docx',
      'xlsx',
      'pptx',
    ];
    const waitForOfficeReady = async (page: string) => {
      await expect.poll(() => app.evaluate(async ({ webContents }, marker) => {
        const guest = webContents.getAllWebContents().find(contents =>
          contents.getType() === 'webview' && contents.getURL().includes(marker));
        return guest
          ? guest.executeJavaScript(
            "document.querySelector('.autosave-toggle input')?.checked ? 'ready' : (document.body.innerText || 'loading')",
          )
          : 'no guest';
      }, page), { timeout: 30_000 }).toBe('ready');
    };
    for (const kind of runs) {
      const document = fixture.documents.find(item => item.kind === kind);
      if (!document) throw new Error(`missing document kind ${kind}`);
      const tabId = kind === 'drawing'
        ? `g:${drawingFileId(fixture.todoId, document.fileName)}`
        : `d:${document.fileName}`;
      const officePage = kind === 'docx'
        ? 'office-word.html'
        : kind === 'xlsx'
          ? 'office-sheets.html'
          : kind === 'pptx'
            ? 'office-slides.html'
            : null;
      const opened = await win.evaluate(async request =>
        window.todoList.documentWindow.open(request), {
        todoId: fixture.todoId,
        fileName: document.fileName,
        documentKind: document.kind,
        tabId,
      });
      if (!opened.ok) throw new Error(`${kind}: ${opened.message}`);

      await expect.poll(
        () => app.windows().filter(page => page.url().includes('#/document-window')).length,
        { timeout: 15_000 },
      ).toBe(1);
      const detached = app.windows().find(page => page.url().includes('#/document-window'));
      if (!detached) throw new Error(`${kind}: detached window missing`);
      await detached.waitForLoadState('domcontentloaded');
      await expect(detached.locator('.docs-workspace--single')).toBeVisible();
      await expect(detached.locator('.aipane--document-bound')).toBeVisible();
      await expect(detached.getByText('Failed to register protocol: app', { exact: true }))
        .toHaveCount(0);
      await expect(detached.getByText(/Attempted to register a second handler/))
        .toHaveCount(0);

      if (kind === 'progress' || kind === 'note_md') {
        await expect(detached.locator('.md-editor')).toBeVisible();
      } else if (kind === 'drawing') {
        await expect(detached.locator('.excalidraw')).toBeVisible();
      } else if (kind === 'mindmap') {
        await expect(detached.getByLabel('思维导图画布')).toBeVisible();
      } else {
        await expect(detached.locator('webview')).toHaveAttribute('src', new RegExp(officePage!));
        await waitForOfficeReady(officePage!);
      }

      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
          .find(window => window.webContents.getURL().includes('#/document-window'))
          ?.close();
      });
      await expect.poll(
        () => app.windows().filter(candidate => candidate.url().includes('#/document-window')).length,
        { timeout: 15_000 },
      ).toBe(0);
    }
  } finally {
    await app.close().catch(() => undefined);
  }
});
