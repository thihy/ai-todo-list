import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { installDocumentPlugin, launchApp } from './helpers';

test('Chromium ignores proxy settings for default and partitioned sessions', async () => {
  const h = await launchApp({ compactWindow: { enabled: false } });
  try {
    const chromiumProxy = await h.app.evaluate(async ({ app, session }) => {
      const officeSession = session.fromPartition('office-editor');
      return {
        disabledBySwitch: app.commandLine.hasSwitch('no-proxy-server'),
        defaultSession: await session.defaultSession.resolveProxy('https://example.com'),
        officeSession: await officeSession.resolveProxy('https://example.com'),
      };
    });
    expect(chromiumProxy).toEqual({
      disabledBySwitch: true,
      defaultSession: 'DIRECT',
      officeSession: 'DIRECT',
    });
  } finally {
    await h.app.close();
  }
});

for (const executionMode of ['sandbox', 'direct'] as const) test(`Chromium and Node deny outside connections while local services and drawing files work (${executionMode})`, async () => {
  test.setTimeout(90000);
  const server = createServer((request, response) => {
    if (request.url === '/redirect') { response.writeHead(302, { location: 'https://example.com/never-follow' }); response.end(); }
    else { response.setHeader('Access-Control-Allow-Origin', '*'); response.end('LOCAL_ONLY_OK'); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const h = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(h.app, h.win, 'drawing');
    const savedMode = await h.win.evaluate(mode => window.todoList.settings.set({ shellExecutionMode: mode }), executionMode);
    expect(savedMode.ok).toBe(true);
    const results = await h.app.evaluate(async ({ net }, port) => {
      const capture = async (action: () => unknown) => { try { return { ok: true, value: await action() }; } catch (error) { return { ok: false, message: String(error) }; } };
      const tcp = process.getBuiltinModule('node:net') as typeof import('node:net');
      const dns = process.getBuiltinModule('node:dns/promises') as typeof import('node:dns/promises');
      return {
        local: await capture(async () => (await fetch(`http://127.0.0.1:${port}`)).text()),
        localHostname: await capture(async () => (await fetch(`http://localhost:${port}`)).text()),
        publicFetch: await capture(() => fetch('https://example.com/should-not-connect')),
        lanFetch: await capture(() => fetch('http://192.168.1.1/should-not-connect')),
        publicTcp: await capture(() => tcp.connect({ host: '203.0.113.1', port: 443 })),
        publicDns: await capture(() => dns.lookup('example.com')),
        localDns: await capture(() => dns.lookup('LOCALHOST')),
        ipv6Dns: await capture(() => dns.lookup('[::1]')),
        redirect: await capture(() => fetch(`http://127.0.0.1:${port}/redirect`)),
        chromium: await capture(() => net.fetch('https://example.com/should-not-connect')),
      };
    }, port);
    expect(results.local).toEqual({ ok: true, value: 'LOCAL_ONLY_OK' });
    expect(results.localHostname).toEqual({ ok: true, value: 'LOCAL_ONLY_OK' });
    expect(results.localDns).toEqual({ ok: true, value: { address: '127.0.0.1', family: 4 } });
    expect(results.ipv6Dns).toEqual({ ok: true, value: { address: '::1', family: 6 } });
    for (const key of ['publicFetch', 'lanFetch', 'publicTcp', 'publicDns', 'redirect', 'chromium'] as const) expect(results[key].ok, JSON.stringify(results[key])).toBe(false);
    for (const key of ['publicFetch', 'lanFetch', 'publicTcp', 'publicDns'] as const) expect(results[key].message).toContain('离线安全策略');
    const renderer = await h.win.evaluate(async port => {
      const local = await (await fetch(`http://127.0.0.1:${port}`)).text();
      let blocked = false;
      try { await fetch('https://example.com/no-renderer-network'); } catch { blocked = true; }
      return { local, blocked };
    }, port);
    expect(renderer).toEqual({ local: 'LOCAL_ONLY_OK', blocked: true });
    await h.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(window => !window.webContents.getURL().endsWith('#/compact'))?.maximize();
    });
    const todoId = await h.win.evaluate(async () => {
      const todo = await window.todoList.todo.create({ title: '离线画布验证' });
      if (!todo.ok) throw Error(todo.message);
      const drawing = await window.todoList.drawing.save(todo.data.id, { elements: [], appState: {} });
      if (!drawing.ok) throw Error(drawing.message);
      location.hash = `/todo/${todo.data.id}?drawing=${encodeURIComponent(drawing.data.id)}`;
      return todo.data.id;
    });
    await expect(h.win.locator('.excalidraw')).toBeVisible();
    const guide = h.win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    await h.win.getByTestId('main-menu-trigger').click();
    await expect(h.win.getByTestId('help-menu-item')).toHaveCount(0);
    await expect(h.win.locator('.excalidraw a[href^="https://"]')).not.toBeVisible();
    await h.win.keyboard.press('Escape');
    await h.win.locator('.excalidraw .default-sidebar-trigger').click();
    await expect(h.win.locator('.library-menu-browse-button')).not.toBeVisible();
    await expect(h.win.locator('.library-menu-items__no-items__hint')).not.toBeVisible();
    const updater = await h.win.evaluate(async () => {
      const check = await window.todoList.app.updaterCheck();
      const install = await window.todoList.app.updaterInstall();
      const settings = await window.todoList.settings.get();
      return { check: check.ok, install: install.ok, autoUpdate: settings.ok && settings.data.autoUpdate };
    });
    expect(updater).toEqual({ check: false, install: false, autoUpdate: false });
    await h.win.screenshot({ path: test.info().outputPath('offline-local-library.png') });
    expect(todoId).toBeTruthy();
  } finally { await h.app.close(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
