import { expect, test } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { convertMindMapFile } from '@ai-todo/plugin-editor-mindmap/main';
import { mindMapNumberLabels } from '@ai-todo/plugin-editor-mindmap';
import { installDocumentPlugin, launchApp } from './helpers';

test('creates and reopens an offline mind map from task documents', async () => {
  test.setTimeout(60_000);
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    const requests: string[] = [];
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html'))?.maximize();
    });
    win.on('request', request => {
      if (/^https?:/.test(request.url())) requests.push(request.url());
    });
    const todoId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '离线导图验证' });
      if (!task.ok) throw Error(task.message);
      location.hash = `/todo/${task.data.id}`;
      return task.data.id;
    });
    const guide = win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    const create = async () => {
      await win.getByRole('button', { name: '新增文档', exact: true }).click();
      await win.getByRole('button', { name: '思维导图', exact: true }).click();
    };
    await create();
    const canvas = win.locator('.docs-workspace__pane.is-active').getByLabel('思维导图画布');
    await expect(canvas.getByText('思维导图', { exact: true })).toBeVisible();
    const toolbar = win.getByRole('toolbar', { name: '思维导图工具' });
    await expect(toolbar.getByRole('button', { name: '保存', exact: true })).toHaveCSS('height', '28px');
    await expect(toolbar.getByRole('button', { name: '适应画布' }).locator('svg')).toHaveCount(1);
    const assertStableCanvas = async () => {
      const measurements = await canvas.evaluate(async host => {
        const heights: number[] = [];
        for (let index = 0; index < 12; index++) {
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          heights.push(host.getBoundingClientRect().height);
        }
        return heights;
      });
      expect(measurements[0]).toBeGreaterThan(0);
      expect(Math.max(...measurements) - Math.min(...measurements)).toBeLessThan(1);
    };
    await assertStableCanvas();
    const toggleNavigator = toolbar.getByRole('button', { name: '导图导航', exact: true });
    await toggleNavigator.click();
    const navigator = win.getByRole('group', { name: '导图导航，方向键平移画布' });
    const marker = navigator.locator('.mind-map-navigator__node');
    const root = canvas.getByText('思维导图', { exact: true });
    const initial = await root.boundingBox();
    if (!initial) throw new Error('Missing map root');
    for (let step = 0; step < 4; step++) await navigator.press('ArrowRight');
    await expect.poll(async () => (await root.boundingBox())?.x ?? Infinity).toBeLessThan(initial.x - 200);
    await marker.click();
    const canvasBounds = await canvas.boundingBox();
    if (!canvasBounds) throw new Error('Missing canvas');
    await expect.poll(async () => {
      const node = await root.boundingBox();
      return node ? Math.abs(node.x + node.width / 2 - canvasBounds.x - canvasBounds.width / 2) : Infinity;
    }).toBeLessThan(12);
    await toggleNavigator.click();
    await expect(navigator).toHaveCount(0);
    await win.getByRole('button', { name: '全屏编辑' }).click();
    await expect(canvas.getByText('思维导图', { exact: true })).toBeVisible();
    await assertStableCanvas();
    await win.locator('.fullscreen-doc__header').getByRole('button', { name: '退出全屏' }).click();
    await expect(canvas.getByText('思维导图', { exact: true })).toBeVisible();
    await canvas.getByText('思维导图', { exact: true }).click();
    await win.keyboard.press('Tab');
    await expect(canvas.locator('svg text')).toHaveCount(2);
    await win.getByRole('button', { name: '保存', exact: true }).click();
    await expect.poll(() => win.evaluate(async id => {
      const doc = await window.todoList.document.read(id, '思维导图.mindmap');
      return doc.ok ? JSON.parse(doc.data.content).children.length : -1;
    }, todoId)).toBe(1);
    await create();
    await expect(win.locator('[role="tab"][title="思维导图_1"]')).toHaveAttribute('aria-selected', 'true');
    await win.locator('[role="tab"][title="思维导图"]').click();
    await expect(canvas.locator('svg text')).toHaveCount(2);
    expect(requests).toEqual([]);
  } finally {
    await app.close();
  }
});

test('creates siblings with Enter and box-selects multiple topics', async () => {
  test.setTimeout(60_000);
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    const todoId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '导图回车验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const document = await window.todoList.document.create({ todoId, title: '键盘编辑', kind: 'mindmap' });
      if (!document.ok) throw Error(document.message);
      const body = {
        data: { text: '根主题' },
        children: [
          { data: { text: '当前同级', fillColor: '#ffffff' }, children: [] },
          { data: { text: '最后一个同级', fillColor: '#d3f9d8', fontSize: 18 }, children: [] },
        ],
      };
      const saved = await window.todoList.document.write(todoId, '键盘编辑.mindmap', JSON.stringify(body));
      if (!saved.ok) throw Error(saved.message);
      location.hash = '/todo/' + todoId;
      return todoId;
    });
    await win.locator('[role="tab"][title="键盘编辑"]').click();
    const canvas = win.getByLabel('思维导图画布');
    await canvas.getByText('当前同级', { exact: true }).click();
    await expect.poll(() => canvas.evaluate(host => host === document.activeElement)).toBe(true);

    await win.keyboard.press('Enter');
    const editor = canvas.locator('[contenteditable="true"]');
    await expect(editor).toBeVisible();
    await editor.fill('新同级');
    await win.keyboard.press('Enter');
    await win.getByRole('button', { name: '保存', exact: true }).click();

    await expect.poll(() => win.evaluate(async id => {
      const doc = await window.todoList.document.read(id, '键盘编辑.mindmap');
      return doc.ok ? JSON.parse(doc.data.content) : null;
    }, todoId)).toMatchObject({
      children: [
        { data: { text: '当前同级', fillColor: '#ffffff' } },
        { data: { text: '新同级', fillColor: '#d3f9d8', fontSize: 18 } },
        { data: { text: '最后一个同级', fillColor: '#d3f9d8', fontSize: 18 } },
      ],
    });
    await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '导图框选验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const document = await window.todoList.document.create({ todoId, title: '框选测试', kind: 'mindmap' });
      if (!document.ok) throw Error(document.message);
      const body = {
        data: { text: '根主题' },
        children: ['主题 A', '主题 B', '主题 C'].map(text => ({ data: { text }, children: [] })),
      };
      const saved = await window.todoList.document.write(todoId, '框选测试.mindmap', JSON.stringify(body));
      if (!saved.ok) throw Error(saved.message);
      location.hash = '/todo/' + todoId;
    });
    await win.locator('[role="tab"][title="框选测试"]').click();
    const boxCanvas = win.getByLabel('思维导图画布');
    const toolbar = win.getByRole('toolbar', { name: '思维导图工具' });
    await toolbar.getByRole('button', { name: '适应画布' }).click();
    const [a, b] = await Promise.all([
      boxCanvas.getByText('主题 A', { exact: true }).boundingBox(),
      boxCanvas.getByText('主题 B', { exact: true }).boundingBox(),
    ]);
    if (!a || !b) throw new Error('Missing topics for box selection');
    const points = [a, b].map(box => ({
      left: box.x,
      right: box.x + box.width,
      top: box.y,
      bottom: box.y + box.height,
    }));
    const start = { x: Math.min(...points.map(point => point.left)) - 20, y: Math.min(...points.map(point => point.top)) - 20 };
    const end = { x: Math.max(...points.map(point => point.right)) + 20, y: Math.max(...points.map(point => point.bottom)) + 20 };
    await win.mouse.move(start.x, start.y);
    await win.mouse.down();
    await win.mouse.move(end.x, end.y, { steps: 12 });
    await win.mouse.up();

    await expect(toolbar.getByRole('button', { name: '添加边界', exact: true })).toBeEnabled();
    await toolbar.getByRole('button', { name: '添加边界', exact: true }).click();
    await expect(boxCanvas.locator('.smm-outer-frame-container')).toHaveCount(1);
  } finally {
    await app.close();
  }
});

