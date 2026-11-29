import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TodoRepo } from '../../packages/desktop/app/main/files/todo-repo';
import { LinkAppStore } from '../../packages/desktop/app/main/settings/link-app-store';
import { SettingsStore } from '../../packages/desktop/app/main/settings/store';
import { DocumentStore, LinkStore } from '../../packages/desktop/app/main/files/documents';
import { TaskMetaStore } from '../../packages/desktop/app/main/files/task-meta';
import { TaskDirectoryStore } from '../../packages/desktop/app/main/files/task-directories';
import { APP_LINK_PRESETS } from '../../packages/desktop/app/shared/app-links';
import { registerAppLinkHandlers, registrySchemes } from '../../packages/desktop/app/main/ipc/app-link-handlers';
import { registerDocumentHandlers } from '../../packages/desktop/app/main/ipc/document-handlers';

const h = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, req: any) => any>(),
  open: vi.fn(),
  name: vi.fn(),
  pick: vi.fn(),
  save: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock('../../packages/desktop/app/main/ipc/router', () => ({
  register: (name: string, handler: any) => h.handlers.set(name, handler),
  okResult: (data: unknown) => ({ ok: true, data }),
  failResult: (code: string, message: string) => ({ ok: false, code, message }),
}));
vi.mock('electron', () => ({
  app: { getApplicationNameForProtocol: h.name },
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showOpenDialog: h.pick, showSaveDialog: h.save, showMessageBox: h.confirm },
  shell: { openExternal: h.open },
}));
vi.mock('../../packages/desktop/app/main/ipc/broadcast', () => ({ broadcastDataChanged: vi.fn() }));
vi.mock('../../packages/desktop/app/main/git-history', () => ({
  ensureGitRepo: async () => {},
  commitAll: async () => null,
}));
vi.mock('../../packages/desktop/app/main/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }));

describe('application link IPC boundaries', () => {
  let dir: string;
  let repo: LinkAppStore;
  let links: LinkStore;
  let todoId: string;
  const call = (channel: string, req?: unknown): any =>
    h.handlers.get(channel)!({ sender: {} }, req);
  beforeEach(() => {
    vi.clearAllMocks();
    h.handlers.clear();
    dir = mkdtempSync(join(tmpdir(), 'app-links-'));
    // 应用链接配置住在配置文件里 —— 用一个独立的 userData 目录，
    // 别和 todos.db 混在一起。
    repo = new LinkAppStore(new SettingsStore(join(dir, 'userData')));
    const todosDir = join(dir, 'todos');
    const taskMeta = new TaskMetaStore(todosDir);
    const directories = new TaskDirectoryStore(todosDir, taskMeta);
    links = new LinkStore(taskMeta);
    todoId = new TodoRepo(undefined, { store: taskMeta }).create({ title: '协议连接' }).id;
    registerAppLinkHandlers(repo, links);
    registerDocumentHandlers(new DocumentStore(), links, () => dir, dir, repo);
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  it('renders in main, rejects disabled templates and edits original snapshots after deletion', async () => {
    const app = repo.save(APP_LINK_PRESETS[0]);
    const input = {
      appId: app.id,
      templateId: app.templates[0]!.id,
      parameters: { vault: '测试', file: 'one' },
    };
    const added = await call('link.add', { todoId, url: 'javascript:untrusted', appLink: input });
    expect(added.ok).toBe(true);
    expect(added.data.url).toMatch(/^obsidian:\/\/open/);
    expect(repo.list()[0]!.lastUsedAt).toBeGreaterThan(0);
    repo.remove(app.id);
    const edited = await call('link.update', {
      id: added.data.id,
      title: '更新',
      description: '',
      parameters: { vault: '测试', file: 'two' },
    });
    expect(edited.data.url).toContain('file=two');
    expect((await call('link.add', { todoId, url: '', appLink: input })).ok).toBe(false);
    h.name.mockReturnValue('');
    await expect(call('link.openApp', { id: added.data.id })).rejects.toThrow('处理程序');
    h.name.mockReturnValue('Obsidian');
    await call('link.openApp', { id: added.data.id });
    expect(h.open).toHaveBeenCalledWith(edited.data.url);
    const second = repo.save(APP_LINK_PRESETS[1]);
    const changed = await call('link.update', {
      id: added.data.id,
      title: 'Code',
      description: '',
      parameters: {},
      appLink: {
        appId: second.id,
        templateId: second.templates[0]!.id,
        parameters: { path: 'C:/example.txt' },
      },
    });
    expect(changed.data.appLink.app.id).toBe(second.id);
    expect(changed.data.url).toMatch(/^vscode:\/\/file/);
  });
  it('saves a direct DeepLink without a template and opens it through the registered handler', async () => {
    const url = 'obsidian://open?vault=Notes';
    const added = await call('link.add', { todoId, url, directAppLink: { icon: 'notes' } });
    expect(added.ok).toBe(true);
    expect(added.data.url).toBe(url);
    expect(added.data.appLink).toBeFalsy();
    expect(links.get(added.data.id)?.directAppLink).toEqual({ name: '未知应用', icon: 'notes' });
    expect(h.open).not.toHaveBeenCalled();
    expect((await call('link.add', { todoId, url: 'javascript:alert(1)' })).ok).toBe(false);
    h.name.mockReturnValue('');
    await expect(call('link.openApp', { id: added.data.id })).rejects.toThrow('处理程序');
    h.name.mockReturnValue('Obsidian');
    await call('link.openApp', { id: added.data.id });
    expect(h.open).toHaveBeenCalledWith(url);
  });
  it('recognizes and stores the unique template that reproduces the pasted URI', async () => {
    const app = repo.save(APP_LINK_PRESETS[0]);
    const url = 'obsidian://open?vault=Team%20Notes&file=docs%2Fone';
    const added = await call('link.add', { todoId, url, directAppLink: {} });
    expect(added.ok).toBe(true);
    expect(added.data.url).toBe(url);
    expect(added.data.appLink?.app.id).toBe(app.id);
    expect(added.data.appLink?.parameters).toEqual({ vault: 'Team Notes', file: 'docs/one' });
    expect(h.open).not.toHaveBeenCalled();
  });
  it('opens a fixed vendor HTTPS handoff without requiring the native protocol handler', async () => {
    const outlook = repo.save(APP_LINK_PRESETS.find((item) => item.id === 'outlook'));
    h.name.mockReturnValue('');
    const added = await call('link.add', {
      todoId,
      url: '',
      appLink: {
        appId: outlook.id,
        templateId: outlook.templates[0]!.id,
        parameters: { to: 'user+tag@example.com' },
      },
    });
    await call('link.openApp', { id: added.data.id });
    expect(h.open).toHaveBeenCalledWith(
      'https://outlook.office.com/mail/deeplink/compose?to=user%2Btag%40example.com',
    );
    expect(h.name).not.toHaveBeenCalled();
  });
  it('imports only after confirmation, assigns fresh IDs, and exports portable configuration', async () => {
    const path = join(dir, 'input.json');
    writeFileSync(
      path,
      JSON.stringify({ format: 'ai-todo-links', version: 1, applications: [APP_LINK_PRESETS[0]] }),
    );
    h.pick.mockResolvedValue({ canceled: false, filePaths: [path] });
    h.confirm.mockResolvedValue({ response: 0 });
    expect((await call('appLink.import')).data).toBeNull();
    expect(repo.list()).toHaveLength(0);
    h.confirm.mockResolvedValue({ response: 1 });
    const imported = await call('appLink.import');
    expect(imported.data[0].id).not.toBe(APP_LINK_PRESETS[0]!.id);
    const output = join(dir, 'export.json');
    h.save.mockResolvedValue({ canceled: false, filePath: output });
    expect((await call('appLink.export', { id: imported.data[0].id })).data).toBe(true);
    const exported = JSON.parse(readFileSync(output, 'utf8'));
    expect(exported.applications[0].templates).toHaveLength(3);
    expect(exported.applications[0]).not.toHaveProperty('pinned');
    writeFileSync(
      path,
      JSON.stringify({
        format: 'ai-todo-links',
        version: 1,
        applications: [{ ...APP_LINK_PRESETS[0], scheme: 'javascript' }],
      }),
    );
    await expect(call('appLink.import')).rejects.toThrow();
    expect(repo.list()).toHaveLength(1);
  });
  it('extracts only top-level safe URI protocols from registry results', () => {
    expect(
      registrySchemes(
        'HKEY_CLASSES_ROOT\\obsidian\r\n    URL Protocol    REG_SZ\r\nHKEY_CLASSES_ROOT\\obsidian\\shell\r\nHKEY_CLASSES_ROOT\\javascript\r\nHKEY_CLASSES_ROOT\\vscode\r\n',
      ),
    ).toEqual(['obsidian', 'vscode']);
  });
});
