// Compatibility status endpoints for offline builds. Never load an updater.
import { app } from 'electron';
import { OFFLINE_POLICY_MESSAGE } from '../../shared/network-policy';
export interface UpdaterStatus { currentVersion: string; latestVersion: string | null; downloaded: boolean; checking: boolean }
export interface UpdaterCallbacks { onAvailable?(version: string): void; onDownloaded?(version: string): void }
export function getUpdaterStatus(): UpdaterStatus {
  return { currentVersion: app.getVersion(), latestVersion: null, downloaded: false, checking: false };
}
export function setUpAutoUpdater(_cb?: UpdaterCallbacks, _opts?: { autoUpdate?: boolean }): boolean { return false; }
export function applyAutoUpdatePreference(_enabled: boolean): void {}
export function isAutoUpdateEnabled(): boolean { return false; }
export async function checkNow(): Promise<UpdaterStatus> { throw new Error(OFFLINE_POLICY_MESSAGE + '自动更新已禁用，请使用离线安装包升级。'); }
export function quitAndInstall(): void { throw new Error('自动更新已禁用，请使用离线安装包升级。'); }
export function __resetUpdaterForTests(): void {}