test('styles a mind map and applies a partial style to siblings and collapsed descendants', async () => {
  test.setTimeout(60_000);
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html'))?.maximize();
    });
    const todoId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '导图样式验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const document = await window.todoList.document.create({ todoId, title: '项目规划', kind: 'mindmap' });
      if (!document.ok) throw Error(document.message);
      const body = {
        data: { text: '项目规划' },
        children: [
          { data: { text: '需求分析' }, children: [] },
          { data: { text: '实施安排', expand: false },
            children: [{ data: { text: '范围确认', color: '#4e64af' }, children: [] }] },
        ],
      };
      const saved = await window.todoList.document.write(todoId, '项目规划.mindmap', JSON.stringify(body));
      if (!saved.ok) throw Error(saved.message);
      location.hash = '/todo/' + todoId;
      return todoId;
    });
    const tab = win.locator('[role="tab"][title="项目规划"]');
    await tab.click();
    const canvas = win.locator('.docs-workspace__pane.is-active').getByLabel('思维导图画布');
    const styleButton = win.getByRole('button', { name: '样式', exact: true });
    const panel = win.getByRole('complementary', { name: '思维导图样式' });
    await expect(styleButton.locator('svg')).toHaveCount(1);
    await expect(styleButton).toHaveText('');
    await styleButton.click();
    const presets = panel.getByRole('group', { name: '快速样式' });
    await expect(presets).toHaveCount(0);
    await panel.getByLabel('主题', { exact: true }).selectOption('ocean');
    const layoutSelect = panel.locator('summary[aria-label^="布局"]');
    const chooseLayout = async (name: string) => {
      await layoutSelect.click();
      const item = panel.getByRole('button', { name, exact: true });
      await expect(item.locator('svg')).toHaveCount(1);
      await item.click();
    };
    for (const [layout, name] of [['timeline', '横向时间轴'], ['verticalTimeline', '纵向时间轴'], ['fishbone', '鱼骨图']]) {
      await chooseLayout(name!);
      await expect.poll(() => win.evaluate(async id => {
        const doc = await window.todoList.document.read(id, '项目规划.mindmap');
        return doc.ok ? JSON.parse(doc.data.content).appearance?.layout : null;
      }, todoId)).toBe(layout);
      for (const topic of ['项目规划', '需求分析', '实施安排']) {
        await expect(canvas.getByText(topic, { exact: true })).toBeVisible();
      }
    }
    await win.getByRole('tab', { name: /进展/ }).click();
    await tab.click();
    if (await styleButton.getAttribute('aria-expanded') === 'false') await styleButton.click();
    await expect(layoutSelect).toContainText('鱼骨图');
    await chooseLayout('向左展开');
    await panel.getByText('分支线样式', { exact: true }).click();
    await panel.getByLabel('走线', { exact: true }).selectOption('curve');
    await panel.getByLabel('线宽', { exact: true }).selectOption('3');
    await panel.getByLabel('描边', { exact: true }).selectOption('dashed');
    await expect(canvas.locator('path[stroke-width="3"][stroke-dasharray="6,4"]').first()).toBeVisible();
    await panel.getByLabel('分支颜色', { exact: true }).selectOption('multicolor');
    const root = canvas.getByText('项目规划', { exact: true });
    const demand = canvas.getByText('需求分析', { exact: true });
    await expect(canvas).toHaveCSS('background-color', 'rgb(246, 250, 255)');
    await expect.poll(async () => {
      const [demandBounds, rootBounds] = await Promise.all([demand.boundingBox(), root.boundingBox()]);
      return Boolean(demandBounds && rootBounds && demandBounds.x < rootBounds.x);
    }).toBe(true);
    await expect(canvas.locator('path[stroke="#277364"]')).not.toHaveCount(0);
    await expect(canvas.locator('path[stroke="#915027"]')).not.toHaveCount(0);
    await root.click();
    await presets.getByRole('button', { name: '海蓝' }).click();
    await expect(presets.getByRole('button', { name: '海蓝' })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByLabel('形状', { exact: true })).toHaveValue('roundedRectangle');
    await panel.getByLabel('形状', { exact: true }).selectOption('ellipse');
    await panel.getByRole('button', { name: '填充 #e03131', exact: true }).click();
    await expect(canvas.locator('[fill="#e03131"]')).toHaveCount(1);
    await panel.getByRole('button', { name: '更多填充颜色' }).click();
    await panel.getByRole('button', { name: '填充 #b197fc', exact: true }).click();
    await expect(canvas.locator('[fill="#b197fc"]')).toHaveCount(1);
    await panel.getByRole('textbox', { name: '填充', exact: true }).fill('#6e36a8');
    await panel.getByLabel('边框宽度', { exact: true }).selectOption('2');
    await expect(canvas.locator('[fill="#6e36a8"]')).toHaveCount(1);
    await demand.click();
    await panel.getByLabel('应用到', { exact: true }).selectOption('siblings');
    await presets.getByRole('button', { name: '薄荷' }).click();
    await expect(canvas.locator('[fill="#e5f5eb"]')).toHaveCount(2);
    await panel.getByLabel('字号', { exact: true }).selectOption('22');
    await panel.getByRole('button', { name: '应用样式' }).click();
    await expect(canvas.locator('svg text[style*="font-size: 22px"]')).toHaveCount(2);
    await canvas.getByText('实施安排', { exact: true }).click();
    await expect(canvas.getByText('范围确认', { exact: true })).toHaveCount(0);
    await panel.getByLabel('应用到', { exact: true }).selectOption('descendants');
    await panel.getByLabel('字重', { exact: true }).selectOption('bold');
    await panel.getByRole('button', { name: '应用样式' }).click();
    const read = () => win.evaluate(async id => {
      const doc = await window.todoList.document.read(id, '项目规划.mindmap');
      return doc.ok ? JSON.parse(doc.data.content) : null;
    }, todoId);
    await expect.poll(read).toMatchObject({
      appearance: { theme: 'ocean', layout: 'logicalStructureLeft', branchColors: true,
        branchLine: { shape: 'curve', width: 3, dash: 'dashed' } },
      data: { shape: 'ellipse', fillColor: '#6e36a8', borderWidth: 2 },
      children: [
        { data: { fillColor: '#e5f5eb', fontSize: 22 } },
        { data: { fillColor: '#e5f5eb', fontSize: 22 }, children: [{ data: { color: '#4e64af', fontWeight: 'bold' } }] },
      ],
    });
    await win.getByRole('tab', { name: /进展/ }).click();
    await tab.click();
    await expect(canvas).toHaveCSS('background-color', 'rgb(246, 250, 255)');
    await expect(canvas.locator('[fill="#6e36a8"]')).toHaveCount(1);
    await expect(canvas.locator('[fill="#e5f5eb"]')).toHaveCount(2);
    await expect(canvas.locator('svg text[style*="font-size: 22px"]')).toHaveCount(2);
    if (await styleButton.getAttribute('aria-expanded') === 'false') await styleButton.click();
    await root.click();
    await presets.getByRole('button', { name: '暖橙强调' }).click();
    await expect(canvas.locator('[fill="#fff0d9"]').first()).toBeVisible();
    await panel.getByRole('button', { name: '更多填充颜色' }).click();
    await layoutSelect.click();
    await canvas.screenshot({ path: test.info().outputPath('mind-map-appearance.png') });
    await panel.screenshot({ path: test.info().outputPath('mind-map-style-panel.png') });
  } finally {
    await app.close();
  }
});

