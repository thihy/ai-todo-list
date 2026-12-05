import { describe, expect, it } from 'vitest';
import type { AIStreamEvent } from '../../packages/desktop/app/shared/ai-types';
import { compactAiStreamEvents } from '@ai-todo/app-ui';
import { projectStreamTurn } from '@ai-todo/ai/renderer';

describe('compactAiStreamEvents', () => {
  it('never truncates the active invocation while bounding older residue', () => {
    const historical = Array.from({ length: 260 }, (_, index): AIStreamEvent => ({
      type: 'sessionEvent',
      invocationId: 'old',
      event: { type: 'step/start', data: { index } },
    }));
    const active = Array.from({ length: 340 }, (_, index): AIStreamEvent => ({
      type: 'toolCall',
      invocationId: 'active',
      toolName: `tool-${index}`,
      args: {},
      result: {},
      ok: true,
    }));

    const compacted = compactAiStreamEvents([...historical, ...active], 'active');

    expect(compacted.filter((event) => event.invocationId === 'active')).toHaveLength(340);
    expect(compacted.filter((event) => event.invocationId === 'old')).toHaveLength(200);
    expect((compacted[0] as Extract<AIStreamEvent, { type: 'sessionEvent' }>).event.data).toEqual({ index: 60 });
  });
});

describe('projectStreamTurn', () => {
  it('shows queued steering until delivery and clears it when the run ends', () => {
    const pending: AIStreamEvent = { type: 'sessionEvent', invocationId: 'run', event: { type: 'user/steering-queue', data: { messages: ['调整方向'] } } };
    expect(projectStreamTurn([pending], 'run')?.blocks).toEqual([{ kind: 'steering', text: '调整方向', pending: true }]);
    const delivered: AIStreamEvent[] = [
      pending,
      { type: 'sessionEvent', invocationId: 'run', event: { type: 'user/steering-queue', data: { messages: [] } } },
      { type: 'sessionEvent', invocationId: 'run', event: { type: 'user/steering', data: { text: '调整方向' } } },
    ];
    expect(projectStreamTurn(delivered, 'run')?.blocks).toEqual([{ kind: 'steering', text: '调整方向' }]);
    expect(projectStreamTurn([pending, { type: 'error', invocationId: 'run', message: '已停止' }], 'run')?.blocks).toEqual([]);
  });
  it('projects native compaction activity and clears it when settled', () => {
    const events: AIStreamEvent[] = [{ type: 'sessionEvent', invocationId: 'run', event: { type: 'assistant/activity', data: { activity: 'compacting' } } }];
    expect(projectStreamTurn(events, 'run')).toMatchObject({ activity: 'compacting', status: 'streaming', reasoningActive: false });
    expect(projectStreamTurn([...events, { type: 'error', invocationId: 'run', message: '压缩失败' }], 'run')).not.toHaveProperty('activity');
  });
  it.each([
    ['TOOL_OUTCOME_UNKNOWN', 'missing-result'],
    ['ABORTED', 'stopped'],
  ])('keeps %s distinct from execution failure', (code, state) => {
    const events: AIStreamEvent[] = [
      { type: 'sessionEvent', invocationId: 'run', event: { type: 'tool/call', data: { name: 'glob', callId: 'g1', arguments: '{}' } } },
      { type: 'sessionEvent', invocationId: 'run', event: { type: 'tool/result', data: {
        error: { code }, message: { source: { callId: 'g1' }, content: [{ isError: true, content: [{ type: 'text', text: 'interrupted' }] }] },
      } } },
    ];
    expect(projectStreamTurn(events, 'run').blocks[0]).toMatchObject({ kind: 'tool-call', state });
  });
  it('preserves reasoning, tool and text order and exposes metrics', () => {
    // Live wire uses `sessionEvent` envelopes carrying the raw AI
    // SessionEvent (projectStreamTurn is a pure function over that
    // stream). Synthetic `toolCall` events were the old React-updater
    // shape and are no longer emitted — only the session-event form
    // reaches projectStreamTurn now.
    const events: AIStreamEvent[] = [
      { type: 'reasoning', invocationId: 'run', text: '先分析', ts: 10 },
      { type: 'reasoning', invocationId: 'run', text: '再判断', ts: 11 },
      {
        type: 'sessionEvent',
        invocationId: 'run',
        event: {
          type: 'tool/call',
          data: {
            callId: 'tool-0',
            name: 'todo_create',
            toolTitle: '新建 TODO',
            arguments: JSON.stringify({ title: '新任务' }),
          },
        },
        ts: 12,
      },
      {
        type: 'sessionEvent',
        invocationId: 'run',
        event: {
          type: 'tool/result',
          data: {
            message: {
              source: { callId: 'tool-0' },
              content: [{ isError: false, content: [{ type: 'text', text: JSON.stringify({ id: 'todo-1' }) }] }],
            },
            meta: { id: 'todo-1' },
          },
        },
        ts: 13,
      },
      { type: 'token', invocationId: 'run', token: '已经', ts: 20 },
      { type: 'token', invocationId: 'run', token: '完成', ts: 21 },
      { type: 'done', invocationId: 'run', content: '已经完成', costUsd: 0, tokensOut: 2, ts: 30 },
      { type: 'token', invocationId: 'other', token: '不应出现', ts: 5 },
    ];

    expect(projectStreamTurn(events, 'run')).toEqual({
      reasoningActive: false,
      blocks: [
        { kind: 'reasoning', text: '先分析再判断' },
        {
          kind: 'tool-call',
          callId: 'tool-0',
          name: 'todo_create',
          toolTitle: '新建 TODO',
          args: { title: '新任务' },
          argsKnown: true,
          result: { id: 'todo-1' },
          resultKnown: true,
          presentationMeta: { id: 'todo-1' },
          ok: true,
          state: 'done',
        },
        { kind: 'text', text: '已经完成' },
      ],
      status: 'done',
      firstTokenTs: 20,
      endTs: 30,
      tokensOut: 2,
      createdTodoId: 'todo-1',
    });
  });

  it('uses done content when the provider emitted no token deltas', () => {
    const projection = projectStreamTurn([
      { type: 'done', invocationId: 'run', content: '一次性回答', costUsd: 0, ts: 40 },
    ], 'run');
    expect(projection?.blocks).toEqual([{ kind: 'text', text: '一次性回答' }]);
    expect(projection?.status).toBe('done');
  });
});

