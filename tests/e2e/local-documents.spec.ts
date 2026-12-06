import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { installDocumentPlugin, launchApp } from './helpers';

test('local documents refresh current contents and import through a dialog', async () => {
  const handle = await launchApp();
  const sources = mkdtempSync(join(tmpdir(), 'doc-import-e2e-'));
  try {
    await handle.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.focus(); });
    const id = await handle.win.evaluate(async () => {
      const result = await window.todoList.todo.create({ title: '本地文档回归' });
      if (!result.ok) throw new Error(result.message);
      location.hash = '/todo/' + result.data.id;
      return result.data.id;
    });
    await expect(handle.win.getByRole('button', { name: '重新扫描目录', exact: true })).toBeVisible();
    const guide = handle.win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    const taskName = readdirSync(join(handle.dataDir, 'todos')).find((name) => name.startsWith(id.slice(0, 6)))!;
    const taskDir = join(handle.dataDir, 'todos', taskName);
    writeFileSync(join(taskDir, '手工.md'), '# 初始内容');
    await handle.win.getByRole('button', { name: '重新扫描目录', exact: true }).click({ timeout: 5000 });
    await handle.win.getByRole('tab', { name: /手工/ }).click();
    // The editor may initially show its rendered preview; IPC and reopening
    // independently verify the on-disk source, then the active editor refresh.
    await expect(handle.win.getByRole('textbox', { name: 'Markdown 正文', exact: true })).toHaveValue('# 初始内容');
    writeFileSync(join(taskDir, '手工.md'), '# 外部最新正文');
    await handle.win.getByRole('button', { name: '重新扫描目录', exact: true }).click();
    await expect(handle.win.getByRole('textbox', { name: 'Markdown 正文', exact: true })).toHaveValue('# 外部最新正文');
    const source = join(sources, '导入.md');
    writeFileSync(source, '# 导入成功');
    await handle.app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as typeof dialog.showOpenDialog;
    }, source);
    await handle.win.getByRole('button', { name: '导入文档', exact: true }).click();
    await expect(handle.win.getByRole('dialog', { name: '导入文档' })).toBeVisible();
    await handle.win.getByRole('dialog', { name: '导入文档' }).screenshot({ path: test.info().outputPath('import-dialog.png') });
    await handle.win.getByRole('button', { name: '选择本地文件', exact: true }).click();
    await expect(handle.win.getByRole('dialog', { name: '导入文档' })).not.toBeVisible();
    await expect(handle.win.getByRole('tab', { name: /导入/ })).toBeVisible();
    expect(readFileSync(join(taskDir, '导入.md'), 'utf8')).toBe('# 导入成功');
    expect(existsSync(source)).toBe(true);
    // Use a real local File provided by Chromium to exercise drag upload
    // and Electron webUtils across the context-isolated preload bridge.
    await handle.win.evaluate(() => {
      const input = document.createElement('input');
      input.type = 'file'; input.id = 'e2e-local-file'; input.hidden = true;
      document.body.append(input);
    });
    await handle.win.locator('#e2e-local-file').setInputFiles(source);
    await handle.win.getByRole('button', { name: '导入文档', exact: true }).click();
    await handle.win.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>('#e2e-local-file')!;
      const transfer = new DataTransfer();
      transfer.items.add(input.files![0]!);
      document.querySelector('dialog > div')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    });
    await expect(handle.win.getByRole('dialog', { name: '导入文档' })).not.toBeVisible();
    expect(readFileSync(join(taskDir, '导入_1.md'), 'utf8')).toBe('# 导入成功');
    const taskFiles = () => readdirSync(taskDir).filter(name => name !== 'todo.json.tmp').sort();
    const beforeLinks = taskFiles();
    await handle.win.getByRole('button', { name: '添加链接', exact: true }).click();
    await handle.win.getByRole('tab', { name: '本地文件', exact: true }).click();
    await handle.win.getByRole('button', { name: '选择本地文件链接', exact: true }).click();
    await handle.win.getByRole('button', { name: '保存', exact: true }).last().click();
    await expect(handle.win.locator('.links-view__item').getByRole('link')).toBeVisible();
    await handle.win.getByRole('button', { name: /^链接操作 / }).click();
    await expect(handle.win.getByRole('menuitem', { name: '在文件夹中显示', exact: true })).toBeVisible();
    await expect(handle.win.getByRole('menuitem', { name: '删除链接', exact: true })).toBeVisible();
    await expect(handle.win.getByRole('menuitem', { name: '复制链接', exact: true }).locator('svg')).toBeVisible();
    await handle.win.keyboard.press('Escape');
    const directory = join(sources, '资料目录');
    mkdirSync(directory);
    await handle.app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    }, directory);
    await handle.win.getByRole('button', { name: '添加链接', exact: true }).click();
    await handle.win.getByRole('tab', { name: '本地目录', exact: true }).click();
    await handle.win.getByRole('button', { name: '选择本地目录链接', exact: true }).click();
    await handle.win.getByRole('button', { name: '保存', exact: true }).last().click();
    await expect(handle.win.getByRole('link', { name: '资料目录', exact: true })).toBeVisible();
    expect(taskFiles()).toEqual(beforeLinks);
    // Exercise webUtils across the real context bridge with a genuine File.
    const result = await handle.win.evaluate(() => {
      return window.todoList.document.pathsForFiles([new File(['# no local path'], 'virtual.md')]);
    });
    expect(result).toEqual(['']);
  } finally {
    await handle.app.close();
    rmSync(sources, { recursive: true, force: true });
  }
});