test('creates, labels, reopens and deletes relationships, boundaries and summaries', async () => {
  test.setTimeout(60_000);
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html'))?.maximize();
    });
    const todoId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '结构标注验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const document = await window.todoList.document.create({ todoId, title: '交付流程', kind: 'mindmap' });
      if (!document.ok) throw Error(document.message);
      const body = {
        data: { text: '交付流程' },
        children: ['交互设计', '研发实现', '发布'].map(text => ({ data: { text }, children: [] })),
      };
      const saved = await window.todoList.document.write(todoId, '交付流程.mindmap', JSON.stringify(body));
      if (!saved.ok) throw Error(saved.message);
      location.hash = '/todo/' + todoId;
      return todoId;
    });
    const tab = win.locator('[role="tab"][title="交付流程"]');
    await tab.click();
    const canvas = win.getByLabel('思维导图画布');
    const topic = (text: string) => canvas.getByText(text, { exact: true });
    const tool = (name: string) => win.getByRole('button', { name, exact: true });
    const lines = canvas.locator('.smm-associative-line-container');
    const frames = canvas.locator('.smm-outer-frame-container');
    await tool('适应画布').click();
    const editLabel = async (name: string, text: string) => {
      await win.getByRole('textbox', { name, exact: true }).fill(text);
      await tool('应用').click();
      await expect(topic(text)).toBeVisible();
    };
    await topic('交互设计').click();
    await tool('添加关系线').click();
    await expect(win.getByText('选择关系线的目标节点')).toBeVisible();
    await topic('发布').click();
    await expect(lines.locator('path[marker-end]')).toHaveCount(1);
    const clickRelationship = async () => {
      const hit = await lines.locator('path[marker-end]').evaluate((path: SVGPathElement) => {
        for (const position of [0.5, 0.25, 0.75, 0.15, 0.85]) {
          const point = path.getPointAtLength(path.getTotalLength() * position);
          const { x, y } = point.matrixTransform(path.getScreenCTM()!);
          if (document.elementFromPoint(x, y)?.closest('.smm-associative-line-container')) return { x, y };
        }
        return null;
      });
      expect(hit).not.toBeNull();
      await win.mouse.click(hit!.x, hit!.y);
    };
    await clickRelationship();
    await win.getByText('关系线样式', { exact: true }).click();
    await win.getByLabel('线宽', { exact: true }).selectOption('4');
    await win.getByLabel('描边', { exact: true }).selectOption('solid');
    await win.getByRole('button', { name: '线色 #1971c2', exact: true }).click();
    await editLabel('关系线说明', '交付依赖 <确认>');
    await expect(lines.locator('path[marker-end]')).toHaveAttribute('stroke', '#1971c2');

    const selectSiblings = async () => {
      await topic('交互设计').click();
      await topic('研发实现').click({ modifiers: ['Control'] });
    };
    await selectSiblings();
    await tool('添加边界').click();
    await expect(frames.locator(':scope > rect')).toHaveCount(1);
    const frame = await frames.locator(':scope > rect').evaluate(outline => {
      const { left, right, top, bottom } = outline.getBoundingClientRect();
      const candidates = [[right - 5, top + 5], [right - 5, bottom - 5], [left + 5, bottom - 5]];
      const hit = candidates.find(([x, y]) => document.elementFromPoint(x!, y!) === outline);
      return hit ? { x: hit[0]!, y: hit[1]! } : null;
    });
    expect(frame).not.toBeNull();
    await win.mouse.click(frame!.x, frame!.y);
    await editLabel('边界说明', '交付范围');
    await selectSiblings();
    await tool('添加概要').click();
    await expect(topic('概要')).toBeVisible();
    await topic('概要').dblclick();
    await canvas.locator('[contenteditable="true"]').fill('交付里程碑');
    await topic('发布').click();
    await expect(topic('交付里程碑')).toBeVisible();

    const read = () => win.evaluate(async id => {
      const doc = await window.todoList.document.read(id, '交付流程.mindmap');
      return doc.ok ? JSON.parse(doc.data.content) : null;
    }, todoId);
    await expect.poll(async () => {
      const doc = await read();
      const [first, second, third] = doc.children;
      return {
        targetMatches: first.data.associativeLineTargets?.[0] === third.data.uid,
        label: first.data.associativeLineText?.[third.data.uid],
        stroke: first.data.associativeLineStyle?.[third.data.uid],
        boundary: first.data.outerFrame?.text,
        sharedBoundary: first.data.outerFrame?.groupId === second.data.outerFrame?.groupId,
        summary: doc.data.generalization?.[0],
      };
    }).toMatchObject({
      targetMatches: true, label: '交付依赖 <确认>',
      stroke: { associativeLineColor: '#1971c2', associativeLineWidth: 4, associativeLineDasharray: 'none' },
      boundary: '交付范围', sharedBoundary: true, summary: { text: '交付里程碑', range: [0, 1] },
    });
    await win.getByRole('tab', { name: /进展/ }).click();
    await tab.click();
    await tool('适应画布').click();
    for (const text of ['交付依赖 <确认>', '交付范围', '交付里程碑']) await expect(topic(text)).toBeVisible();
    await clickRelationship();
    await tool('删除关系线').click();
    await expect(lines.locator('path[marker-end]')).toHaveCount(0);
    await topic('交付范围').click();
    await tool('删除边界').click();
    await expect(frames.locator(':scope > rect')).toHaveCount(0);
    await topic('交付里程碑').click();
    await tool('删除节点').click();
    await expect(topic('交付里程碑')).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('edits topic details and locates collapsed matches by note and label', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html'))?.maximize();
    });
    const todoId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '主题注释验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const document = await window.todoList.document.create({ todoId, title: '调研', kind: 'mindmap' });
      if (!document.ok) throw Error(document.message);
      const body = {
        data: { text: '调研' },
        children: [{
          data: { text: '资料', expand: false },
          children: [{ data: { text: '问卷', note: 'Follow-Up 访谈', tag: ['待确认'] }, children: [] }],
        }],
      };
      const write = await window.todoList.document.write(todoId, '调研.mindmap', JSON.stringify(body));
      if (!write.ok) throw Error(write.message);
      location.hash = '/todo/' + todoId;
      return todoId;
    });
    const tab = win.locator('[role="tab"][title="调研"]');
    await tab.click();
    const canvas = win.getByLabel('思维导图画布');
    const tool = (name: string) => win.getByRole('button', { name, exact: true });
    await tool('适应画布').click();
    await canvas.getByText('调研', { exact: true }).click();
    await tool('主题详情').click();
    const details = win.getByRole('form', { name: '主题详情' });
    await details.getByRole('textbox', { name: '备注' }).fill('访谈 <初稿>');
    await details.getByRole('textbox', { name: '标签' }).fill('重要，已收集，重要');
    await details.getByLabel('优先级标记').selectOption('priority_2');
    await details.getByLabel('进度标记').selectOption('progress_4');
    await tool('保存主题详情').click();
    await expect(canvas.getByText('重要', { exact: true })).toHaveCount(1);
    await expect(canvas.locator('.smm-node-note')).toHaveCount(1);
    await expect(canvas.locator('path[fill="#12BB37"]').first()).toBeVisible();
    await expect(canvas.getByText('问卷', { exact: true })).toHaveCount(0);
    await win.getByLabel('思维导图画布').focus();
    await win.keyboard.press('Control+f');
    const search = win.getByRole('search', { name: '导图内查找' });
    const query = search.getByRole('searchbox', { name: '查找主题' });
    await query.fill('follow-up');
    await expect(search.getByRole('status')).toHaveText('1 个匹配主题');
    await search.getByRole('button', { name: /问卷/ }).click();
    await expect(canvas.getByText('问卷', { exact: true })).toBeVisible();
    await query.fill('');
    await search.getByLabel('按标签筛选').selectOption('重要');
    await expect(search.getByRole('button', { name: '调研', exact: true })).toBeVisible();
    await expect(search.getByRole('button', { name: /问卷/ })).toHaveCount(0);
    await search.getByLabel('按标签筛选').selectOption('');
    await search.getByLabel('按标记筛选').selectOption('progress_4');
    await expect(search.getByRole('button', { name: '调研', exact: true })).toBeVisible();
    await expect(search.getByRole('button', { name: /问卷/ })).toHaveCount(0);
    await expect.poll(() => win.evaluate(async id => {
      const doc = await window.todoList.document.read(id, '调研.mindmap');
      return doc.ok ? JSON.parse(doc.data.content).data : null;
    }, todoId)).toMatchObject({ note: '访谈 <初稿>', tag: ['重要', '已收集'], icon: ['priority_2', 'progress_4'] });
    await tool('关闭查找').click();
    await win.getByRole('tab', { name: /进展/ }).click();
    await tab.click();
    await tool('适应画布').click();
    await expect(canvas.getByText('已收集', { exact: true })).toBeVisible();
    await canvas.getByText('调研', { exact: true }).click();
    await tool('主题详情').click();
    await expect(details.getByRole('textbox', { name: '备注' })).toHaveValue('访谈 <初稿>');
    await expect(details.getByLabel('进度标记')).toHaveValue('progress_4');
  } finally {
    await app.close();
  }
});

