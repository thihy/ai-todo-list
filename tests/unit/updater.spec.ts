import { describe, it, expect, vi } from 'vitest';
vi.mock('electron', () => ({ app: { getVersion: () => '1.0.0-test', isPackaged: true } }));
import { getUpdaterStatus, setUpAutoUpdater, applyAutoUpdatePreference, isAutoUpdateEnabled, checkNow, quitAndInstall } from '../../packages/desktop/app/main/updates/updater';
describe('offline updates', () => {
  it('cannot start or enable checks even for packaged builds and saved preferences', () => {
    expect(setUpAutoUpdater(undefined, { autoUpdate: true })).toBe(false);
    applyAutoUpdatePreference(true);
    expect(isAutoUpdateEnabled()).toBe(false);
    expect(getUpdaterStatus()).toEqual({ currentVersion: '1.0.0-test', latestVersion: null, downloaded: false, checking: false });
  });
  it('fails explicitly for stale IPC requests to check or install', async () => {
    await expect(checkNow()).rejects.toThrow('自动更新已禁用');
    expect(() => quitAndInstall()).toThrow('自动更新已禁用');
  });
});