describe('reasoning activity follows observed events', () => {
  it('does not equate a pending turn with reasoning and clears activity at the actual reasoning boundary', () => {
    const pending: AIStreamEvent[] = [{ type: 'start', invocationId: 'phase' }];
    expect(projectStreamTurn(pending, 'phase')?.reasoningActive).toBe(false);
    const reasoning: AIStreamEvent[] = [...pending, { type: 'reasoning', invocationId: 'phase', text: '分析实际输入' }];
    expect(projectStreamTurn(reasoning, 'phase')?.reasoningActive).toBe(true);
    const ended: AIStreamEvent[] = [...reasoning, { type: 'sessionEvent', invocationId: 'phase', event: { type: 'assistant/reasoning-end' } }];
    expect(projectStreamTurn(ended, 'phase')?.reasoningActive).toBe(false);
    expect(projectStreamTurn(ended, 'phase')?.blocks).toEqual([{ kind: 'reasoning', text: '分析实际输入' }]);
    expect(projectStreamTurn([...reasoning, { type: 'token', invocationId: 'phase', token: '开始回复' }], 'phase')?.reasoningActive).toBe(false);
    expect(projectStreamTurn([...reasoning, { type: 'error', invocationId: 'phase', message: '连接中断' }], 'phase')?.reasoningActive).toBe(false);
  });
});
