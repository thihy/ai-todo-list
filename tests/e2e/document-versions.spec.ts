import { expect, test as base } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { installDocumentPlugin, launchApp } from './helpers';

const suggestion = '更新文档内容';
const test = base.extend<{ versionModel: { url: string; requests: string[] } }>({
  versionModel: async (_fixtures, use) => {
    const requests: string[] = [];
    const server = createServer(async (request, response) => {
      if (request.method !== 'POST') { response.end(JSON.stringify({ data: [] })); return; }
      let raw = '';
      for await (const chunk of request) raw += chunk;
      requests.push(raw);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (raw.includes('帮当前导图加一个复核分支')) {
        const { messages } = JSON.parse(raw) as { messages: Array<{ role: string; content: string }> };
        const toolMessages = messages.filter(message => message.role === 'tool');
        const context = toolMessages.length === 1 && toolMessages[0].content.startsWith('{')
          ? JSON.parse(toolMessages[0].content) as { revision: string } : undefined;
        const tool = !toolMessages.length ? { name: 'mindmap_getContext', arguments: '{}' }
          : context?.revision ? { name: 'mindmap_reviewProposal', arguments: JSON.stringify({
            revision: context.revision, mode: 'expand', payload: JSON.stringify([{ title: '交付复核', children: [] }]),
          }) } : undefined;
        const chunk = (delta: unknown, finish_reason: string | null) => 'data: ' + JSON.stringify({
          id: 'mindmap-chat', object: 'chat.completion.chunk', model: 'version-test', created: 1,
          choices: [{ index: 0, delta, finish_reason }],
        }) + '\n\n';
        response.write(chunk(tool
          ? { role: 'assistant', tool_calls: [{ index: 0, id: tool.name, type: 'function', function: tool }] }
          : { role: 'assistant', content: '请在画布确认这份建议。' }, null));
        response.write(chunk({}, tool ? 'tool_calls' : 'stop'));
        response.end('data: [DONE]\n\n');
        return;
      }
      let content = suggestion;
      if (raw.includes('补充上线检查')) content = JSON.stringify([{ title: '部署核对', children: [{ title: '验证回滚', children: [] }] }]);
      if (raw.includes('调整验收步骤')) content = JSON.stringify([
        { kind: 'rename', id: 'handbook', title: '准备操作手册' },
        { kind: 'style', id: 'handbook', fillColor: '#ddeeff' },
        { kind: 'reorder', id: 'acceptance', childIds: ['review', 'handbook'] },
      ]);
      if (raw.includes('归类操作手册')) content = JSON.stringify([{ kind: 'move', id: 'handbook', parentId: 'review' }]);
      if (raw.includes('改为横向时间轴')) content = JSON.stringify({
        layout: 'timeline', theme: 'ocean', branchColors: true, reason: '按照发布阶段横向排列，使用蓝色区分评审流程。',
      });
      for (const [delta, finish_reason] of [[{ content }, null], [{}, 'stop']]) {
        response.write('data: ' + JSON.stringify({
          id: 'version-test', model: 'version-test', choices: [{ index: 0, delta, finish_reason }],
        }) + '\n\n');
      }
      response.end('data: [DONE]\n\n');
    });
    const host = Object.values(networkInterfaces()).flat().find(address =>
      address?.family === 'IPv4' && !address.internal && !address.address.startsWith('169.254.'))?.address ?? '127.0.0.1';
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, host, resolve);
    });
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw Error('无法启动测试模型');
      await use({ url: 'http://' + host + ':' + address.port + '/v1', requests });
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  },
});

async function configureVersionModel(win: Awaited<ReturnType<typeof launchApp>>['win'], baseUrl: string) {
  await win.evaluate(async baseUrl => {
    const result = await window.todoList.settings.set({
      provider: 'custom', customProviderId: 'version-test',
      customProviders: [{ id: 'version-test', name: 'Version Test', protocol: 'openai', baseUrl, apiKey: 'test', model: 'version-test' }],
    });
    if (!result.ok) throw Error(result.message);
  }, baseUrl);
  await expect.poll(() => win.evaluate(async () => {
    const health = await window.todoList.ai.health();
    return health.ok ? health.data.ok || health.data.error : health.message;
  })).toBe(true);
}

