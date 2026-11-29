import { useEffect, useState } from 'react';
import type { Todo } from '@ai-todo/contracts';
import { workElapsed, type TaskWorkCommand } from '@ai-todo/contracts';
import { IconClose, IconPause, IconPin, IconStop } from '@ai-todo/app-ui';
import './task-work.css';

export function usePinnedWork(): Todo[] {
  const [todos, setTodos] = useState<Todo[]>([]);
  useEffect(() => {
    if (!window.todoList?.todo?.pinnedWork) return;
    let revision = 0;
    const refresh = () => {
      const request = ++revision;
      void window.todoList.todo.pinnedWork().then(result => {
        if (request === revision && result.ok) setTodos(result.data);
      }).catch(() => {});
    };
    const off = window.todoList.on('app:data-changed', ({ scope }) => { if (scope === 'todos') refresh(); });
    refresh();
    return () => { revision++; off(); };
  }, []);
  return todos;
}

export function WorkPlay({ size = 13 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4"
    strokeLinejoin="round" aria-hidden="true"><path d="m5 3.5 6.5 3.5L5 10.5z" /></svg>;
}

export async function commandWork(id: string, command: TaskWorkCommand): Promise<void> {
  const result = await window.todoList.todo.work(id, command);
  if (!result.ok) throw Error(result.message);
}

export function TaskWorkControls({ todo }: { todo: Todo }) {
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = todo.workSession?.startedAt != null;
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running, todo.workSession?.startedAt]);
  if (todo.kind === 'group' || todo.deletedAt !== null || todo.archivedAt !== null ||
    todo.status === 'done' || todo.status === 'cancelled') return null;
  const run = async (command: TaskWorkCommand) => {
    setBusy(true);
    setError('');
    try { await commandWork(todo.id, command); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  const session = todo.workSession;
  const seconds = session ? Math.floor(workElapsed(session, now) / 1000) : 0;
  const duration = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  const action = running ? '暂停处理' : session ? '继续处理' : '开始处理';
  return <span className="task-work-controls" onClick={event => event.stopPropagation()}
    onDoubleClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    {session && <span className={running ? 'task-work-time' : 'task-work-time is-paused'}>{running ? duration : '已暂停'}</span>}
    <button type="button" title={error || action} aria-label={action} disabled={busy}
      onClick={() => void run(running ? 'pause' : session ? 'resume' : 'start')}>
      {running ? <IconPause size={14} /> : <WorkPlay size={14} />}
    </button>
    {session && <button type="button" title="结束处理" aria-label="结束处理" disabled={busy}
      onClick={() => void run('end')}><IconStop size={14} /></button>}
    {error && <span className="task-work-error" role="alert">{error}</span>}
  </span>;
}

export function PinnedWork({ todos, onSelect }: { todos: Todo[]; onSelect: (id: string) => void }) {
  return <section className="task-work-pinned" aria-label="置顶任务">
    {todos.map(todo => <div className="task-work-pinned-row" key={todo.id}>
      <IconPin size={14} />
      <button type="button" className="task-work-pinned-title" title={todo.title} onClick={() => onSelect(todo.id)}>{todo.title}</button>
      <TaskWorkControls todo={todo} />
    </div>)}
  </section>;
}

export function WorkReminder() {
  const todo = usePinnedWork().find(task => task.workSession?.startedAt != null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (command: 'continue' | 'end') => {
    if (!todo) return;
    setBusy(true);
    try { await commandWork(todo.id, command); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  return <main className="work-reminder">
    <button className="work-reminder-close" type="button" title="关闭提醒" aria-label="关闭提醒"
      onClick={() => window.close()}><IconClose size={14} /></button>
    <h1>还在处理这个任务吗？</h1>
    <p>{todo?.title} · 已处理 1 小时</p>
    <p className="work-reminder-note" role={error ? 'alert' : undefined}>{error || '10 分钟内未确认将自动结束处理'}</p>
    <footer>
      <button type="button" disabled={!todo || busy} onClick={() => void act('continue')}>继续处理</button>
      <button type="button" disabled={!todo || busy} onClick={() => void act('end')}>结束处理</button>
    </footer>
  </main>;
}
