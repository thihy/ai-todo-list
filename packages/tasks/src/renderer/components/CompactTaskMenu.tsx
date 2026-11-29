import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTodo } from '@ai-todo/app-ui';
import { IconCheck, IconClose, IconFlag, IconHistory, IconPause, IconPencil } from '@ai-todo/app-ui';
import { commandWork, WorkPlay } from './TaskWork';
import type { Priority, TodoStatus } from '@ai-todo/contracts';
import './compact-task-menu.css';

const priorities: Array<[Priority, string]> = [
  ['very-high', '极高'], ['high', '高'], ['medium', '中'], ['low', '低'], ['very-low', '极低'],
];

export function CompactTaskMenu() {
  const todoId = decodeURIComponent(location.hash.slice('#/compact-task-menu/'.length));
  const { todo, error: readError } = useTodo(todoId);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const menu = useRef<HTMLElement>(null);
  const running = todo?.workSession?.startedAt != null;
  const start = todo?.workSession && !running ? '继续处理' : '开始处理';
  useEffect(() => { if (todo) menu.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus(); }, [todo]);
  const close = () => window.close();
  const execute = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try { await action(); close(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setBusy(false); }
  };
  const update = async (patch: { status?: TodoStatus; priority?: Priority }) => {
    const result = await window.todoList.todo.update(todoId, patch);
    if (!result.ok) throw Error(result.message);
  };
  const progress = async () => {
    const result = await window.todoList.app.compactProgress(todoId);
    if (!result.ok) throw Error(result.message);
  };
  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Tab'].includes(event.key)) return;
    const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
    if (!options.length) return;
    event.preventDefault();
    const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.shiftKey ? -1 : 1;
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    options[(index + direction + options.length) % options.length]?.focus();
  };
  return <main className="compact-task-menu" aria-label="任务操作" ref={menu} onKeyDown={keyDown}>
    {!todo ? <p role="status">{readError || '正在加载任务…'}</p> : <>
      <div className="compact-task-menu__status" role="group" aria-label="状态操作">
        <button type="button" title={start} aria-label={start} aria-pressed={running} disabled={busy || running}
          onClick={() => void execute(() => commandWork(todoId, todo.workSession ? 'resume' : 'start'))}><WorkPlay size={16} /></button>
        <button type="button" title="标记阻塞" aria-label="标记阻塞" aria-pressed={todo.status === 'blocked'} disabled={busy}
          onClick={() => void execute(() => update({ status: 'blocked' }))}><span className="compact-task-menu__ring"><IconPause size={11} /></span></button>
        <button type="button" title="标记完成" aria-label="标记完成" aria-pressed={todo.status === 'done'} disabled={busy}
          onClick={() => void execute(() => update({ status: 'done' }))}><span className="compact-task-menu__ring"><IconCheck size={11} /></span></button>
        <button type="button" title="取消任务" aria-label="取消任务" aria-pressed={todo.status === 'cancelled'} disabled={busy}
          onClick={() => void execute(() => update({ status: 'cancelled' }))}><span className="compact-task-menu__ring"><IconClose size={11} /></span></button>
      </div>
      <div className="compact-task-menu__priority" role="group" aria-label="优先级">
        <span><IconFlag size={12} />优先级</span>
        <div>{priorities.map(([value, label]) => <button key={value} type="button" disabled={busy}
          aria-pressed={todo.priority === value} onClick={() => void execute(() => update({ priority: value }))}>{label}</button>)}</div>
      </div>
      <div className="compact-task-menu__more">
        <button type="button" disabled={busy} onClick={() => void execute(() => update({ status: 'next' }))}><IconHistory size={14} />恢复待办</button>
        <button type="button" disabled={busy} onClick={() => void execute(progress)}><IconPencil size={14} />录入进展</button>
      </div>
      {error && <p className="compact-task-menu__error" role="alert">{error}</p>}
    </>}
  </main>;
}
