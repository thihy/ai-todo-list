// 自动归档扫描。
//
// 阈值（archiveAfterMinutes）说的是「任务取消 / 完成多久之后算过期」；
// 周期说的是「多久去检查一次」。这两个必须**解耦** —— 绑在一起时实际延迟
// 是阈值的 1～2 倍：
//
//   任务在某个扫描点之后被取消 → 要等下一个扫描点；而那个扫描点的 cutoff
//   恰好等于取消时刻（`cancelledAt < cutoff` 是严格小于，不成立）→ 得再等
//   一轮才归档。
//
// 60 分钟的默认阈值因此会拖成最多 2 小时；旧配置按天换算来的 1440 分钟
// （1 天）更会拖成最多 2 天 —— 用户看到的正是「已取消的任务不会自动归档」。
//
// 周期压到 1 分钟后，实际延迟 = 阈值 + 最多 1 分钟。

/** 启用时的扫描周期（毫秒）。 */
export const ARCHIVE_SWEEP_INTERVAL_MS = 60_000;
/** 关闭（阈值 0）时的空转周期 —— 没必要每分钟醒一次。 */
export const ARCHIVE_SWEEP_IDLE_INTERVAL_MS = 3_600_000;

export interface ArchiveSweepOptions {
  /** 当前阈值（分钟）。0 = 不自动归档。 */
  thresholdMinutes: () => number;
  /** 把超过阈值的终态任务（已完成 / 已取消）归档，返回归档了几条。 */
  archive: (cutoffMs: number) => number;
  /** 有任务被归档时回调 —— 打日志、通知界面刷新。 */
  onArchived?: (count: number, thresholdMinutes: number) => void;
}

/**
 * 启动自动归档扫描。返回停止函数。
 *
 * 启动时立刻扫一轮（重启后能补上关机期间过期的任务），之后按固定周期重排。
 */
export function startArchiveSweep(options: ArchiveSweepOptions): () => void {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  const tick = (): void => {
    if (stopped) return;
    const minutes = options.thresholdMinutes();
    if (minutes > 0) {
      // cutoff = 「阈值之前就过期的那个时刻」。任务在这一刻之后取消的，
      // 要等到下一轮才够龄 —— 所以周期必须比阈值短得多。
      const cutoff = Date.now() - minutes * 60_000;
      const archived = options.archive(cutoff);
      if (archived > 0) options.onArchived?.(archived, minutes);
    }
    timer = setTimeout(
      tick,
      minutes > 0 ? ARCHIVE_SWEEP_INTERVAL_MS : ARCHIVE_SWEEP_IDLE_INTERVAL_MS,
    );
  };
  tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