test('imports XMind sheets, OPML and Markdown as editable task mind maps', async () => {
  const { app, win, dataDir } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(app, win, 'mindmap');
    const xmind = test.info().outputPath('工作簿.xmind');
    const legacyXMind = test.info().outputPath('旧版编号.xmind');
    const opml = test.info().outputPath('会议.opml');
    const markdown = test.info().outputPath('计划.md');
    const bad = test.info().outputPath('损坏.opml');
    const archive = new JSZip();
    archive.file('content.json', JSON.stringify([
      {
        title: '主题清单',
        rootTopic: {
          id: 'root-1', title: '调研中心',
          numbering: { numberFormat: 'org.xmind.numbering.roman', prefix: '第', suffix: '项' },
          children: { attached: [
            { id: 'first', title: '收集反馈', href: 'xmind:#second', notes: { plain: { content: '主题备注' } }, labels: ['重点'],
              style: { id: 'first-style', type: 'topic', properties: {
                'svg:fill': '#336699', 'fo:color': '#fff', 'fo:font-size': '18pt', 'fo:font-weight': '600',
                'border-line-width': '2pt', 'border-line-color': '#6080a0',
              } },
              markers: [{ markerId: 'priority-2' }],
              numbering: { numberFormat: 'org.xmind.numbering.lowercase', prefix: '(', suffix: ')' },
              children: { attached: [{ id: 'detail', title: '反馈明细' }] } },
            { id: 'second', title: '整理结果', href: 'https://example.test/results' },
          ], summary: [{ id: 'recap', title: '调研概要' }] },
          boundaries: [{ range: '(0,0)', title: '反馈范围' }],
          summaries: [{ range: '(0,1)', topicId: 'recap' }],
        },
        theme: {
          map: { properties: { 'svg:fill': '#f5f1ff', 'multi-line-colors': '#aa0000 #0022aa' } },
          centralTopic: { properties: {
            'svg:fill': '#333366', 'fo:color': '#ffffff',
            'line-class': 'org.xmind.branchConnection.roundedElbow', 'line-color': '#405c80', 'line-width': '2pt',
          } },
          mainTopic: { properties: { 'svg:fill': '#dadafa' } },
        },
        relationships: [{ end1Id: 'first', end2Id: 'second', title: '先收后整' }],
      },
      { title: '发布页', rootTopic: { id: 'root-2', title: '发布中心' } },
    ]));
    writeFileSync(xmind, await archive.generateAsync({ type: 'nodebuffer' }));
    const legacyArchive = new JSZip();
    legacyArchive.file('content.xml', `<xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0">
      <sheet><title>旧版编号</title><topic><title>中心</title>
        <numbering number-format="org.xmind.numbering.arabic" number-depth="2" number-separator="/"><suffix>.</suffix></numbering>
        <children><topics type="attached">
          <topic><title>一级</title><children><topics type="attached">
            <topic><title>二级</title><children><topics type="attached"><topic><title>三级</title></topic></topics></children></topic>
            <topic><title>局部覆盖</title><numbering number-format="org.xmind.numbering.lowercase" number-depth="1"/>
              <children><topics type="attached"><topic><title>重新编号</title></topic></topics></children>
            </topic>
          </topics></children></topic>
          <topic><title>关闭编号</title><numbering number-format="org.xmind.numbering.none"/>
            <children><topics type="attached"><topic><title>关闭后的子主题</title></topic></topics></children>
          </topic>
        </topics></children>
      </topic></sheet></xmap-content>`);
    writeFileSync(legacyXMind, await legacyArchive.generateAsync({ type: 'nodebuffer' }));
    writeFileSync(opml, '<?xml version="1.0"?><opml version="2.0"><head><title>会议</title></head><body><outline text="会议记录"><outline text="待办事项" _note="讨论事项"/></outline></body></opml>');
    writeFileSync(markdown, '# 落地计划\n\n## 阶段一\n\n- **准备材料**\n  - 子步骤\n');
    writeFileSync(bad, '<invalid/>');
    const todoId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '格式迁移验证' });
      if (!task.ok) throw Error(task.message);
      location.hash = '/todo/' + task.data.id;
      return task.data.id;
    });
    const choose = async (files: string[]) => app.evaluate(({ dialog }, paths) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: paths })) as typeof dialog.showOpenDialog;
    }, files);
    const clickImport = () => win.getByRole('button', { name: '导入文档', exact: true }).click();
    const modal = win.getByRole('dialog', { name: '导入文档' });
    await choose([markdown, bad]);
    await clickImport();
    await modal.getByRole('checkbox', { name: '将 Markdown 转为思维导图' }).check();
    await modal.getByRole('button', { name: '选择本地文件' }).click();
    await expect(modal.getByRole('alert')).toContainText('损坏.opml');
    const taskName = readdirSync(join(dataDir, 'todos')).find(name => name.startsWith(todoId.slice(0, 6)))!;
    const taskDir = join(dataDir, 'todos', taskName);
    expect(readdirSync(taskDir).some(name => name.endsWith('.mindmap'))).toBe(false);

    await choose([xmind, legacyXMind, opml, markdown]);
    await modal.getByRole('button', { name: '选择本地文件' }).click();
    await expect(modal).toBeHidden();
    await win.locator('[role="tab"][title="主题清单"]').click();
    const canvas = win.getByLabel('思维导图画布');
    await expect(canvas.getByText('调研中心', { exact: true })).toBeVisible();
    await expect(canvas.getByText('调研概要', { exact: true })).toBeVisible();
    await expect(canvas.getByText('第II项', { exact: true })).toBeVisible();
    await expect(canvas.getByText('(I.a)', { exact: true })).toBeVisible();
    const first = JSON.parse(readFileSync(join(taskDir, '主题清单.mindmap'), 'utf8'));
    expect(first.appearance.branchLine).toEqual({ shape: 'straight', color: '#405c80', width: 2 });
    expect(first.appearance).toMatchObject({
      branchColors: true,
      palette: { backgroundColor: '#f5f1ff', branchColors: ['#aa0000', '#0022aa'],
        root: { fillColor: '#333366', color: '#ffffff' }, second: { fillColor: '#dadafa' } },
    });
    await expect(canvas.locator('.smm-node-shape[fill="#333366"]')).toHaveCount(1);
    expect(first.children[0].data).toMatchObject({
      text: '收集反馈', numbering: 'lowercase',
      fillColor: '#336699', color: '#fff', fontSize: 18, fontWeight: 'bold', borderWidth: 2, borderColor: '#6080a0',
      note: '主题备注', tag: ['重点'], icon: ['priority_2'], outerFrame: { text: '反馈范围' },
      associativeLineTargets: [first.children[1].data.uid],
      hyperlink: '#topic:' + first.children[1].data.uid,
    });
    expect(first.children[0].data.associativeLineText[first.children[1].data.uid]).toBe('先收后整');
    expect(first.children[1].data.hyperlink).toBe('https://example.test/results');
    expect(JSON.parse(readFileSync(join(taskDir, '发布页.mindmap'), 'utf8')).data.text).toBe('发布中心');
    expect(JSON.parse(readFileSync(join(taskDir, '会议.mindmap'), 'utf8')).children[0].data.note).toBe('讨论事项');
    expect(JSON.parse(readFileSync(join(taskDir, '计划.mindmap'), 'utf8')).children[0].children[0].children[0].data.text).toBe('子步骤');
    expect(existsSync(join(taskDir, '计划.md'))).toBe(false);
    expect(existsSync(xmind) && existsSync(opml) && existsSync(markdown)).toBe(true);

    await win.locator('[role="tab"][title="旧版编号"]').click();
    const numberOf = (title: string) => canvas.locator('.smm-node')
      .filter({ has: win.getByText(title, { exact: true }) }).locator('.smm-topic-number');
    await expect(numberOf('一级')).toHaveText('1.');
    await expect(numberOf('二级')).toHaveText('1/1');
    await expect(canvas.getByText('三级', { exact: true })).toBeVisible();
    await expect(numberOf('三级')).toHaveCount(0);
    await expect(numberOf('重新编号')).toHaveText('1/2/a');
    await expect(numberOf('关闭编号')).toHaveText('2.');
    await expect(numberOf('关闭后的子主题')).toHaveCount(0);

    await win.locator('[role="tab"][title="计划"]').click();
    await win.getByRole('button', { name: '大纲视图', exact: true }).click();
    const outline = win.getByRole('region', { name: '思维导图大纲' });
    await outline.getByRole('button', { name: '子步骤', exact: true }).press('F2');
    const title = outline.getByRole('textbox', { name: '主题标题' });
    await title.fill('更新后的步骤');
    await title.press('Enter');
    await expect.poll(() => readFileSync(join(taskDir, '计划.mindmap'), 'utf8')).toContain('更新后的步骤');

    await choose([opml]);
    await clickImport();
    await modal.getByRole('button', { name: '选择本地文件' }).click();
    await expect(modal).toBeHidden();
    expect(existsSync(join(taskDir, '会议_1.mindmap'))).toBe(true);
  } finally {
    await app.close();
  }
});

