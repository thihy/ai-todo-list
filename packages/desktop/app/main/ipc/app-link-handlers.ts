import { BrowserWindow, dialog } from 'electron';
import { discoverApplications, openApplicationUrl as openAppUrl } from '../app-links/discovery';
export { registrySchemes } from '../app-links/discovery';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { register, okResult } from './router';
import { broadcastDataChanged } from './broadcast';
import type { LinkAppStore } from '../settings/link-app-store';
import type { LinkStore } from '../files/documents';
import { directAppLinkScheme, parseLinkConfig, renderAppLink, validateApplication } from '../../shared/app-links';
import { extractAppIcon, listInstalledApplications } from '../app-links/icons';

export function registerAppLinkHandlers(repo: LinkAppStore, links: LinkStore): void {
  register('appLink.extractIcon', async (event, request) => okResult(await extractAppIcon(request, BrowserWindow.fromWebContents(event.sender))));
  register('appLink.listInstalledApplications', async () => okResult(await listInstalledApplications()));
  register('appLink.list', () => okResult(repo.list()));
  register('appLink.save', (_event, req) => {
    const result = repo.save(req);
    broadcastDataChanged('content');
    return okResult(result);
  });
  register('appLink.remove', (_event, req) => {
    repo.remove(req.id);
    broadcastDataChanged('content');
    return okResult(undefined);
  });
  register('appLink.pin', (_event, req) => {
    repo.pin(req.id, req.pinned);
    broadcastDataChanged('content');
    return okResult(undefined);
  });
  register('appLink.discover', async () => {
    return okResult(await discoverApplications(repo.list()));
  });
  register('appLink.import', async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: '导入应用链接配置',
      properties: ['openFile'] as ['openFile'],
      filters: [{ name: '应用链接配置', extensions: ['json'] }],
    };
    const selected = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    const path = selected.filePaths[0];
    if (selected.canceled || !path) return okResult(null);
    if ((await stat(path)).size > 2 * 1024 * 1024) throw Error('配置文件过大，最大支持 2 MB');
    const config = parseLinkConfig(JSON.parse(await readFile(path, 'utf8')));
    const duplicates = config.applications.filter((item) =>
      repo.list().some((existing) => existing.scheme === item.scheme),
    );
    const preview = `${config.applications.map((item) => `${item.name} · ${item.scheme}:// · ${item.templates.length} 个链接模板`).join('\n')}\n${duplicates.length ? '\n存在相同协议的应用，将另存配置，不覆盖已有应用。' : ''}`;
    const choice = await dialog.showMessageBox({
      type: 'question',
      title: '导入应用配置',
      message: '确认导入以下应用？',
      detail: preview,
      buttons: ['取消', '导入为新配置'],
      defaultId: 0,
      cancelId: 0,
    });
    if (choice.response !== 1) return okResult(null);
    const result = repo.import(config.applications);
    broadcastDataChanged('content');
    return okResult(result);
  });
  register('appLink.export', async (event, req) => {
    const application = repo.list().find((item) => item.id === req.id);
    if (!application) throw Error('应用不存在');
    const { pinned: _pin, lastUsedAt: _used, ...config } = application;
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: '导出应用配置',
      defaultPath: application.name.replace(/[<>:"/\\|?*]/g, '-') + '.links.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    };
    const selected = owner
      ? await dialog.showSaveDialog(owner, options)
      : await dialog.showSaveDialog(options);
    if (selected.canceled || !selected.filePath) return okResult(false);
    await writeFile(
      selected.filePath,
      JSON.stringify({ format: 'ai-todo-links', version: 1, applications: [config] }, null, 2),
      'utf8',
    );
    return okResult(true);
  });
  register('appLink.test', async (_event, req) => {
    const application = validateApplication(req.application);
    const template = application.templates.find((item) => item.id === req.templateId);
    if (!template) throw Error('模板不存在');
    await openAppUrl(
      renderAppLink(template, application.scheme, req.parameters),
      application.scheme,
    );
    return okResult(undefined);
  });
  register('link.openApp', async (_event, req) => {
    const link = links.get(req.id);
    if (!link) throw Error('应用链接不存在');
    await openAppUrl(link.url, link.appLink?.app.scheme ?? directAppLinkScheme(link.url));
    return okResult(undefined);
  });
  register('link.update', (_event, req) => {
    const link = links.get(req.id);
    if ('url' in req) {
      if (!link || link.appLink || link.directAppLink || !/^https?:/i.test(link.url)) throw Error('网页链接不存在');
      const url = req.url.trim();
      const parsed = URL.parse(url);
      if (!/^https?:\/\//i.test(url) || !parsed?.hostname) throw Error('请输入有效的网页地址');
      const result = links.update(req.id, req.title.trim() || parsed.hostname, req.description.trim(), url);
      broadcastDataChanged('content');
      return okResult(result);
    }
    if (!link?.appLink) throw Error('应用链接不存在');
    if (
      !req.parameters ||
      typeof req.parameters !== 'object' ||
      Object.values(req.parameters).some((value) => typeof value !== 'string')
    )
      throw Error('参数格式不正确');
    const snapshot = req.appLink
      ? repo.snapshot(req.appLink)
      : { ...link.appLink, parameters: req.parameters };
    const result = links.update(
      req.id,
      req.title.trim(),
      req.description.trim(),
      renderAppLink(snapshot.template, snapshot.app.scheme, snapshot.parameters),
      snapshot,
    );
    broadcastDataChanged('content');
    return okResult(result);
  });
}
