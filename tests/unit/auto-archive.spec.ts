// 自动归档扫描的节奏 —— 回归「已取消的任务不会自动归档」。
//
// 用户流程：任务被取消 → 期望在阈值之后自动进归档箱。
// 回归现象：扫描周期原本等于阈值，导致实际延迟是阈值的 1～2 倍 ——
// 任务在某个扫描点之后被取消，要等下一个扫描点；而那个扫描点的 cutoff
// 恰好等于取消时刻（严格小于不成立），得再等一轮。1440 分钟（旧配置
// 「1 天」换算来的阈值）因此拖成最多 2 天。

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ARCHIVE_SWEEP_IDLE_INTERVAL_MS,
  ARCHIVE_SWEEP_INTERVAL_MS,
  startArchiveSweep,
} from '../../packages/desktop/app/main/files/auto-archive';

const MINUTE = 60_000;

describe('自动归档扫描', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('扫描周期固定 1 分钟，与阈值无关', () => {
    vi.useFakeTimers();
    const start = Date.parse('2026-01-01T00:00:00.000Z');
    vi.setSystemTime(start);

    const archive = vi.fn(() => 0);
    const stop = startArchiveSweep({ thresholdMinutes: () => 1440, archive });

    // 启动那一轮 + 之后每分钟一轮
    vi.advanceTimersByTime(10 * MINUTE);
    expect(archive).toHaveBeenCalledTimes(11);
    expect(ARCHIVE_SWEEP_INTERVAL_MS).toBe(MINUTE);
    stop();
  });

  it('取消的任务在阈值过后的第一轮扫描就归档，不拖到第二轮', () => {
    vi.useFakeTimers();
    const start = Date.parse('2026-01-01T00:00:00.000Z');
    vi.setSystemTime(start);

    // 任务在启动后 30 秒被取消
    const cancelledAt = start + 30_000;
    const archived: number[] = [];
    const stop = startArchiveSweep({
      thresholdMinutes: () => 1440, // 旧配置「1 天」换算成 1440 分钟
      archive: cutoff => {
        if (cancelledAt < cutoff) { archived.push(cutoff); return 1; }
        return 0;
      },
    });

    // 推进到「取消后刚好满 24 小时」这一刻 —— 那一轮的 cutoff 恰好等于
    // 取消时刻，严格小于不成立，还没到龄。
    vi.advanceTimersByTime(24 * 60 * MINUTE);
    expect(archived).toHaveLength(0);

    // 再等一轮扫描就该归档了。修复前这一轮要等 24 小时（周期 = 阈值）。
    vi.advanceTimersByTime(MINUTE);
    expect(archived).toHaveLength(1);
    stop();
  });

  it('阈值 0（关闭）时不做任何归档，也不每分钟空转', () => {
    vi.useFakeTimers();
    const start = Date.parse('2026-01-01T00:00:00.000Z');
    vi.setSystemTime(start);

    const archive = vi.fn(() => 0);
    const stop = startArchiveSweep({ thresholdMinutes: () => 0, archive });

    vi.advanceTimersByTime(30 * MINUTE);
    expect(archive).not.toHaveBeenCalled();
    // 关闭时用长周期空转（1 小时），不是每分钟醒一次。
    expect(ARCHIVE_SWEEP_IDLE_INTERVAL_MS).toBe(60 * MINUTE);
    stop();
  });

  it('stop 之后不再扫描', () => {
    vi.useFakeTimers();
    const start = Date.parse('2026-01-01T00:00:00.000Z');
    vi.setSystemTime(start);

    const archive = vi.fn(() => 0);
    const stop = startArchiveSweep({ thresholdMinutes: () => 60, archive });
    stop();
    vi.advanceTimersByTime(10 * MINUTE);
    expect(archive).toHaveBeenCalledTimes(1); // 只有启动那一轮
  });

  it('归档发生时回调一次，阈值变更后立刻按新阈值走', () => {
    vi.useFakeTimers();
    const start = Date.parse('2026-01-01T00:00:00.000Z');
    vi.setSystemTime(start);

    let minutes = 60;
    const onArchived = vi.fn();
    const stop = startArchiveSweep({
      thresholdMinutes: () => minutes,
      archive: () => 1,
      onArchived,
    });

    // 启动那一轮就归档了一次
    expect(onArchived).toHaveBeenCalledTimes(1);
    expect(onArchived).toHaveBeenLastCalledWith(1, 60);

    vi.advanceTimersByTime(MINUTE);
    expect(onArchived).toHaveBeenCalledTimes(2);
    expect(onArchived).toHaveBeenLastCalledWith(1, 60);

    // 阈值改成 5 分钟 —— 下一轮就按新阈值算，不必重启。
    minutes = 5;
    vi.advanceTimersByTime(MINUTE);
    expect(onArchived).toHaveBeenLastCalledWith(1, 5);
    stop();
  });
});
