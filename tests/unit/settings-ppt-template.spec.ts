import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOfficeTemplate } from '../../packages/desktop/app/main/files/office-templates';
import { registerSettingsHandlers } from '../../packages/desktop/app/main/ipc/settings-handlers';
import { SettingsStore } from '../../packages/desktop/app/main/settings/store';

const harness = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, req: unknown) => Promise<unknown>>(),
  open: vi.fn(),
}));

vi.mock('../../packages/desktop/app/main/ipc/router', () => ({
  register: (name: string, handler: (event: unknown, req: unknown) => Promise<unknown>) =>
    harness.handlers.set(name, handler),
  okResult: (data: unknown) => ({ ok: true, data }),
  failResult: (code: string, message: string) => ({ ok: false, code, message }),
}));

vi.mock('electron', () => ({
  app: { relaunch: vi.fn(), exit: vi.fn() },
  BrowserWindow: {
    fromWebContents: () => null,
    getAllWindows: () => [],
    getFocusedWindow: () => null,
  },
  dialog: {
    showOpenDialog: harness.open,
    showMessageBox: vi.fn(),
  },
}));

vi.mock('../../packages/desktop/app/main/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn() },
}));

describe('PowerPoint template settings', () => {
  let dir: string;
  let store: SettingsStore;
  const call = (name: string) => harness.handlers.get(name)!({ sender: {} }, undefined);

  beforeEach(() => {
    vi.clearAllMocks();
    dir = mkdtempSync(join(tmpdir(), 'settings-ppt-template-'));
    store = new SettingsStore(dir);
    registerSettingsHandlers(store, dir);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('validates and persists a chosen PPTX template, then clears it', async () => {
    const templatePath = join(dir, '模板.pptx');
    writeFileSync(templatePath, await createOfficeTemplate('pptx'));
    harness.open.mockResolvedValueOnce({ canceled: false, filePaths: [templatePath] });

    expect(await call('settings.choosePptTemplate')).toMatchObject({
      ok: true,
      data: { path: templatePath, fileName: '模板.pptx' },
    });
    expect(store.get().pptTemplatePath).toBe(templatePath);

    expect(await call('settings.clearPptTemplate')).toMatchObject({
      ok: true,
      data: { path: null, fileName: null },
    });
    expect(store.get().pptTemplatePath).toBeNull();
  });

  it('rejects files that are not valid PPTX packages', async () => {
    const templatePath = join(dir, '无效.pptx');
    writeFileSync(templatePath, 'not a zip');
    harness.open.mockResolvedValueOnce({ canceled: false, filePaths: [templatePath] });

    expect(await call('settings.choosePptTemplate')).toMatchObject({
      ok: false,
      code: 'ppt_template_invalid',
      message: expect.stringContaining('有效的 PowerPoint'),
    });
    expect(store.get().pptTemplatePath).toBeNull();
  });
});