test('edits a shared mind map from the outliner and locates its topics on the canvas', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html'))?.maximize();
    });
    const todoId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '大纲编辑验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const doc = await window.todoList.document.create({ todoId, title: '上线清单', kind: 'mindmap' });
      if (!doc.ok) throw Error(doc.message);
      const body = {
        data: { text: '上线清单' },
        children: [
          { data: { text: '准备', expand: false }, children: [{ data: { text: '收集资料', note: '保留备注' }, children: [] }] },
          { data: { text: '执行' }, children: [] },
        ],
      };
      const written = await window.todoList.document.write(todoId, '上线清单.mindmap', JSON.stringify(body));
      if (!written.ok) throw Error(written.message);
      location.hash = '/todo/' + todoId;
      return todoId;
    });
    const tab = win.locator('[role="tab"][title="上线清单"]');
    await tab.click();
    const tool = (name: string) => win.getByRole('button', { name, exact: true });
    const read = () => win.evaluate(async id => {
      const doc = await window.todoList.document.read(id, '上线清单.mindmap');
      return doc.ok ? JSON.parse(doc.data.content) : null;
    }, todoId);
    const canvas = win.getByLabel('思维导图画布');
    await tool('大纲视图').click();
    await expect(canvas).toBeHidden();
    const outline = win.getByRole('region', { name: '思维导图大纲' });
    const topic = (text: string) => outline.getByRole('button', { name: text, exact: true });
    await expect(topic('收集资料')).toBeVisible();
    await topic('折叠 准备').click();
    await expect(topic('收集资料')).toHaveCount(0);
    await topic('展开 准备').click();
    expect((await read()).children[0].data.expand).toBe(false);

    await topic('收集资料').press('F2');
    const title = outline.getByRole('textbox', { name: '主题标题' });
    await title.fill('整理资料');
    await title.press('Enter');
    await expect(topic('整理资料')).toBeVisible();
    await topic('执行').click();
    await topic('添加同级主题').click();
    await title.fill('复盘');
    await title.press('Enter');
    await expect(topic('复盘')).toBeVisible();
    await topic('上移').click();
    await expect.poll(async () => (await read()).children.map((node: { data: { text: string } }) => node.data.text))
      .toEqual(['准备', '复盘', '执行']);
    await topic('下移').click();
    await topic('降级').click();
    await expect.poll(async () => (await read()).children[1]?.children[0]?.data.text).toBe('复盘');
    await topic('升级').click();
    await expect.poll(async () => (await read()).children[2]?.data.text).toBe('复盘');
    await topic('删除主题及子主题').click();
    await expect.poll(async () => (await read()).children.length).toBe(2);
    await tool('撤销').click();
    await expect(topic('复盘')).toBeVisible();
    await topic('整理资料').click();
    await topic('在画布中定位').click();
    await expect(outline).toHaveCount(0);
    await expect(canvas.getByText('整理资料', { exact: true })).toBeVisible();
    await expect.poll(async () => (await read()).children[0]?.children[0]?.data)
      .toMatchObject({ text: '整理资料', note: '保留备注' });
    await win.getByRole('tab', { name: /进展/ }).click();
    await tab.click();
    await tool('大纲视图').click();
    await expect(topic('整理资料')).toBeVisible();
    await expect(topic('复盘')).toBeVisible();
  } finally {
    await app.close();
  }
});

