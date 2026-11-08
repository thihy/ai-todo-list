import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp } from './helpers';
import type { LinkApplication } from '../../src/shared/app-links';

const applications: LinkApplication[] = [
  {
    id: 'ux-knowledge',
    name: '知识库客户端',
    icon: 'doc',
    scheme: 'kbapp',
    enabled: true,
    source: '手工配置',
    templates: [
      {
        id: 'ux-document',
        name: '打开文档',
        icon: 'doc',
        description: '按空间与文档编号定位内容。',
        content: 'kbapp://document/{documentId}?space={spaceId}',
        enabled: true,
        version: 1,
        parameters: [
          { key: 'spaceId', label: '空间编号', type: 'text', required: true, defaultValue: '' },
          { key: 'documentId', label: '文档编号', type: 'text', required: true, defaultValue: '' },
        ],
      },
      {
        id: 'ux-search',
        name: '搜索内容',
        icon: 'search',
        description: '在指定空间中执行搜索',
        content: 'kbapp://search?query={query}',
        enabled: true,
        version: 1,
        parameters: [
          { key: 'query', label: '关键词', type: 'text', required: true, defaultValue: '' },
        ],
      },
      {
        id: 'ux-folder',
        name: '打开集合',
        icon: 'folder',
        description: '进入某个集合的目录',
        content: 'kbapp://folder/{folder}',
        enabled: true,
        version: 1,
        parameters: [
          { key: 'folder', label: '集合编号', type: 'text', required: true, defaultValue: '' },
        ],
      },
    ],
  },
  {
    id: 'ux-note',
    name: '笔记客户端',
    icon: 'pencil',
    scheme: 'noteapp',
    enabled: true,
    source: '手工配置',
    templates: [],
  },
  {
    id: 'ux-design',
    name: '设计客户端',
    icon: 'drawing',
    scheme: 'designapp',
    enabled: true,
    source: '手工配置',
    templates: [],
  },
];

test('capture the approved UX content in the real application', async () => {
  const output =
    process.env.APP_LINK_VISUAL_DIR ?? join(process.cwd(), 'artifacts', 'app-links-fidelity');
  mkdirSync(output, { recursive: true });
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.locator('.task-list__add-btn').waitFor();
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => !w.webContents.getURL().includes('#/compact'))!
        .setContentSize(1600, 1000),
    );
    await win.evaluate(async (definitions) => {
      const unwrap = <T>(r: { ok: boolean; data?: T; message?: string }): T => {
        if (!r.ok) throw Error(r.message);
        return r.data!;
      };
      for (const definition of definitions) unwrap(await window.todoList.appLink.save(definition));
      unwrap(await window.todoList.appLink.pin('ux-note', true));
      const task = unwrap(await window.todoList.todo.create({ title: '应用链接视觉验收' }));
      unwrap(
        await window.todoList.link.add({
          todoId: task.id,
          url: '',
          title: '交互规范',
          description: '',
          appLink: {
            appId: 'ux-knowledge',
            templateId: 'ux-document',
            parameters: { spaceId: 'team-design', documentId: 'doc-1024' },
          },
        }),
      );
      location.hash = '/todo/' + task.id;
    }, applications);
    await win.getByRole('button', { name: '添加链接', exact: true }).click();
    const dialog = win.getByRole('dialog', { name: '添加链接', exact: true });
    await dialog.getByRole('tab', { name: '应用链接' }).click();
    await expect(dialog.locator('.app-all .app-icon-grid__choose')).toHaveCount(3);
    await win.mouse.move(0, 0);
    await dialog.screenshot({ path: join(output, 'picker.png') });
    await dialog
      .locator('.app-all')
      .getByRole('button', { name: '知识库客户端', exact: true })
      .hover();
    await dialog.screenshot({ path: join(output, 'picker-hover.png') });
    const geometry = await dialog.evaluate((root) => {
      const rect = (selector: string) => {
        const element = root.querySelector(selector)!;
        const box = element.getBoundingClientRect();
        const base = root.getBoundingClientRect();
        return {
          x: box.x - base.x,
          y: box.y - base.y,
          width: box.width,
          height: box.height,
          color: getComputedStyle(element).color,
          background: getComputedStyle(element).backgroundColor,
        };
      };
      return Object.fromEntries(
        [
          '.app-search',
          '.app-shortcuts',
          '.app-all',
          '.app-all .app-link-mark',
          '.app-connection__tools',
          '.app-connection__footer',
        ].map((selector) => [selector, rect(selector)]),
      );
    });
    writeFileSync(join(output, 'geometry.json'), JSON.stringify(geometry, null, 2));
    await dialog
      .locator('.app-all')
      .getByRole('button', { name: '知识库客户端', exact: true })
      .click();
    await dialog.getByRole('button', { name: '打开文档', exact: true }).hover();
    await dialog.screenshot({ path: join(output, 'templates.png') });
    await dialog.getByRole('button', { name: '打开文档', exact: true }).click();
    await dialog.getByLabel('空间编号 *').fill('team-design');
    await dialog.getByLabel('文档编号 *').fill('doc-1024');
    await dialog.getByLabel('显示名称').fill('交互规范');
    await dialog.getByLabel('备注').fill('本次设计评审的参考资料');
    writeFileSync(
      join(output, 'parameter-geometry.json'),
      JSON.stringify(
        await dialog.evaluate((root) => {
          const base = root.getBoundingClientRect();
          return [
            ...root.querySelectorAll(
              '.app-connection__breadcrumb, .al-field, .al-field input, .al-field textarea, .app-link-preview',
            ),
          ].map((element) => {
            const rect = element.getBoundingClientRect();
            return {
              tag: element.tagName,
              text:
                element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
                  ? element.value
                  : element.textContent?.slice(0, 24),
              x: rect.x - base.x,
              y: rect.y - base.y,
              width: rect.width,
              height: rect.height,
            };
          });
        }),
        null,
        2,
      ),
    );
    await dialog.screenshot({ path: join(output, 'parameters.png') });
  } finally {
    await app.close();
  }
});
