import { expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from '../../packages/desktop/app/main/settings/store';

vi.mock('electron', () => ({ app: { getPath: () => '.', getAppPath: () => '.' } }));

it('defaults old settings to sandbox and persists explicit direct selection without enabling updates', () => {
  const root = mkdtempSync(join(tmpdir(), 'shell-execution-settings-'));
  try {
    mkdirSync(join(root, 'config'), { recursive: true });
    writeFileSync(join(root, 'config', 'config.json'), JSON.stringify({ autoUpdate: true }));
    const store = new SettingsStore(root);
    expect(store.publicView().shellExecutionMode).toBe('sandbox');
    store.patch({ shellExecutionMode: 'direct' });
    expect(new SettingsStore(root).publicView()).toMatchObject({ shellExecutionMode: 'direct', autoUpdate: false });
    expect(() => store.patch({ shellExecutionMode: 'automatic' as never })).toThrow('执行方式无效');
    expect(store.publicView().shellExecutionMode).toBe('direct');
    writeFileSync(join(root, 'config', 'config.json'), JSON.stringify({ shellExecutionMode: 'invalid' }));
    expect(new SettingsStore(root).publicView().shellExecutionMode).toBe('sandbox');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