test('downloads SVG, PNG, PDF, Markdown, OPML and editable XMind files', async () => {
  const { app, win, dataDir } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    await app.evaluate(({ BrowserWindow }, directory) => {
      const main = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html'));
      main?.webContents.session.on('will-download', (_event, item) => {
        item.setSavePath(directory + '/' + item.getFilename());
      });
    }, dataDir);
    await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '导出验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const document = await window.todoList.document.create({ todoId, title: '调研导出', kind: 'mindmap' });
      if (!document.ok) throw Error(document.message);
      const body = {
        appearance: { theme: 'ocean', layout: 'logicalStructureLeft',
          branchLine: { color: '#460099', width: 3, dash: 'dashed', shape: 'curve' } },
        data: { text: '调研 & <方案>', numbering: 'hierarchical' },
        children: [
          {
            data: {
              uid: 'first', text: '可见分支', expand: false, shape: 'roundedRectangle', fillColor: '#123456', color: '#ffffff',
              note: '备注内容', tag: ['重要'],
              associativeLineTargets: ['second'], associativeLineText: { second: '需要评审' },
              associativeLineStyle: { second: { associativeLineColor: '#a14520', associativeLineWidth: 4, associativeLineDasharray: '2,3' } },
              associativeLinePoint: [{ startPoint: { dir: 'right', range: 0 }, endPoint: { dir: 'right', range: 0 } }],
              associativeLineTargetControlOffsets: [[{ x: 100, y: 0 }, { x: 160, y: 0 }]],
            },
            children: [{ data: { text: '折叠主题' }, children: [] }],
          },
          { data: { uid: 'second', text: '最终交付', hyperlink: 'https://example.test/delivery?phase=1&status=ready',
            outerFrame: { groupId: 'delivery', text: '交付范围' } }, children: [] },
        ],
      };
      const result = await window.todoList.document.write(todoId, '调研导出.mindmap', JSON.stringify(body));
      if (!result.ok) throw Error(result.message);
      location.hash = '/todo/' + todoId;
    });
    await win.locator('[role="tab"][title="调研导出"]').click();
    const choose = async (label: string, extension: string) => {
      await win.locator('summary[aria-label="导出思维导图"]').click();
      await win.getByRole('button', { name: label, exact: true }).click();
      const file = join(dataDir, '调研导出.' + extension);
      await expect.poll(() => {
        try { return readFileSync(file).length; } catch { return 0; }
      }).toBeGreaterThan(0);
      return readFileSync(file);
    };
    const svg = (await choose('SVG 矢量图', 'svg')).toString('utf8');
    const rendered = await win.evaluate(svg => {
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      return {
        valid: !doc.querySelector('parsererror'),
        viewBox: doc.documentElement.getAttribute('viewBox'),
        text: [...doc.querySelectorAll('text')].map(node => node.textContent),
        customFill: Boolean(doc.querySelector('[fill="#123456"]')),
        hoverControls: doc.querySelectorAll('.smm-hover-node').length,
        arrowsResolve: [...doc.querySelectorAll('path[marker-end]')].some(path => {
          const id = path.getAttribute('marker-end')?.match(/^url\(#(.+)\)$/)?.[1];
          return Boolean(id && doc.getElementById(id));
        }),
      };
    }, svg);
    expect(rendered).toMatchObject({
      valid: true, viewBox: expect.stringMatching(/^0 0 [1-9]\d* [1-9]\d*$/), customFill: true, hoverControls: 0, arrowsResolve: true,
    });
    expect(rendered.text).toContain('调研 & <方案>');
    expect(rendered.text).toContain('可见分支');
    expect(rendered.text).toContain('需要评审');
    expect(rendered.text).toContain('交付范围');
    expect(rendered.text).not.toContain('折叠主题');

    await win.getByRole('button', { name: '大纲视图', exact: true }).click();
    const png = await choose('PNG 图片', 'png');
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    const pixels = await win.evaluate(async dataUrl => {
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0, 64, 64);
      const rgba = context.getImageData(0, 0, 64, 64).data;
      const colors = new Set<string>();
      for (let i = 0; i < rgba.length; i += 4) colors.add(rgba.slice(i, i + 4).join(','));
      return { width: image.naturalWidth, height: image.naturalHeight, colors: colors.size };
    }, 'data:image/png;base64,' + png.toString('base64'));
    expect(pixels.width).toBeGreaterThan(100);
    expect(pixels.height).toBeGreaterThan(50);
    expect(pixels.colors).toBeGreaterThan(10);

    const pdf = await choose('PDF 单页', 'pdf');
    const decodedPdf = await PDFDocument.load(pdf);
    expect(decodedPdf.getTitle()).toBe('调研导出');
    expect(decodedPdf.getPageCount()).toBe(1);
    expect(decodedPdf.getPage(0).getWidth()).toBeCloseTo(pixels.width * 0.375);
    expect(decodedPdf.getPage(0).getHeight()).toBeCloseTo(pixels.height * 0.375);
    writeFileSync(test.info().outputPath('mind-map-export.pdf'), pdf);

    const markdown = (await choose('Markdown 大纲', 'md')).toString('utf8');
    expect(markdown).toContain('# 调研 \\& \\<方案\\>');
    expect(markdown).toContain('- 1\\. 可见分支\n\n  > 备注内容\n  > 标签：重要\n\n  - 1\\.1\\. 折叠主题');

    await choose('OPML 大纲', 'opml');
    const [roundTrip] = await convertMindMapFile(join(dataDir, '调研导出.opml'));
    expect(JSON.parse(roundTrip!.content)).toMatchObject({
      data: { text: '调研 & <方案>' },
      children: [
        { data: { text: '可见分支', note: '备注内容' }, children: [{ data: { text: '折叠主题' } }] },
        { data: { text: '最终交付', hyperlink: 'https://example.test/delivery?phase=1&status=ready' } },
      ],
    });
    await choose('XMind 工作簿', 'xmind');
    const [workbook] = await convertMindMapFile(join(dataDir, '调研导出.xmind'));
    const reopened = JSON.parse(workbook!.content);
    expect(reopened).toMatchObject({
      data: { text: '调研 & <方案>' },
      appearance: { layout: 'logicalStructureLeft', branchLine: { color: '#460099', width: 3, dash: 'dashed', shape: 'curve' },
        palette: { backgroundColor: '#f6faff', root: { fillColor: '#1d57a0' }, second: { fillColor: '#eaf3ff' } } },
      children: [
        { data: { text: '可见分支', expand: false, note: '备注内容', tag: ['重要'],
          shape: 'roundedRectangle', fillColor: '#123456', color: '#ffffff' },
          children: [{ data: { text: '折叠主题' } }] },
        { data: { text: '最终交付', outerFrame: { text: '交付范围' },
          hyperlink: 'https://example.test/delivery?phase=1&status=ready' } },
      ],
    });
    expect(reopened.children[0].data.associativeLineText[reopened.children[1].data.uid]).toBe('需要评审');
    expect(reopened.children[0].data.associativeLineStyle[reopened.children[1].data.uid]).toEqual({
      associativeLineColor: '#a14520', associativeLineWidth: 4, associativeLineDasharray: '2,3',
    });
    expect([...mindMapNumberLabels(reopened).values()]).toEqual(['1.', '1.1.', '2.']);
  } finally {
    await app.close();
  }
});

