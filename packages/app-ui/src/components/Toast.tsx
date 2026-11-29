// Toast bus + host. No external deps.
//
// The host renders INSIDE the task-list column (left pane) at the bottom,
// stacked upward above the footer — not as a fixed bottom-right overlay.
// See `.toast-host` in global.css for the anchoring.

import React, { useCallback, useEffect, useRef, useState } from 'react';

export type ToastKind = 'info' | 'success' | 'warn' | 'error';
export interface ToastAction {
  label: string;
  run: () => void;
}
export interface Toast {
  id: string;
  kind: ToastKind;
  message: string;
  /** Auto-dismiss after N ms; 0 means sticky. */
  ttl: number;
  /** Optional inline action (e.g. 恢复 on a "已删除" toast). Clicking it
   *  runs `run()` then dismisses the toast. */
  action?: ToastAction;
  /** Show a live countdown (seconds remaining) next to the action.
   *
   *  Only meaningful for toasts that carry an `action` — the countdown is
   *  the user's cue for "you still have N seconds to undo". The number is
   *  derived from `ttl`, so it can never disagree with the actual
   *  dismissal time. */
  countdown?: boolean;
}

export interface ToastBus {
  push(t: Omit<Toast, 'id'>): string;
  dismiss(id: string): void;
}

export function useToastBus(): ToastBus {
  const ref = useRef<((t: Toast) => void) | null>(null);

  const bus: ToastBus = {
    push: (t) => {
      const id = crypto.randomUUID();
      ref.current?.({ id, ...t });
      return id;
    },
    dismiss: () => {
      // no-op; consumers hide via state
    },
  };

  // expose setter once mounted
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (bus as any).__setListener = (fn: (t: Toast) => void) => {
    ref.current = fn;
  };
  return bus;
}

/** One ticking second for every visible countdown toast. */
const COUNTDOWN_TICK_MS = 250;

export const ToastHost: React.FC<{ bus: ToastBus }> = ({ bus }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);
  // Wall-clock ms when each toast was created — the countdown is measured
  // against this, not against a timer that could drift or be throttled
  // while the window is in the background.
  const createdAt = useRef(new Map<string, number>());
  const [, forceTick] = useState(0);

  const dismiss = useCallback((id: string) => {
    createdAt.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (bus as any).__setListener?.((t: Toast) => {
      createdAt.current.set(t.id, Date.now());
      setToasts((prev) => [...prev, t]);
      if (t.ttl > 0) {
        setTimeout(() => dismiss(t.id), t.ttl);
      }
    });
  }, [bus, dismiss]);

  // Only tick while something actually shows a countdown.
  const hasCountdown = toasts.some((t) => t.countdown && t.ttl > 0);
  useEffect(() => {
    if (!hasCountdown) return;
    const timer = setInterval(() => forceTick((n) => n + 1), COUNTDOWN_TICK_MS);
    return () => clearInterval(timer);
  }, [hasCountdown]);

  return (
    <div className="toast-host" role="region" aria-live="polite" aria-label="通知">
      {toasts.map((t) => {
        const remaining = t.countdown && t.ttl > 0
          ? Math.max(0, t.ttl - (Date.now() - (createdAt.current.get(t.id) ?? Date.now())))
          : 0;
        return (
          <div key={t.id} role="status" className={`toast toast--${t.kind}`}>
            <span className="toast__msg" title={t.message}>{t.message}</span>
            {t.countdown && t.ttl > 0 && (
              <span className="toast__countdown" aria-label={`${Math.ceil(remaining / 1000)} 秒后可撤销`}>
                {Math.ceil(remaining / 1000)}s
              </span>
            )}
            {t.action && (
              <button
                type="button"
                className="toast__action"
                onClick={() => {
                  try { t.action?.run(); } finally { dismiss(t.id); }
                }}
              >
                {t.action.label}
              </button>
            )}
            <button type="button" className="toast__close" onClick={() => dismiss(t.id)} aria-label="关闭通知">
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
};