async function prepareVersionRepo(dataDir: string) {
  const cwd = join(dataDir, 'todos');
  mkdirSync(cwd, { recursive: true });
  execFileSync('git', ['init', '--quiet'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Version Tests'], { cwd });
  execFileSync('git', ['config', 'user.email', 'versions@example.test'], { cwd });
}

test('renders historical mind maps and working copies as read-only diagrams', async () => {
  test.setTimeout(60_000);
  const { app, win } = await launchApp({ compactWindow: { enabled: false } }, prepareVersionRepo);
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '思维导图版本测试' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const document = await window.todoList.document.create({ todoId, title: '方案', kind: 'mindmap' });
      if (!document.ok) throw Error(document.message);
      const fileName = '方案.mindmap';
      for (const theme of ['ocean', 'dusk']) {
        const historic = theme === 'ocean';
        const data = {
          text: '方案', fillColor: historic ? '#1d57a0' : '#6846a1',
          ...(historic ? {
            generalization: [{ uid: 'summary', text: '阶段概要', range: [0, 1] }],
            hyperlink: '#topic:archived-topic',
          } : {}),
        };
        const children = [
          { data: {
            uid: 'first', text: '第一阶段',
            ...(historic ? {
              outerFrame: { groupId: 'group', text: '阶段边界' },
              associativeLineTargets: ['second'], associativeLineText: { second: '阶段依赖' },
              note: '归档备注 <最终>', tag: ['固定范围'], icon: ['progress_2'],
            } : {}),
          }, children: [] },
          { data: { uid: 'second', text: '第二阶段', ...(historic ? { expand: false } : {}) }, children: historic
            ? [{ data: { uid: 'archived-topic', text: '历史细节' }, children: [] }] : [] },
        ];
        const layout = theme === 'ocean' ? 'timeline' : 'verticalTimeline';
        const body = JSON.stringify({ data, children, appearance: { theme, layout } });
        const result = await window.todoList.document.write(todoId, fileName, body);
        if (!result.ok) throw Error(result.message);
        if (theme === 'ocean') {
          const version = await window.todoList.document.versionCreate({ todoId, fileName, description: '初始版本' });
          if (!version.ok) throw Error(version.message);
        }
      }
      location.hash = '/todo/' + todoId;
    });
    await win.getByRole('tab', { name: /方案/ }).click();
    await win.getByRole('button', { name: '版本历史' }).click();
    const dialog = win.getByRole('dialog', { name: '方案 · 版本' });
    const workingCopy = dialog.getByRole('region', { name: '工作副本 思维导图预览' });
    await expect(workingCopy.locator('[fill="#6846a1"]')).toHaveCount(1);
    await dialog.getByRole('button', { name: /v1/ }).click();
    const historical = dialog.getByRole('region', { name: 'v1 思维导图预览' });
    await expect(historical.locator('[fill="#1d57a0"]')).toHaveCount(1);
    await historical.getByText('方案', { exact: true }).dblclick();
    await expect(historical.locator('[contenteditable="true"]')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: '恢复此版本' })).toBeVisible();
    await dialog.getByRole('checkbox', { name: '选择v1' }).check();
    await dialog.getByRole('checkbox', { name: '选择工作副本' }).check();
    await dialog.getByRole('button', { name: '对比所选版本' }).click();
    await expect(historical.locator('[fill="#1d57a0"]')).toHaveCount(1);
    await expect(workingCopy.locator('[fill="#6846a1"]')).toHaveCount(1);
    for (const label of ['阶段概要', '阶段边界', '阶段依赖', '固定范围']) {
      await expect(historical.getByText(label, { exact: true })).toBeVisible();
      await expect(workingCopy.getByText(label, { exact: true })).toHaveCount(0);
    }
    await expect(historical.locator('.smm-node-note')).toHaveCount(1);
    await expect(historical.locator('path[fill="#12BB37"]').first()).toBeVisible();
    await historical.locator('.smm-node-note').hover();
    await expect(historical.getByText('归档备注 <最终>', { exact: true })).toBeVisible();
    await expect(historical.getByText('历史细节', { exact: true })).toHaveCount(0);
    await historical.getByRole('link', { name: '跳转到主题 历史细节' }).click();
    await expect(historical.getByText('历史细节', { exact: true })).toBeVisible();
    const phaseSeparation = async (region: typeof workingCopy, dimension: 'x' | 'y') => {
      const first = await region.getByText('第一阶段', { exact: true }).boundingBox();
      const second = await region.getByText('第二阶段', { exact: true }).boundingBox();
      return first && second ? Math.abs(first[dimension] - second[dimension]) : 0;
    };
    await expect.poll(() => phaseSeparation(historical, 'x')).toBeGreaterThan(10);
    await expect.poll(() => phaseSeparation(workingCopy, 'y')).toBeGreaterThan(10);
    await expect(dialog.locator('pre')).toHaveCount(0);
    await dialog.getByRole('button', { name: '返回版本列表' }).click();
    await dialog.getByRole('button', { name: /v1/ }).click();
    win.once('dialog', confirmation => void confirmation.accept());
    await dialog.getByRole('button', { name: '恢复此版本' }).click();
    await expect(dialog).toBeHidden();
    const canvas = win.getByLabel('思维导图画布');
    await expect(canvas.locator('[fill="#1d57a0"]')).toHaveCount(1);
    await expect(canvas).toHaveCSS('background-color', 'rgb(246, 250, 255)');
    await expect(canvas.getByText('阶段边界', { exact: true })).toBeVisible();
    await win.getByRole('button', { name: '样式', exact: true }).click();
    await expect(win.locator('summary[aria-label^="布局"]')).toContainText('横向时间轴');
    await win.getByRole('button', { name: '版本历史' }).click();
    await expect(dialog.getByRole('button', { name: /v1/ })).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: '选择工作副本' })).toHaveCount(0);
  } finally { await app.close(); }
});

