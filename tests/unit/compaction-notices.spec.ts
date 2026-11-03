import { expect, it } from 'vitest';
import { SessionManager, type AgentSession, type AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import { createPiActivityReporter } from '../../src/main/ai/sdk-compaction-events';
import { importedEvents } from '../../src/main/ai/legacy-transcripts';
import { piHistoryEvents } from '../../src/main/ai/pi-events';
import { foldHistory, type AIRawEvent } from '../../src/main/ai/runtime';
import { projectStreamTurn } from '../../src/renderer/ai/stream-turn';
import type { AIStreamEvent } from '../../src/shared/ai-types';
import { normalizeAssistantBlocks } from '../../src/renderer/ai/normalize-assistant-blocks';

it.each(['completed', 'failed', 'cancelled', 'skipped'] as const)('preserves %s native timing in live and replayed conversation without adding model messages', outcome => {
  const manager = SessionManager.inMemory('.');
  manager.appendMessage({ role: 'user', content: 'Keep current work', timestamp: 100 });
  const before = manager.buildSessionContext().messages;
  let now = 10000;
  const events: AIRawEvent[] = [];
  const report = createPiActivityReporter({ sessionManager: manager } as AgentSession, event => events.push(event), () => now);
  report({ type: 'compaction_start', reason: 'threshold' });
  now = 13250;
  report({ type: 'compaction_end', reason: 'threshold', aborted: outcome === 'cancelled', willRetry: false,
    result: outcome === 'completed' ? { summary: 'Native summary', firstKeptEntryId: 'kept', tokensBefore: 1000 } : undefined,
    ...(outcome === 'failed' ? { errorMessage: 'Native summary failed' } : {}) } as AgentSessionEvent);
  const notices = events.filter(event => event.type === 'assistant/compaction');
  expect(notices).toHaveLength(2);
  expect(notices[0].data).toMatchObject({ phase: 'start', at: 10000, startedAt: 10000 });
  expect(notices[1].data).toMatchObject({ phase: 'end', at: 13250, startedAt: 10000, outcome });
  expect(manager.buildSessionContext().messages).toEqual(before);
  const replay = importedEvents(manager.getEntries(), piHistoryEvents);
  expect(replay.filter(event => event.type === 'assistant/compaction')).toEqual(notices);
  expect(foldHistory(replay).filter(turn => turn.type === 'compaction')).toEqual(notices.map(event => ({ type: 'compaction', notice: event.data })));
  const stream: AIStreamEvent[] = events.map((event, index) => ({ type: 'sessionEvent', invocationId: 'invocation', event, ts: index }));
  const blocks = projectStreamTurn(stream, 'invocation')!.blocks;
  expect(blocks).toEqual(notices.map(event => ({ kind: 'compaction', notice: event.data })));
  expect(normalizeAssistantBlocks(blocks, { settled: true })).toEqual(blocks);
});

it('does not invent a start time for an unmatched native failure event', () => {
  const manager = SessionManager.inMemory('.');
  const events: AIRawEvent[] = [];
  const report = createPiActivityReporter({ sessionManager: manager } as AgentSession, event => events.push(event), () => 20000);
  report({ type: 'compaction_end', reason: 'overflow', result: undefined, aborted: false, willRetry: false, errorMessage: 'Recovery exhausted' });
  expect(events.find(event => event.type === 'assistant/compaction')?.data).toMatchObject({ phase: 'end', at: 20000, outcome: 'failed' });
  expect(events.find(event => event.type === 'assistant/compaction')?.data).not.toHaveProperty('startedAt', expect.any(Number));
});