test('links a topic to a collapsed branch and replaces the link with a web address', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    await app.evaluate(({ BrowserWindow, shell }) => {
      BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html'))?.maximize();
      const links: string[] = [];
      Object.assign(globalThis, { openedTopicWebLinks: links });
      shell.openExternal = async url => { links.push(url); };
    });
    const todoId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '主题跳转验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const doc = await window.todoList.document.create({ todoId, title: '导航', kind: 'mindmap' });
      if (!doc.ok) throw Error(doc.message);
      const body = {
        data: { text: '导航' },
        children: [{ data: { text: '折叠分支', expand: false }, children: [
          { data: { text: '目标说明', uid: 'target' }, children: [] },
        ] }],
      };
      const written = await window.todoList.document.write(todoId, '导航.mindmap', JSON.stringify(body));
      if (!written.ok) throw Error(written.message);
      location.hash = '/todo/' + todoId;
      return todoId;
    });
    await win.locator('[role="tab"][title="导航"]').click();
    const canvas = win.getByLabel('思维导图画布');
    const tool = (name: string) => win.getByRole('button', { name, exact: true });
    const editRoot = async () => {
      await tool('适应画布').click();
      await canvas.getByText('导航', { exact: true }).click();
      await tool('主题详情').click();
      return win.getByRole('form', { name: '主题详情' });
    };
    let details = await editRoot();
    await details.getByLabel('链接到', { exact: true }).selectOption('topic');
    await details.getByLabel('目标主题', { exact: true }).selectOption({ label: '导航 › 折叠分支 › 目标说明' });
    await tool('保存主题详情').click();
    await expect(canvas.getByText('目标说明', { exact: true })).toHaveCount(0);
    await canvas.getByRole('link', { name: '跳转到主题 目标说明' }).click();
    await expect(canvas.getByText('目标说明', { exact: true })).toBeVisible();

    details = await editRoot();
    await details.getByLabel('链接到', { exact: true }).selectOption('web');
    const address = details.getByRole('textbox', { name: '网页地址' });
    await address.fill('file:///C:/fixture.txt');
    await tool('保存主题详情').click();
    await expect(details.getByRole('alert')).toContainText('HTTP 或 HTTPS');
    await address.fill('https://example.test/mind-map');
    await tool('保存主题详情').click();
    await canvas.getByRole('link', { name: '打开网页 https://example.test/mind-map' }).click();
    await expect.poll(() => app.evaluate(() => Reflect.get(globalThis, 'openedTopicWebLinks'))).toEqual(['https://example.test/mind-map']);
    const read = () => win.evaluate(async id => {
      const doc = await window.todoList.document.read(id, '导航.mindmap');
      return doc.ok ? JSON.parse(doc.data.content).data.hyperlink : undefined;
    }, todoId);
    await expect.poll(read).toBe('https://example.test/mind-map');
    details = await editRoot();
    await details.getByLabel('链接到', { exact: true }).selectOption('');
    await tool('保存主题详情').click();
    await expect(canvas.getByRole('link')).toHaveCount(0);
    await expect.poll(read).toBeUndefined();
  } finally {
    await app.close();
  }
});

test('inserts a parent and removes only that topic while keeping its branch', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    const todoId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '导图层级验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const doc = await window.todoList.document.create({ todoId, title: '层级', kind: 'mindmap' });
      if (!doc.ok) throw Error(doc.message);
      const body = {
        data: { text: '中心' },
        children: [{ data: { text: '分支', uid: 'branch' }, children: [
          { data: { text: '叶子', uid: 'leaf' }, children: [] },
        ] }],
      };
      const written = await window.todoList.document.write(todoId, '层级.mindmap', JSON.stringify(body));
      if (!written.ok) throw Error(written.message);
      location.hash = '/todo/' + todoId;
      return todoId;
    });
    await win.locator('[role="tab"][title="层级"]').click();
    const canvas = win.getByLabel('思维导图画布');
    const tool = (name: string) => win.getByRole('toolbar', { name: '思维导图工具' })
      .getByRole('button', { name, exact: true });
    const branchDepth = () => win.evaluate(async id => {
      const file = await window.todoList.document.read(id, '层级.mindmap');
      if (!file.ok) throw Error(file.message);
      const first = JSON.parse(file.data.content).children[0];
      if (first.data.uid === 'branch' && first.children[0]?.data.uid === 'leaf') return 1;
      if (first.children[0]?.data.uid === 'branch' && first.children[0].children[0]?.data.uid === 'leaf') return 2;
      return 0;
    }, todoId);
    await expect(tool('插入父节点')).toBeDisabled();
    await canvas.getByText('中心', { exact: true }).click();
    await expect(tool('仅删除此节点，保留子节点')).toBeDisabled();
    await canvas.getByText('分支', { exact: true }).click();
    await tool('插入父节点').click();
    const input = canvas.locator('[contenteditable="true"]:visible');
    await input.fill('新父节点');
    await input.press('Enter');
    await expect.poll(branchDepth).toBe(2);
    await tool('适应画布').click();
    await canvas.getByText('新父节点', { exact: true }).click();
    await tool('仅删除此节点，保留子节点').click();
    await expect(canvas.getByText('新父节点', { exact: true })).toHaveCount(0);
    await expect.poll(branchDepth).toBe(1);
    await tool('撤销').click();
    await expect(canvas.getByText('新父节点', { exact: true })).toBeVisible();
    await tool('重做').click();
    await expect(canvas.locator('svg text')).toHaveCount(3);
    await tool('保存').click();
    await expect.poll(branchDepth).toBe(1);
  } finally {
    await app.close();
  }
});

