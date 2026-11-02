// Legacy compatibility entry points cannot re-enable external updates.
export { setUpAutoUpdater as installAutoUpdater, quitAndInstall } from '../updates/updater';
export async function downloadUpdate(): Promise<void> { throw new Error('离线安全策略：禁止下载更新。'); }
