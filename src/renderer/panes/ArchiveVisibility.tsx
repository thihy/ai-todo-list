import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconCheck, IconHistory } from '../components/icons';
import { useAnchoredMenu } from '../hooks/useAnchoredMenu';

const archiveRanges = [
  ['hidden', '不显示'],
  ['week', '近 7 天内归档'],
  ['month', '近 1 个月内归档'],
  ['half-year', '近 6 个月内归档'],
  ['year', '近 1 年内归档'],
  ['all', '全部时间'],
] as const;

export type ArchiveRange = typeof archiveRanges[number][0];

function monthsBefore(date: Date, months: number): Date {
  const result = new Date(date);
  result.setDate(1);
  result.setMonth(result.getMonth() - months);
  const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(date.getDate(), lastDay));
  return result;
}

export function archiveCutoff(range: ArchiveRange): number | undefined {
  const now = new Date();
  switch (range) {
    case 'week': return now.setDate(now.getDate() - 7);
    case 'month': return monthsBefore(now, 1).getTime();
    case 'half-year': return monthsBefore(now, 6).getTime();
    case 'year': return monthsBefore(now, 12).getTime();
    default: return undefined;
  }
}

const localDate = new Intl.DateTimeFormat('zh-CN');
const localDateTime = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium', timeStyle: 'medium',
});

function calendarDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

export function TaskStatusTime({ timestamp }: { timestamp: number }) {
  const date = new Date(timestamp);
  const now = new Date();
  let months = (now.getFullYear() - date.getFullYear()) * 12 + now.getMonth() - date.getMonth();
  if (months > 0 && calendarDay(date) > calendarDay(monthsBefore(now, months))) months--;
  const days = Math.max(0, (calendarDay(now) - calendarDay(date)) / 86_400_000);
  const age = months >= 12 ? `${Math.floor(months / 12)} 年前`
    : months > 0 ? `${months} 个月前`
    : days > 0 ? `${days} 天前` : '今天';
  return <time className="task-row__status-time" dateTime={date.toISOString()} title={localDateTime.format(date)}>
    {days === 0 ? age : `${localDate.format(date)}（${age}）`}
  </time>;
}

export function ArchiveVisibility({ value, onChange }: {
  value: ArchiveRange;
  onChange: (value: ArchiveRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const position = useAnchoredMenu(open, trigger, menu);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const selectedLabel = archiveRanges.find(([range]) => range === value)?.[1];

  return <>
    <button ref={trigger} type="button" className={`task-list__history${value !== 'hidden' ? ' is-active' : ''}`}
      aria-label="显示已归档任务" aria-expanded={open} aria-controls={open ? menuId : undefined}
      title={`显示已归档任务 · ${selectedLabel}`} onClick={() => setOpen(!open)}>
      <IconHistory size={15} aria-hidden="true" />
    </button>
    {open && createPortal(
      <div ref={menu} id={menuId} className="task-list__history-popup" role="group" aria-label="显示已归档任务"
        style={position}
        onBlur={event => {
          if (event.relatedTarget !== trigger.current && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            close();
          }
        }}>
        <div className="task-list__history-label">显示已归档任务</div>
        {archiveRanges.map(([range, label]) => (
          <button key={range} type="button" aria-pressed={range === value} onClick={() => {
            onChange(range);
            close();
          }}>
            {label}{range === value && <IconCheck size={13} aria-hidden="true" />}
          </button>
        ))}
      </div>, document.body,
    )}
  </>;
}
