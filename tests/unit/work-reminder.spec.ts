import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: class {},
  screen: {},
}));

import { startWorkReminderMonitor } from '../../packages/desktop/app/main/notification/work-reminder';

afterEach(() => {
  vi.useRealTimers();
});

describe('work reminder lifecycle', () => {
  it('clears its polling interval when stopped', () => {
    vi.useFakeTimers();
    const tick = vi.fn(() => undefined);
    const monitor = startWorkReminderMonitor({ tick });

    expect(tick).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(1);
    monitor.stop();
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(5_000);
    expect(tick).toHaveBeenCalledOnce();
  });
});
