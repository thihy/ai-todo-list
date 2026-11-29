import React, { useMemo, useRef, useState } from 'react';
import { emitDataChanged, useSettings, useTodos } from '@ai-todo/app-ui';
import { localDateKey, type CalendarDayMark, type Todo } from '@ai-todo/contracts';
import './task-calendar.css';

const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
const dayFormat = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });

function monthDays(month: Date): Date[] {
  const year = month.getFullYear();
  const index = month.getMonth();
  const offset = new Date(year, index, 1).getDay();
  const length = new Date(year, index + 1, 0).getDate();
  return Array.from({ length: Math.ceil((length + offset) / 7) * 7 },
    (_, day) => new Date(year, index, day + 1 - offset));
}

export function TaskCalendarPane({ onSelectTask }: { onSelectTask: (id: string) => void }) {
  const [selected, setSelected] = useState(() => new Date());
  const [month, setMonth] = useState(() => new Date());
  const [query, setQuery] = useState('');
  const [dragged, setDragged] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [reschedule, setReschedule] = useState<Todo | null>(null);
  const [newDate, setNewDate] = useState('');
  const [draft, setDraft] = useState<CalendarDayMark | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const { data, loading, error, refresh } = useTodos({});
  const { data: settings, patch } = useSettings();
  const selectedKey = localDateKey(selected);
  const today = localDateKey();
  const days = useMemo(() => monthDays(month), [month]);
  const tasks = useMemo(() => data.filter(task => task.kind !== 'group' && !task.archivedAt && !task.deletedAt), [data]);
  const byDate = useMemo(() => {
    const dates = new Map<string, Todo[]>();
    for (const task of tasks) {
      if (!task.plannedFor) continue;
      const list = dates.get(task.plannedFor) ?? [];
      list.push(task);
      dates.set(task.plannedFor, list);
    }
    return dates;
  }, [tasks]);
  const available = tasks.filter(task => !task.plannedFor && task.status !== 'done' && task.status !== 'cancelled'
    && task.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  function chooseDay(day: Date) {
    setSelected(day);
    setMonth(new Date(day.getFullYear(), day.getMonth(), 1));
    setDraft(null);
    setReschedule(null);
    setMessage('');
  }

  function shiftMonth(step: number) {
    chooseDay(new Date(month.getFullYear(), month.getMonth() + step, 1));
  }

  async function saveTask(task: Todo, date: string) {
    if (pending.current || !date || task.plannedFor === date) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      const result = await window.todoList.todo.update(task.id, { plannedFor: date });
      if (!result.ok) throw new Error(result.message ?? '安排任务失败');
      const [year, monthNumber, day] = date.split('-').map(Number);
      chooseDay(new Date(year, monthNumber - 1, day));
      emitDataChanged('todos');
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : '安排任务失败');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function saveDay(mark: CalendarDayMark | null) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      await patch({ calendarDay: { date: selectedKey, mark } });
      setDraft(null);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : '保存日期失败');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function startDrag(event: React.DragEvent, task: Todo) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', task.title);
    setDragged(task.id);
  }

  function endDrag() {
    setDragged(null);
    setTarget(null);
  }

  function taskRow(task: Todo, scheduled: boolean) {
    return <li key={task.id} draggable={!busy} onDragStart={event => startDrag(event, task)}
      onDragEnd={endDrag} className="task-calendar__task">
      <span aria-hidden="true" className="task-calendar__grip">⠿</span>
      <button type="button" className="task-calendar__task-title" title={task.title} onClick={() => onSelectTask(task.id)}>{task.title}</button>
      <button type="button" className="btn-secondary" disabled={busy}
        onClick={() => {
          if (scheduled) {
            setReschedule(task);
            setNewDate(selectedKey);
          } else void saveTask(task, selectedKey);
        }}>{scheduled ? '改期' : '安排'}</button>
    </li>;
  }

  const mark = settings?.calendarDays?.[selectedKey];
  const selectedWorking = mark?.working ?? ![0, 6].includes(selected.getDay());
  const labelLength = [...(draft?.label?.trim() ?? '')].length;
  return <section className="task-calendar" aria-label="任务日历">
    <h1>任务日历</h1>
    <div className="task-calendar__layout">
      <div className="task-calendar__month">
        <div className="task-calendar__toolbar">
          <button type="button" className="btn-secondary" aria-label="上个月" disabled={busy} onClick={() => shiftMonth(-1)}>‹</button>
          <strong>{month.getFullYear()}年{month.getMonth() + 1}月</strong>
          <button type="button" className="btn-secondary" aria-label="下个月" disabled={busy} onClick={() => shiftMonth(1)}>›</button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => chooseDay(new Date())}>今天</button>
        </div>
        <div className="task-calendar__grid">
          {weekdays.map(weekday => <div key={weekday} className="task-calendar__weekday">{weekday}</div>)}
          {days.map(day => {
            const key = localDateKey(day);
            const weekend = [0, 6].includes(day.getDay());
            const dayMark = settings?.calendarDays?.[key];
            const working = dayMark?.working ?? !weekend;
            const tone = weekend ? working ? 'extra-work' : 'weekend' : working ? 'work' : 'day-off';
            const entries = byDate.get(key) ?? [];
            const selectedDay = selectedKey === key;
            return <div key={key}
              className={['task-calendar__day', 'is-' + tone, selectedDay && 'is-selected',
                target === key && 'is-drop-target', month.getMonth() !== day.getMonth() && 'is-outside'].filter(Boolean).join(' ')}
              onDragOver={event => {
                if (!dragged || busy) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setTarget(key);
              }}
              onDragLeave={event => {
                if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setTarget(null);
              }}
              onDrop={event => {
                if (!dragged || busy) return;
                event.preventDefault();
                const task = tasks.find(item => item.id === dragged);
                endDrag();
                if (task) void saveTask(task, key);
              }}>
              <button type="button" className="task-calendar__date" aria-pressed={selectedDay}
                aria-current={key === today ? 'date' : undefined} disabled={busy}
                aria-label={dayFormat.format(day) + ' · ' + (working ? '工作日' : '非工作日') + (dayMark?.label ? ' · ' + dayMark.label : '')}
                onClick={() => chooseDay(day)}>
                <span>{day.getDate()}</span>
                {dayMark?.label && <span className="task-calendar__note" data-length={[...dayMark.label].length}>{dayMark.label}</span>}
              </button>
              {entries.slice(0, 2).map(task => <button key={task.id} type="button" draggable={!busy}
                onDragStart={event => startDrag(event, task)} onDragEnd={endDrag}
                onClick={() => chooseDay(day)} className="task-calendar__chip" title={task.title}>⠿ {task.title}</button>)}
              {entries.length > 2 && <button type="button" className="task-calendar__chip" onClick={() => chooseDay(day)}>另有 {entries.length - 2} 项</button>}
            </div>;
          })}
        </div>
      </div>
      <aside className="task-calendar__details" aria-label="日期任务">
        <header>
          <h2>{dayFormat.format(selected)}</h2>
          <button type="button" className="btn-secondary" disabled={busy || !settings}
            aria-expanded={draft !== null} aria-controls="calendar-date-settings"
            onClick={() => setDraft(current => current ? null : { working: selectedWorking, label: mark?.label ?? '' })}>日期设置</button>
        </header>
        {draft && <form id="calendar-date-settings" className="task-calendar__form" onSubmit={event => {
          event.preventDefault();
          void saveDay(draft);
        }}>
          <label>是否为工作日
            <select value={draft.working ? 'work' : 'rest'} onChange={event => setDraft({ ...draft, working: event.target.value === 'work' })}>
              <option value="work">工作日</option>
              <option value="rest">非工作日</option>
            </select>
          </label>
          <label>日期备注
            <input value={draft.label ?? ''} placeholder="例如：体检、月末补班"
              onChange={event => setDraft({ ...draft, label: [...event.target.value].slice(0, 4).join('') })} />
          </label>
          <div className="task-calendar__actions">
            <button type="button" className="btn-secondary" disabled={busy || !mark} onClick={() => void saveDay(null)}>恢复默认</button>
            <button type="submit" className="btn-primary" disabled={busy || labelLength === 1}>保存</button>
          </div>
        </form>}
        {message && <p role="alert">{message}</p>}
        {error && <p role="alert">{error} <button type="button" onClick={() => void refresh()}>重试</button></p>}
        {loading && !data.length && <p role="status">正在加载任务…</p>}
        <h3>已安排</h3>
        <ul>{(byDate.get(selectedKey) ?? []).map(task => taskRow(task, true))}</ul>
        {!loading && !error && !byDate.has(selectedKey) && <p>当天暂无已安排任务</p>}
        {reschedule && <form className="task-calendar__form" onSubmit={event => {
          event.preventDefault();
          void saveTask(reschedule, newDate);
        }}>
          <label>新计划日<input type="date" required value={newDate} onChange={event => setNewDate(event.target.value)} /></label>
          <div className="task-calendar__actions">
            <button className="btn-secondary" type="button" onClick={() => setReschedule(null)}>取消</button>
            <button className="btn-primary" type="submit" disabled={busy || !newDate || newDate === selectedKey}>确认改期</button>
          </div>
        </form>}
        <h3>未安排</h3>
        <input type="search" aria-label="搜索未安排任务" placeholder="搜索任务" value={query}
          onChange={event => setQuery(event.target.value)} />
        <ul>{available.map(task => taskRow(task, false))}</ul>
        {!loading && !error && !available.length && <p>{query.trim() ? '没有匹配的任务' : '暂无未安排任务'}</p>}
      </aside>
    </div>
  </section>;
}
