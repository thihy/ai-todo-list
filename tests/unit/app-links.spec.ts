import { describe, it, expect } from 'vitest';
import {
  APP_LINK_PRESETS,
  isStaticSvg,
  isPngIcon,
  parseLinkConfig,
  renderAppLink,
  validateApplication,
} from '../../src/shared/app-links';
import { LinkAppStore } from '../../src/main/settings/link-app-store';
import { SettingsStore } from '../../src/main/settings/store';
import { LinkStore } from '../../src/main/files/documents';
import { TaskMetaStore } from '../../src/main/files/task-meta';
import { TaskDirectoryStore } from '../../src/main/files/task-directories';
import { openDb } from '../../src/main/db/schema';
import { TodoRepo } from '../../src/main/db/todo-repo';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('application link definitions', () => {
  it('validates text patterns, array bounds and enum values at link generation', () => {
    const app = validateApplication({
      ...APP_LINK_PRESETS[0],
      icon: '🧑‍💻',
      templates: [
        {
          ...APP_LINK_PRESETS[0]!.templates[0],
          content: 'obsidian://open?code={code}&items={items}&mode={mode}',
          parameters: [
            {
              key: 'code',
              label: '编号',
              type: 'text',
              pattern: '^[A-Z]{2}-\\d{4}$',
              patternMessage: '请输入正确编号',
            },
            { key: 'items', label: '条目', type: 'array', minItems: 1, maxItems: 2 },
            {
              key: 'mode',
              label: '模式',
              type: 'enum',
              options: [{ label: '只读', value: 'read' }],
            },
          ],
        },
      ],
    });
    const template = app.templates[0]!;
    const values = { code: 'AB-1234', items: '["甲","乙"]', mode: 'read' };
    expect(new URL(renderAppLink(template, app.scheme, values)).searchParams.get('items')).toBe(
      '["甲","乙"]',
    );
    expect(() => renderAppLink(template, app.scheme, { ...values, code: 'wrong' })).toThrow(
      '请输入正确编号',
    );
    expect(() => renderAppLink(template, app.scheme, { ...values, items: '[]' })).toThrow('1 至 2');
    expect(() =>
      renderAppLink(template, app.scheme, { ...values, items: '["a","b","c"]' }),
    ).toThrow('1 至 2');
    expect(() => renderAppLink(template, app.scheme, { ...values, mode: 'write' })).toThrow(
      '有效的模式',
    );
    expect(() =>
      validateApplication({
        ...app,
        templates: [
          {
            ...template,
            parameters: template.parameters.map((param) =>
              param.key === 'code' ? { ...param, pattern: '(' } : param,
            ),
          },
        ],
      }),
    ).toThrow('Pattern');
  });
  it('accepts bounded embedded PNG icons and rejects invalid formats or oversized dimensions', () => {
    const png =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aHFEAAAAASUVORK5CYII=';
    expect(isPngIcon(png)).toBe(true);
    expect(validateApplication({ ...APP_LINK_PRESETS[0], icon: png }).icon).toBe(png);
    expect(isPngIcon('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isPngIcon(png + 'javascript:alert(1)')).toBe(false);
    const bytes = atob(png.split(',')[1]!);
    const oversized = bytes.slice(0, 16) + '\x00\x00\x10\x00' + bytes.slice(20);
    expect(isPngIcon('data:image/png;base64,' + btoa(oversized))).toBe(false);
  });
  it('encodes user values and accepts every shipped definition', () => {
    for (const app of APP_LINK_PRESETS) expect(validateApplication(app)).toEqual(app);
    const app = APP_LINK_PRESETS[0]!;
    expect(
      renderAppLink(app.templates[0]!, app.scheme, { vault: '团队 & 设计', file: '规范/首页#1' }),
    ).toBe(
      'obsidian://open?vault=%E5%9B%A2%E9%98%9F%20%26%20%E8%AE%BE%E8%AE%A1&file=%E8%A7%84%E8%8C%83%2F%E9%A6%96%E9%A1%B5%231',
    );
    expect(() => renderAppLink(app.templates[0]!, app.scheme, { vault: 'A' })).toThrow('笔记路径');
  });
  it('rejects dangerous schemes, injected authority, missing and duplicate parameters', () => {
    const app = structuredClone(APP_LINK_PRESETS[0]!);
    expect(() => validateApplication({ ...app, scheme: 'javascript' })).toThrow();
    app.templates[0]!.content = 'obsidian://{vault}?file={file}';
    expect(() => validateApplication(app)).toThrow('协议入口');
    app.templates[0]!.content = 'obsidian://open?file={missing}';
    expect(() => validateApplication(app)).toThrow('占位符');
    expect(() =>
      parseLinkConfig({ format: 'ai-todo-links', version: 2, applications: [] }),
    ).toThrow();
  });
  it('accepts static vector icons and rejects executable or remote content', () => {
    expect(isStaticSvg('<svg viewBox="0 0 24 24"><path d="M1 1h3"/></svg>')).toBe(true);
    for (const svg of [
      '<svg><script>alert(1)</script></svg>',
      '<svg onload="go()"></svg>',
      '<svg><image href="https://example.com"/></svg>',
      '<svg><path style="fill:url(x)"/></svg>',
    ])
      expect(isStaticSvg(svg)).toBe(false);
  });
});
describe('application configuration and instance persistence', () => {
  it('keeps saved instances and editable snapshots after configuration changes and deletion', () => {
    const handle = openDb(':memory:');
    const dir = mkdtempSync(join(tmpdir(), 'app-links-store-'));
    try {
      const repo = new LinkAppStore(new SettingsStore(dir));
      const app = repo.save(APP_LINK_PRESETS[0]);
      repo.pin(app.id, true);
      repo.used(app.id);
      expect(repo.list()[0]!.pinned).toBe(true);
      expect(repo.list()[0]!.lastUsedAt).toBeGreaterThan(0);
      const todos = new TodoRepo(handle.db);
      const todo = todos.create({ title: '链接任务' });
      const snapshot = repo.snapshot({
        appId: app.id,
        templateId: app.templates[0]!.id,
        parameters: { vault: 'A', file: 'B' },
      });
      const todosDir = join(dir, 'todos');
      const directories = new TaskDirectoryStore(handle.db, todosDir);
      const links = new LinkStore(new TaskMetaStore(todosDir, (id) => directories.resolve(id)));
      const url = renderAppLink(snapshot.template, snapshot.app.scheme, snapshot.parameters);
      const instance = links.add(todo.id, url, '原连接', null, snapshot);
      app.templates[0]!.name = '新的模板名称';
      const { pinned: _pinned, lastUsedAt: _used, ...config } = app;
      expect(repo.save(config).templates[0]!.version).toBe(2);
      repo.remove(app.id);
      expect(links.get(instance.id)!.url).toBe(url);
      expect(links.get(instance.id)!.appLink!.template.version).toBe(1);
      expect(links.get(instance.id)!.appLink!.template.name).toBe('打开笔记');
      expect(() =>
        repo.snapshot({ appId: app.id, templateId: 'missing', parameters: {} }),
      ).toThrow();
      const web = links.add(todo.id, 'https://example.com');
      expect(web.appLink).toBeNull();
      expect(repo.import([APP_LINK_PRESETS[0]!, APP_LINK_PRESETS[0]!])).toHaveLength(2);
      expect(new Set(repo.list().map((item) => item.id)).size).toBe(2);
    } finally {
      handle.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