test('creates and moves a floating topic independently of the center branch', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    const todoId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '浮动主题验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const doc = await window.todoList.document.create({ todoId, title: '浮动', kind: 'mindmap' });
      if (!doc.ok) throw Error(doc.message);
      location.hash = '/todo/' + todoId;
      return todoId;
    });
    await win.locator('[role="tab"][title="浮动"]').click();
    const canvas = win.getByLabel('思维导图画布');
    const input = canvas.locator('[contenteditable="true"]:visible');
    await canvas.getByText('浮动', { exact: true }).click();
    await win.getByRole('button', { name: '添加子节点', exact: true }).click();
    await input.fill('普通分支');
    await input.press('Enter');
    const regular = canvas.getByText('普通分支', { exact: true });
    const regularOffset = async (axis: 'x' | 'y') => {
      const center = await canvas.getByText('浮动', { exact: true }).boundingBox();
      const branch = await regular.boundingBox();
      if (!center || !branch) throw new Error('Missing regular branch or map center');
      const size = axis === 'x' ? 'width' : 'height';
      return (branch[axis] + branch[size] / 2 - center[axis] - center[size] / 2) / center.width;
    };
    const regularBefore = await regularOffset('y');
    await win.getByRole('button', { name: '添加浮动主题', exact: true }).click();
    await input.fill('独立想法');
    await input.press('Enter');
    const position = () => win.evaluate(async id => {
      const read = await window.todoList.document.read(id, '浮动.mindmap');
      if (!read.ok) throw Error(read.message);
      return JSON.parse(read.data.content).children.find((node: { data: { floating?: boolean } }) => node.data.floating)?.data;
    }, todoId);
    const targetChildren = () => win.evaluate(async id => {
      const read = await window.todoList.document.read(id, '浮动.mindmap');
      if (!read.ok) throw Error(read.message);
      return JSON.parse(read.data.content).children.find((node: { data: { text: string } }) => node.data.text === '目标分支')?.children;
    }, todoId);
    await expect.poll(position).toMatchObject({ text: '独立想法', floating: true });
    await expect(canvas.locator('path[visibility="hidden"]')).toHaveCount(1);
    await expect.poll(async () => Math.abs(await regularOffset('y') - regularBefore)).toBeLessThan(0.04);
    await win.getByRole('button', { name: '适应画布', exact: true }).click();
    const topic = canvas.getByText('独立想法', { exact: true });
    const bounds = await topic.boundingBox();
    if (!bounds) throw new Error('Missing floating topic');
    const initial = await position();
    await win.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await win.mouse.down();
    await win.mouse.move(bounds.x + bounds.width / 2 - 100, bounds.y + bounds.height / 2 + 60, { steps: 10 });
    await win.mouse.up();
    await expect.poll(async () => (await position()).customLeft).not.toBe(initial.customLeft);
    await win.getByRole('tab', { name: '进展', exact: true }).click();
    await win.locator('[role="tab"][title="浮动"]').click();
    await expect(topic).toBeVisible();
    await expect(canvas.locator('path[visibility="hidden"]')).toHaveCount(1);
    await win.getByRole('button', { name: '适应画布', exact: true }).click();
    await topic.click();
    await win.getByRole('button', { name: '接回父节点', exact: true }).click();
    await expect(canvas.locator('path[visibility="hidden"]')).toHaveCount(0);
    await expect.poll(position).toBeUndefined();
    await topic.click();
    await win.getByRole('button', { name: '转为浮动主题', exact: true }).click();
    await expect(canvas.locator('path[visibility="hidden"]')).toHaveCount(1);
    await expect.poll(position).toMatchObject({ text: '独立想法', floating: true });

    const converted = await topic.boundingBox();
    const workspace = await canvas.boundingBox();
    if (!converted || !workspace) throw new Error('Missing floating topic or canvas');
    const convertedPosition = await position();
    await win.mouse.move(converted.x + converted.width / 2, converted.y + converted.height / 2);
    await win.mouse.down();
    await win.mouse.move(workspace.x + workspace.width - 150, workspace.y + 85, { steps: 12 });
    await win.mouse.up();
    await expect.poll(async () => (await position())?.customLeft).not.toBe(convertedPosition.customLeft);

    await canvas.getByText('浮动', { exact: true }).click();
    await win.getByRole('button', { name: '添加子节点', exact: true }).click();
    await input.fill('目标分支');
    await input.press('Enter');
    await win.getByRole('button', { name: '适应画布', exact: true }).click();
    const source = await topic.boundingBox();
    const target = await canvas.getByText('目标分支', { exact: true }).boundingBox();
    if (!source || !target) throw new Error('Missing drag source or target');
    await win.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await win.mouse.down();
    await win.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 14 });
    await win.mouse.up();
    await expect.poll(targetChildren).toMatchObject([{ data: { text: '独立想法' } }]);
    await expect.poll(position).toBeUndefined();
    await expect(canvas.locator('path[visibility="hidden"]')).toHaveCount(0);

    const branch = await canvas.getByText('目标分支', { exact: true }).boundingBox();
    const drawing = await canvas.boundingBox();
    if (!branch || !drawing) throw new Error('Missing branch or canvas');
    await win.mouse.move(branch.x + branch.width / 2, branch.y + branch.height / 2);
    await win.mouse.down();
    await win.mouse.move(drawing.x + 55, drawing.y + 60, { steps: 14 });
    await win.mouse.up();
    await expect.poll(position).toMatchObject({ text: '目标分支', floating: true });
    await expect.poll(targetChildren).toMatchObject([{ data: { text: '独立想法' } }]);
    await expect(canvas.locator('path[visibility="hidden"]')).toHaveCount(1);
    await expect(canvas.getByText('独立想法', { exact: true })).toBeVisible();

    const style = win.getByRole('button', { name: '样式', exact: true });
    for (const [layout, axis] of [['左右分布', 'y'], ['自上而下', 'x'], ['目录树', 'x']] as const) {
      await style.click();
      await win.locator('summary[aria-label^="布局"]').click();
      await win.getByRole('button', { name: layout, exact: true }).click();
      await style.click();
      await win.getByRole('button', { name: '适应画布', exact: true }).click();
      const previous = await regularOffset(axis);
      await win.getByRole('button', { name: '添加浮动主题', exact: true }).click();
      const title = layout + '浮动主题';
      await input.fill(title);
      await input.press('Enter');
      await expect(canvas.getByText(title, { exact: true })).toBeVisible();
      await expect.poll(async () => Math.abs(await regularOffset(axis) - previous)).toBeLessThan(0.04);
    }
  } finally {
    await app.close();
  }
});