test('uses the full Markdown preview pane, scrolls and enlarges images', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: 'Markdown 预览验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const doc = await window.todoList.document.create({ todoId, title: '预览长文', kind: 'note_md' });
      if (!doc.ok) throw Error(doc.message);
      const image = document.createElement('canvas');
      image.width = 1800;
      image.height = 240;
      const context = image.getContext('2d')!;
      context.fillStyle = '#008566';
      context.fillRect(0, 0, image.width, image.height);
      const content = ['# 开头', '- [ ] 的\n- [x] 已完成', '![宽幅示意图](' + image.toDataURL() + ')',
        ...Array.from({ length: 120 }, (_, index) => '第 ' + (index + 1) + ' 段正文'),
        '## 文档末尾'].join('\n\n');
      const write = await window.todoList.document.write(todoId, '预览长文.md', content);
      if (!write.ok) throw Error(write.message);
      location.hash = '/todo/' + todoId;
    });
    await win.locator('[role="tab"][title="预览长文"]').click();
    await win.getByRole('radio', { name: '预览', exact: true }).click();
    const preview = win.getByRole('region', { name: 'Markdown 预览' });
    const checklist = preview.getByRole('listitem');
    await expect(checklist).toHaveCount(2);
    for (const item of await checklist.all()) {
      await expect(item).toHaveCSS('list-style-type', 'none');
      const checkbox = item.getByRole('checkbox');
      const label = item.locator('p');
      await expect(label).toHaveCSS('display', 'inline');
      const checkboxBounds = (await checkbox.boundingBox())!;
      const labelBounds = (await label.boundingBox())!;
      expect(labelBounds.x).toBeGreaterThanOrEqual(checkboxBounds.x + checkboxBounds.width);
      const checkboxCenter = checkboxBounds.y + checkboxBounds.height / 2;
      const labelCenter = labelBounds.y + labelBounds.height / 2;
      expect(Math.abs(checkboxCenter - labelCenter)).toBeLessThanOrEqual(2);
    }
    const image = preview.getByRole('img', { name: '宽幅示意图' });
    const firstTask = checklist.first().getByRole('checkbox');
    await firstTask.check();
    await expect(firstTask).toBeChecked();
    await win.getByRole('radio', { name: '分屏', exact: true }).click();
    await expect(win.getByRole('textbox', { name: 'Markdown 正文' })).toHaveValue(/- \[x\] 的/);
    await firstTask.uncheck();
    await expect(win.getByRole('textbox', { name: 'Markdown 正文' })).toHaveValue(/- \[ \] 的/);
    await win.getByRole('radio', { name: '预览', exact: true }).click();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1800);
    const dimensions = await preview.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      const parent = element.parentElement!.getBoundingClientRect();
      return { widthGap: Math.abs(bounds.width - parent.width), overflow: element.scrollHeight - element.clientHeight };
    });
    expect(dimensions.widthGap).toBeLessThan(2);
    expect(dimensions.overflow).toBeGreaterThan(100);
    await image.dblclick();
    const lightbox = win.getByRole('dialog', { name: '图片预览' });
    await expect(lightbox.getByRole('img', { name: '宽幅示意图' })).toBeVisible();
    const displayed = await image.boundingBox();
    const enlarged = await lightbox.getByRole('img').boundingBox();
    expect(enlarged!.width).toBeGreaterThan(displayed!.width);
    await win.keyboard.press('Escape');
    await expect(lightbox).toHaveCount(0);
    await preview.hover();
    await win.mouse.wheel(0, 600);
    await expect.poll(() => preview.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await preview.press('End');
    await expect(preview.getByRole('heading', { name: '文档末尾' })).toBeInViewport();
    await win.getByRole('radio', { name: '分屏', exact: true }).click();
    await expect(win.getByRole('textbox', { name: 'Markdown 正文' })).toBeVisible();
    await preview.press('Home');
    await image.dblclick();
    await expect(lightbox).toBeVisible();
    await lightbox.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(lightbox).toHaveCount(0);
  } finally {
    await app.close();
  }
});
