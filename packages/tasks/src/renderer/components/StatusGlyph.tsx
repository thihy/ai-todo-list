// Shared status vocabulary + glyph. Extracted from TodoListPane so the
// detail editor's inline status pill reuses the exact same colours, labels,
// and lifecycle cycle as the list row — one source of truth for how a
// TodoStatus looks and reads across surfaces.

import React from 'react';
import type { TodoStatus } from '@ai-todo/contracts';
import { IconCheck, IconClose } from '@ai-todo/app-ui';

export const STATUS_LABEL: Record<TodoStatus, string> = {
  next: '未完成',
  doing: '进行中',
  done: '已完成',
  cancelled: '已取消',
  blocked: '阻塞中',
};

// Click the status to cycle forward through the lifecycle. The two
// "off-track" terminal states (已取消 / 阻塞中) are in the cycle so a single
// click can reach them without a separate UI; the cycle returns to 未完成
// after 阻塞中 so nothing gets stuck.
export function nextStatus(s: TodoStatus): TodoStatus {
  const order: TodoStatus[] = ['next', 'doing', 'done', 'cancelled', 'blocked'];
  const idx = order.indexOf(s);
  if (idx < 0) return 'next';
  return order[(idx + 1) % order.length];
}

export const StatusGlyph: React.FC<{ status: TodoStatus }> = ({ status }) => {
  const color = status === 'done' ? 'var(--accent-success)'
    : status === 'doing' ? 'var(--accent-primary)'
    : status === 'blocked' ? 'var(--accent-danger)'
    : 'var(--fg-secondary)';
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" style={{ color }}>
      <rect x="2" y="2" width="14" height="14" rx="3" stroke="currentColor" strokeWidth="1.6"
        fill={status === 'done' ? 'currentColor' : undefined} />
      {status === 'doing' && <path d="M2 9H9V16H5a3 3 0 0 1-3-3Z" fill="currentColor" />}
      {status === 'done' && <IconCheck size={14} x={2} y={2} stroke="#fff" strokeWidth={2} />}
      {status === 'blocked' && <path d="M5.7 9h6.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />}
      {status === 'cancelled' && <IconClose size={12} x={3} y={3} strokeWidth={1.8} />}
    </svg>
  );
};