for (const fileName of ['progress.md', '说明.md']) {
  test(fileName + ' records version entries in the document and compares two versions', async ({ versionModel }) => {
    const { app, win } = await launchApp({ compactWindow: { enabled: false } }, prepareVersionRepo);
    try {
      await configureVersionModel(win, versionModel.url);
      const todoId = await win.evaluate(async fileName => {
        await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
        const task = await window.todoList.todo.create({ title: '版本测试' });
        if (!task.ok) throw Error(task.message);
        if (fileName !== 'progress.md') {
          const document = await window.todoList.document.create({ todoId: task.data.id, title: '说明' });
          if (!document.ok) throw Error(document.message);
        }
        location.hash = '/todo/' + task.data.id;
        return task.data.id;
      }, fileName);
      await win.getByRole('tab', { name: fileName === 'progress.md' ? '进展' : /说明/ }).click();
      const body = win.getByRole('textbox', { name: 'Markdown 正文', exact: true });
      for (const [description, content] of [['初稿说明', '# 初稿\n第一阶段'], ['定稿说明', '# 定稿\n第一阶段\n第二阶段']]) {
        await body.fill(content!);
        await win.getByRole('button', { name: '版本历史', exact: true }).click();
        const dialog = win.getByRole('dialog', { name: / · 版本$/ });
        await dialog.getByRole('button', { name: '创建版本', exact: true }).click();
        expect((await dialog.boundingBox())?.height).toBeLessThan(360);
        if (description === '定稿说明') {
          await dialog.getByRole('button', { name: 'AI 生成描述' }).click();
          await expect(dialog.getByLabel('版本描述')).toHaveValue(suggestion);
          expect(versionModel.requests.at(-1)).toContain('# 初稿');
          expect(versionModel.requests.at(-1)).toContain('# 定稿');
        }
        // 版本号自动累加，用户只填描述。
        await dialog.getByLabel('版本描述').fill(description!);
        await dialog.getByRole('button', { name: '创建版本', exact: true }).click();
        await expect(dialog.getByText(description!, { exact: true })).toBeVisible();
        await dialog.getByRole('button', { name: '关闭版本' }).click();
      }
      const result = await win.evaluate(({ todoId, fileName }) => window.todoList.document.versionList({ todoId, fileName }), { todoId, fileName });
      expect(result.ok && result.data.versions.map(version => version.version)).toEqual([2, 1]);
      await win.getByRole('button', { name: '版本历史', exact: true }).click();
      const dialog = win.getByRole('dialog', { name: / · 版本$/ });
      await dialog.getByRole('checkbox', { name: '选择v1' }).check();
      await dialog.getByRole('checkbox', { name: '选择v2' }).check();
      await dialog.getByRole('button', { name: '对比所选版本' }).click();
      await expect(dialog.locator('.document-versions-diff > div')).toHaveCount(2);
      await expect(dialog.locator('.is-removed').filter({ hasText: '# 初稿' })).toBeVisible();
      await expect(dialog.locator('.is-added').filter({ hasText: '第二阶段' })).toBeVisible();
      await dialog.screenshot({ path: test.info().outputPath('comparison.png') });
    } finally { await app.close(); }
  });
}