test('keeps ordinary timeline and fishbone branches aligned when a floating branch precedes them', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    const layouts = ['timeline', 'verticalTimeline', 'fishbone'];
    await win.evaluate(async layouts => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '时间轴浮动分支验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      for (const layout of layouts) {
        for (const floating of [false, true]) {
          const title = layout + (floating ? '浮动' : '基准');
          const doc = await window.todoList.document.create({ todoId, title, kind: 'mindmap' });
          if (!doc.ok) throw Error(doc.message);
          const children: Array<{
            data: { text: string; floating?: boolean; customLeft?: number; customTop?: number };
            children: Array<{ data: { text: string }; children: never[] }>;
          }> = [
            { data: { text: '第一期' }, children: [{ data: { text: '准备' }, children: [] }] },
            { data: { text: '第二期' }, children: [{ data: { text: '交付' }, children: [] }] },
          ];
          if (floating) children.unshift({
            data: { text: '浮动分支', floating: true, customLeft: 25, customTop: 30 },
            children: [{ data: { text: '旁支' }, children: [] }],
          });
          const write = await window.todoList.document.write(todoId, title + '.mindmap',
            JSON.stringify({ data: { text: '时间轴' }, children, appearance: { layout } }));
          if (!write.ok) throw Error(write.message);
        }
      }
      location.hash = '/todo/' + todoId;
    }, layouts);
    const canvas = win.locator('.docs-workspace__pane.is-active').getByLabel('思维导图画布');
    const measure = async () => {
      const root = await canvas.getByText('时间轴', { exact: true }).boundingBox();
      if (!root) throw new Error('Missing timeline root');
      const positions: number[] = [];
      for (const text of ['第一期', '准备', '第二期', '交付']) {
        const node = await canvas.getByText(text, { exact: true }).boundingBox();
        if (!node) throw new Error('Missing timeline node ' + text);
        positions.push((node.x + node.width / 2 - root.x - root.width / 2) / root.width);
        positions.push((node.y + node.height / 2 - root.y - root.height / 2) / root.width);
      }
      return positions;
    };
    for (const layout of layouts) {
      await win.locator('[role="tab"][title="' + layout + '基准"]').click();
      await expect(canvas.getByText('交付', { exact: true })).toBeVisible();
      const baseline = await measure();
      const visibleLines = canvas.locator('.smm-line-container path:not([visibility="hidden"])');
      const baselineLines = await visibleLines.evaluateAll(paths => paths.map(path => path.getAttribute('d')));
      await win.locator('[role="tab"][title="' + layout + '浮动"]').click();
      await expect(canvas.getByText('旁支', { exact: true })).toBeVisible();
      if (layout !== 'fishbone') await expect(canvas.locator('path[visibility="hidden"]')).toHaveCount(1);
      await expect.poll(async () => Math.max(...(await measure()).map((value, index) => Math.abs(value - baseline[index]))))
        .toBeLessThan(0.05);
      if (layout === 'fishbone') {
        await expect.poll(() => visibleLines.evaluateAll(paths => paths.map(path => path.getAttribute('d'))))
          .toEqual(expect.arrayContaining(baselineLines));
        await expect(visibleLines).toHaveCount(baselineLines.length + 1);
      }
    }
  } finally {
    await app.close();
  }
});

test('numbers sibling topics and nested branches without changing editable text', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    const todoId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '主题编号验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const doc = await window.todoList.document.create({ todoId, title: '编号', kind: 'mindmap' });
      if (!doc.ok) throw Error(doc.message);
      const body = {
        data: { text: '中心' },
        children: [
          { data: { text: '第一项' }, children: [{ data: { text: '明细' }, children: [] }] },
          { data: { text: '第二项' }, children: [] },
        ],
      };
      const written = await window.todoList.document.write(todoId, '编号.mindmap', JSON.stringify(body));
      if (!written.ok) throw Error(written.message);
      location.hash = '/todo/' + todoId;
      return todoId;
    });
    const tab = win.locator('[role="tab"][title="编号"]');
    await tab.click();
    const canvas = win.getByLabel('思维导图画布');
    const setNumbering = async (mode: string) => {
      await canvas.getByText('中心', { exact: true }).click();
      await win.getByRole('button', { name: '主题详情', exact: true }).click();
      const panel = win.getByRole('form', { name: '主题详情' });
      await panel.getByLabel('子主题编号').selectOption(mode);
      await panel.getByRole('button', { name: '保存主题详情', exact: true }).click();
    };
    const numberOf = (title: string) => canvas.locator('.smm-node')
      .filter({ has: win.getByText(title, { exact: true }) }).locator('.smm-topic-number');
    await setNumbering('alphabetic');
    await expect(numberOf('第一项')).toHaveText('A.');
    await expect(numberOf('第二项')).toHaveText('B.');
    await expect(numberOf('明细')).toHaveCount(0);
    await setNumbering('hierarchical');
    await expect(numberOf('第一项')).toHaveText('1.');
    await expect(numberOf('明细')).toHaveText('1.1.');
    await expect.poll(() => win.evaluate(async id => {
      const read = await window.todoList.document.read(id, '编号.mindmap');
      if (!read.ok) throw Error(read.message);
      return JSON.parse(read.data.content);
    }, todoId)).toMatchObject({
      data: { text: '中心', numbering: 'hierarchical' },
      children: [{ data: { text: '第一项' } }, { data: { text: '第二项' } }],
    });
    await win.getByRole('tab', { name: '进展', exact: true }).click();
    await tab.click();
    await expect(numberOf('明细')).toHaveText('1.1.');
    const outlineToggle = win.getByRole('button', { name: '大纲视图', exact: true });
    await outlineToggle.click();
    const outline = win.getByRole('region', { name: '思维导图大纲' });
    const outlineNumberOf = (title: string) => outline.getByRole('listitem')
      .filter({ has: win.getByRole('button', { name: title, exact: true }) }).locator('.mind-map-outline__number');
    await expect(outlineNumberOf('明细')).toHaveText('1.1.');
    await outline.getByRole('button', { name: '明细', exact: true }).press('F2');
    const title = outline.getByRole('textbox', { name: '主题标题' });
    await expect(title).toHaveValue('明细');
    await title.press('Escape');
    await outline.getByRole('button', { name: '第二项', exact: true }).click();
    await outline.getByRole('button', { name: '上移', exact: true }).click();
    await expect(outlineNumberOf('第二项')).toHaveText('1.');
    await expect(outlineNumberOf('明细')).toHaveText('2.1.');
    await outlineToggle.click();
    await expect(numberOf('第二项')).toHaveText('1.');
    await expect(numberOf('明细')).toHaveText('2.1.');
    await setNumbering('');
    await expect(canvas.locator('.smm-topic-number')).toHaveCount(0);
  } finally {
    await app.close();
  }
});
