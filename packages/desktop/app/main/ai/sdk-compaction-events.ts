import { randomUUID } from 'node:crypto';
import type { AgentSession, AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import { COMPACTION_NOTICE_ENTRY, type AICompactionNotice } from '../../shared/ai-compaction';
import { piSessionActivity } from './pi-events';
import type { AIRawEvent } from './runtime';
import { logger } from '../logger';

/** Observe native events only; Pi retains all compaction and retry control. */
export function createPiActivityReporter(session: AgentSession, emit: (event: AIRawEvent) => void, now = Date.now) {
  let pending: { id: string; startedAt: number } | undefined;
  const publish = (notice: AICompactionNotice) => {
    try { session.sessionManager.appendCustomEntry(COMPACTION_NOTICE_ENTRY, notice); }
    catch (error) { logger.warn(`Could not persist compaction notice: ${String(error)}`); }
    emit({ type: 'assistant/compaction', data: notice });
  };
  return (event: AgentSessionEvent) => {
    for (const activity of piSessionActivity(event)) emit(activity);
    if (event.type === 'compaction_start') {
      pending = { id: randomUUID(), startedAt: now() };
      publish({ id: pending.id, phase: 'start', at: pending.startedAt, startedAt: pending.startedAt });
    } else if (event.type === 'compaction_end') {
      publish({ id: pending?.id ?? randomUUID(), phase: 'end', at: now(), startedAt: pending?.startedAt,
        outcome: event.aborted ? 'cancelled' : event.errorMessage ? 'failed' : event.result ? 'completed' : 'skipped',
        ...(event.errorMessage ? { message: event.errorMessage } : {}) });
      pending = undefined;
    }
  };
}