test('drawing versions share the export action row and open two read-only canvases', async ({ versionModel }) => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } }, prepareVersionRepo);
  try {
    await installDocumentPlugin(app, win, 'drawing');
    await configureVersionModel(win, versionModel.url);
    await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '绘图版本测试' });
      if (!task.ok) throw Error(task.message);
      await window.todoList.drawing.save(task.data.id, { elements: [], appState: {} });
      location.hash = '/todo/' + task.data.id;
    });
    await win.getByRole('tab', { name: /绘图/ }).click();
    const actions = win.getByRole('toolbar', { name: '绘图操作' });
    await expect(actions.getByRole('button', { name: '标注模式' })).toBeEnabled();
    await expect(actions.getByRole('button', { name: '版本历史', exact: true })).toBeVisible();
    await expect(actions.getByRole('button', { name: '导出绘图 PNG' })).toBeVisible();
    await expect(win.locator('.drawing-mode-toolbar')).toHaveCount(0);
    await actions.getByRole('button', { name: '标注模式' }).scrollIntoViewIfNeeded();
    const canvas = win.locator('.excalidraw canvas').first();
    const before = await canvas.boundingBox();
    await actions.getByRole('button', { name: '标注模式' }).click();
    await expect(actions.getByRole('button', { name: '标注模式' })).toHaveAttribute('aria-pressed', 'true');
    expect(await canvas.boundingBox()).toEqual(before);
    await actions.getByRole('button', { name: '标注模式' }).click();
    await expect(actions.getByRole('button', { name: '标注模式' })).toHaveAttribute('aria-pressed', 'false');
    expect(await canvas.boundingBox()).toEqual(before);
    await actions.screenshot({ path: test.info().outputPath('drawing-toolbar.png') });
    for (const description of ['草图说明', '确认稿说明']) {
      await actions.getByRole('button', { name: '版本历史', exact: true }).click();
      const dialog = win.getByRole('dialog', { name: '绘图 · 版本' });
      await dialog.getByRole('button', { name: '创建版本', exact: true }).click();
      expect((await dialog.boundingBox())?.height).toBeLessThan(360);
      if (description === '草图说明') {
        await dialog.screenshot({ path: test.info().outputPath('drawing-create-version.png') });
      }
      await dialog.getByLabel('版本描述').fill(description);
      await dialog.getByRole('button', { name: '创建版本', exact: true }).click();
      await expect(dialog.getByRole('checkbox', { name: '选择v' + (description === '草图说明' ? 1 : 2) })).toBeVisible();
      await dialog.getByRole('button', { name: '关闭版本' }).click();
    }
    await actions.getByRole('button', { name: '版本历史', exact: true }).click();
    const dialog = win.getByRole('dialog', { name: '绘图 · 版本' });
    await expect(dialog.getByRole('checkbox', { name: '选择v2' })).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: '选择工作副本' })).toHaveCount(0);
    await dialog.getByRole('button', { name: '关闭版本' }).click();
    const box = await canvas.boundingBox();
    if (!box) throw Error('绘图画布不可见');
    await win.mouse.click(box.x + 110, box.y + 110);
    await win.keyboard.press('r');
    await win.mouse.move(box.x + 110, box.y + 110);
    await win.mouse.down();
    await win.mouse.move(box.x + 190, box.y + 170, { steps: 4 });
    await win.mouse.up();
    await actions.getByRole('button', { name: '版本历史', exact: true }).click();
    await dialog.getByRole('checkbox', { name: '选择v2' }).check();
    await dialog.getByRole('checkbox', { name: '选择工作副本' }).check();
    await dialog.getByRole('button', { name: '对比所选版本' }).click();
    await expect(dialog.locator('.document-version-canvas .excalidraw')).toHaveCount(2);
    await expect(dialog.getByRole('checkbox', { name: '同步视图' })).toBeChecked();
    await dialog.screenshot({ path: test.info().outputPath('drawing-comparison.png') });
    await dialog.getByRole('button', { name: '返回版本列表' }).click();
    await dialog.getByRole('button', { name: '创建版本', exact: true }).click();
    await dialog.getByRole('button', { name: 'AI 生成描述' }).click();
    await expect(dialog.getByLabel('版本描述')).toHaveValue(suggestion);
    expect(versionModel.requests.at(-1)).toContain('Excalidraw');
    expect(versionModel.requests.at(-1)).toContain('rectangle');
  } finally { await app.close(); }
});

