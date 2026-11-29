import type { CalendarDayMark } from '@ai-todo/contracts';

export function validateCalendarDate(date: string): void {
  const parsed = new Date(date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime())
    || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error('日期必须为有效的 YYYY-MM-DD');
  }
}

export function validateCalendarMark(mark: CalendarDayMark): CalendarDayMark {
  const label = typeof mark?.label === 'string' ? mark.label.trim() : '';
  if (typeof mark?.working !== 'boolean' || (mark.label !== undefined && typeof mark.label !== 'string')
    || (label && ([...label].length < 2 || [...label].length > 4))) {
    throw new Error('请选择工作日属性，备注须为 2 到 4 个字');
  }
  return { working: mark.working, ...(label ? { label } : {}) };
}
