import {
  WORK_CONFIRM_MS,
  WORK_SEGMENT_MS,
  localDateKey,
  workElapsed,
  workPinRank,
  workReminderAt,
  type TaskWorkCommand,
  type TaskWorkEvent,
  type TaskWorkSession,
} from '@ai-todo/contracts';
import type { TaskMeta, TaskMetaStore } from './task-meta.js';

function eligible(task: TaskMeta): boolean {
  return (
    task.kind === 'task' &&
    task.deletedAt === null &&
    task.archivedAt === null &&
    task.status !== 'done' &&
    task.status !== 'cancelled'
  );
}

export class TaskWorkService {
  constructor(
    private store: TaskMetaStore,
    private changed: () => void,
    private now = () => Date.now(),
  ) {}

  running(): TaskMeta | undefined {
    return this.store
      .all()
      .find(
        (task) =>
          eligible(task) &&
          task.status === 'doing' &&
          task.workSession?.startedAt != null,
      );
  }

  pinned(): TaskMeta[] {
    return this.store
      .all()
      .filter((task) => eligible(task) && workPinRank(task) > 0)
      .sort(
        (a, b) =>
          workPinRank(b) - workPinRank(a) ||
          b.updatedAt - a.updatedAt ||
          a.id.localeCompare(b.id),
      );
  }

  private write(
    task: TaskMeta,
    action: TaskWorkEvent['action'],
    session: TaskWorkSession | undefined,
    at: number,
  ): void {
    this.store.update(task.id, (meta) => {
      meta.workSession = session;
      meta.workEvents = [
        ...(meta.workEvents ?? []),
        { action, at, title: meta.title },
      ];
      meta.updatedAt = Math.max(meta.updatedAt, at);
      if (session?.startedAt != null) {
        meta.plannedFor = localDateKey(new Date(at));
        meta.status = 'doing';
      }
    });
  }

  tick(now = this.now()): TaskMeta | undefined {
    const running = this.running();
    let changed = false;
    for (const task of this.store.all()) {
      const session = task.workSession;
      if (!session) continue;
      const limit = workReminderAt(session);
      if (!eligible(task) || task.status !== 'doing') {
        this.write(task, 'end', undefined, now);
      } else if (now >= limit + WORK_CONFIRM_MS) {
        this.write(task, 'timeout', undefined, limit + WORK_CONFIRM_MS);
      } else if (session.startedAt !== null && task.id !== running?.id) {
        this.write(
          task,
          'pause',
          { elapsedMs: workElapsed(session, now), startedAt: null },
          now,
        );
      } else {
        continue;
      }
      changed = true;
    }
    if (changed) this.changed();
    const active = this.running();
    return active?.workSession && now >= workReminderAt(active.workSession)
      ? active
      : undefined;
  }

  command(id: string, command: TaskWorkCommand): void {
    const at = this.now();
    this.tick(at);
    const task = this.store.read(id);
    if (!eligible(task)) throw new Error('当前任务不能开始或继续处理');
    const session = task.workSession;
    if (command === 'pause' && session?.startedAt != null) {
      this.write(
        task,
        'pause',
        { startedAt: null, elapsedMs: workElapsed(session, at) },
        at,
      );
    } else if (command === 'end' && session) {
      this.write(task, 'end', undefined, at);
    } else if (
      command === 'continue' &&
      session?.startedAt != null &&
      at >= workReminderAt(session)
    ) {
      this.write(task, 'resume', { startedAt: at, elapsedMs: 0 }, at);
    } else if (
      (command === 'start' && !session) ||
      (command === 'resume' && session?.startedAt === null)
    ) {
      const previous = this.running();
      if (previous?.workSession) {
        this.write(
          previous,
          'pause',
          { startedAt: null, elapsedMs: workElapsed(previous.workSession, at) },
          at,
        );
      }
      const elapsed = session?.elapsedMs ?? 0;
      try {
        this.write(
          task,
          command,
          { startedAt: at, elapsedMs: elapsed >= WORK_SEGMENT_MS ? 0 : elapsed },
          at,
        );
      } finally {
        this.changed();
      }
      return;
    } else {
      throw new Error('处理状态已变化，请重试');
    }
    this.changed();
  }
}