test('reviews AI mind map branches before applying them to the selected topic', async ({ versionModel }) => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    await configureVersionModel(win, versionModel.url);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html'))?.maximize();
    });
    const todoId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: 'AI 导图验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const doc = await window.todoList.document.create({ todoId, title: '上线计划', kind: 'mindmap' });
      if (!doc.ok) throw Error(doc.message);
      const body = { data: { text: '中心主题' }, children: [{ data: { text: '验收', uid: 'acceptance' }, children: [
        { data: { text: '手册', uid: 'handbook' }, children: [] },
        { data: { text: '审阅', uid: 'review' }, children: [] },
      ] }] };
      const write = await window.todoList.document.write(todoId, '上线计划.mindmap', JSON.stringify(body));
      if (!write.ok) throw Error(write.message);
      location.hash = '/todo/' + todoId;
      return todoId;
    });
    await win.locator('[role="tab"][title="上线计划"]').click();
    const canvas = win.getByLabel('思维导图画布');
    const tools = win.getByRole('toolbar', { name: '思维导图工具' });
    await tools.getByRole('button', { name: '适应画布' }).click();
    await canvas.getByText('验收', { exact: true }).click();
    await tools.getByRole('button', { name: 'AI 导图助手' }).click();
    const panel = win.getByRole('form', { name: 'AI 导图助手' });
    await panel.getByLabel('生成要求').fill('补充上线检查');
    await panel.getByRole('button', { name: '生成子主题' }).click();
    await expect(panel.getByRole('region', { name: '子主题预览' })).toContainText('验证回滚');
    await expect(canvas.locator('svg').getByText('部署核对', { exact: true })).toHaveCount(0);
    const request = versionModel.requests.find(body => body.includes('补充上线检查'));
    expect(request).toBeDefined();
    expect(JSON.stringify(JSON.parse(request!).messages)).toContain('验收');
    await panel.getByRole('button', { name: '添加到导图' }).click();
    await expect(canvas.getByText('部署核对', { exact: true })).toBeVisible();
    const readChildren = () => win.evaluate(async id => {
      const read = await window.todoList.document.read(id, '上线计划.mindmap');
      if (!read.ok) throw Error(read.message);
      return JSON.parse(read.data.content).children[0].children;
    }, todoId);
    await expect.poll(async () => (await readChildren())[2]).toMatchObject({ data: { text: '部署核对' },
      children: [{ data: { text: '验证回滚' } }] });
    await tools.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(canvas.getByText('部署核对', { exact: true })).toHaveCount(0);
    await canvas.getByText('验收', { exact: true }).click();
    await tools.getByRole('button', { name: 'AI 导图助手' }).click();
    await panel.getByLabel('操作', { exact: true }).selectOption('edit');
    await panel.getByLabel('生成要求').fill('调整验收步骤');
    await panel.getByRole('button', { name: '生成修改建议' }).click();
    await expect(panel.getByRole('region', { name: '修改预览' })).toContainText('审阅 → 准备操作手册');
    await expect(canvas.locator('svg').getByText('准备操作手册', { exact: true })).toHaveCount(0);
    await panel.getByRole('button', { name: '应用修改' }).click();
    await expect.poll(readChildren).toMatchObject([
      { data: { uid: 'review', text: '审阅' } },
      { data: { uid: 'handbook', text: '准备操作手册', fillColor: '#ddeeff' } },
    ]);
    await tools.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(canvas.getByText('手册', { exact: true })).toBeVisible();
    await tools.getByRole('button', { name: '适应画布' }).click();
    await canvas.getByText('验收', { exact: true }).click();
    await tools.getByRole('button', { name: 'AI 导图助手' }).click();
    await panel.getByLabel('操作', { exact: true }).selectOption('edit');
    await panel.getByLabel('生成要求').fill('归类操作手册');
    await panel.getByRole('button', { name: '生成修改建议' }).click();
    await expect(panel.getByRole('region', { name: '修改预览' })).toContainText('验收 → 审阅');
    await panel.getByRole('button', { name: '应用修改' }).click();
    await expect.poll(readChildren).toMatchObject([
      { data: { uid: 'review' }, children: [{ data: { uid: 'handbook', text: '手册' } }] },
    ]);
    await tools.getByRole('button', { name: '撤销', exact: true }).click();
    await expect.poll(readChildren).toMatchObject([
      { data: { uid: 'handbook' } }, { data: { uid: 'review' } },
    ]);
    await tools.getByRole('button', { name: 'AI 导图助手' }).click();
    await panel.getByLabel('操作', { exact: true }).selectOption('appearance');
    await panel.getByLabel('生成要求').fill('改为横向时间轴');
    await panel.getByRole('button', { name: '生成修改建议' }).click();
    const preview = panel.getByRole('region', { name: '修改预览' });
    await expect(preview).toContainText('向右展开 → 横向时间轴');
    await expect(preview).toContainText('经典绿 → 海洋蓝');
    const readAppearance = () => win.evaluate(async id => {
      const read = await window.todoList.document.read(id, '上线计划.mindmap');
      if (!read.ok) throw Error(read.message);
      return JSON.parse(read.data.content).appearance;
    }, todoId);
    expect(await readAppearance()).toBeUndefined();
    await panel.getByRole('button', { name: '应用修改' }).click();
    await expect.poll(readAppearance).toEqual({ layout: 'timeline', theme: 'ocean', branchColors: true });
    await tools.getByRole('button', { name: '撤销 AI 样式' }).click();
    await expect.poll(readAppearance).toBeUndefined();
  } finally {
    await app.close();
  }
});

