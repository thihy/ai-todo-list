// QUALITY-01 — health check IPC handler.
//
// Single channel `app.health.check` returning a deterministic rule
// report. The renderer subscribes to `app:health-checked` (pushed
// after every mutating IPC) and re-renders without polling.
//
// We deliberately do NOT include AI suggestions here — that's a
// future layer (AI-01 / QUALITY-02). The handler must stay pure
// + deterministic so the renderer can diff reports across time
// and the user can trust the count.

import { okResult, failResult, register } from './router';
import { runHealthRules, type HealthIssue } from '../health/rules';
import { logger } from '../logger';
import type { HealthTaskView } from '../health/rules';

/**
 * 任务视角的数据源 —— 由调用方注入（v37 起任务数据住在文件里，
 * 健康规则不再自己查数据库）。
 */
export type HealthTaskSource = () => HealthTaskView[];

export function registerHealthHandlers(tasks: HealthTaskSource): void {
  register('app.health.check', () => {
    try {
      const issues = runHealthRules(tasks());
      return Promise.resolve(okResult({ issues, checkedAt: Date.now() }));
    } catch (err) {
      logger.error(`health.check failed: ${(err as Error).message}`);
      return Promise.resolve(failResult('health_check_failed', (err as Error).message));
    }
  });
}

/** Re-export the HealthIssue type so the renderer can import it from
 *  here if it ever needs to (e.g. when building a dedicated
 *  /health route). The IPC schema's mirror is the canonical one for
 *  IPC contracts — see shared/ipc-schema.ts. */
export type { HealthIssue };