test('AI chat stages a suggestion in the current mind map for manual review', async ({ versionModel }) => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    await configureVersionModel(win, versionModel.url);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html'))?.maximize();
    });
    const todoId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '对话导图验证' });
      if (!task.ok) throw Error(task.message);
      const doc = await window.todoList.document.create({ todoId: task.data.id, title: '交付计划', kind: 'mindmap' });
      if (!doc.ok) throw Error(doc.message);
      location.hash = '/todo/' + task.data.id;
      return task.data.id;
    });
    await win.locator('[role="tab"][title="交付计划"]').click();
    const canvas = win.getByLabel('思维导图画布');
    await expect(canvas.getByText('交付计划', { exact: true })).toBeVisible();
    const expandAI = win.getByRole('button', { name: '展开 AI 助手', exact: true });
    if (await expandAI.isVisible()) await expandAI.click();
    const input = win.locator('.aipane__composer textarea');
    await input.fill('帮当前导图加一个复核分支');
    await input.press('Enter');
    const panel = win.getByRole('form', { name: 'AI 导图助手' });
    await expect(panel.getByRole('region', { name: '子主题预览' })).toContainText('交付复核', { timeout: 15000 });
    await expect(canvas.locator('svg').getByText('交付复核', { exact: true })).toHaveCount(0);
    await panel.getByRole('button', { name: '添加到导图' }).click();
    await expect.poll(() => win.evaluate(async id => {
      const result = await window.todoList.document.read(id, '交付计划.mindmap');
      if (!result.ok) throw Error(result.message);
      return JSON.parse(result.data.content).children[0]?.data.text;
    }, todoId)).toBe('交付复核');
  } finally {
    await app.close();
  }
});
