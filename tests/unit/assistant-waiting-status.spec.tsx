import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AssistantTurnContent } from '../../src/renderer/ai/AssistantTurnContent';
import { piEvent, piSessionActivity } from '../../src/main/ai/pi-events';

it('describes an empty running turn as waiting, without claiming reasoning', () => {
  const html = renderToStaticMarkup(<AssistantTurnContent blocks={[]} status="streaming" />);
  expect(html).toContain('等待 AI 回复');
  expect(html).not.toContain('思考中');
  for (const status of ['done', 'error', 'cancelled'] as const) {
    expect(renderToStaticMarkup(<AssistantTurnContent blocks={[]} status={status} />)).not.toContain('等待 AI 回复');
  }
});
it('marks only explicitly active reasoning as running', () => {
  const blocks = [{ kind: 'reasoning' as const, text: '已收到的推理内容' }];
  expect(renderToStaticMarkup(<AssistantTurnContent blocks={blocks} status="streaming" />)).toContain('data-state="ok"');
  expect(renderToStaticMarkup(<AssistantTurnContent blocks={blocks} status="streaming" reasoningActive />)).toContain('data-state="running"');
  expect(renderToStaticMarkup(<AssistantTurnContent blocks={blocks} status="done" reasoningActive />)).toContain('data-state="ok"');
});
it('transmits the SDK reasoning-end event to the renderer', () => {
  expect(piEvent({ type: 'message_update', assistantMessageEvent: { type: 'thinking_end' } } as Parameters<typeof piEvent>[0])).toEqual([{ type: 'assistant/reasoning-end' }]);
});
it('shows actual compaction and retry activity, including after partial output', () => {
  expect(piSessionActivity({ type: 'compaction_start' })).toEqual([{ type: 'assistant/activity', data: { activity: 'compacting' } }]);
  const html = renderToStaticMarkup(<AssistantTurnContent blocks={[{ kind: 'reasoning', text: '已收到的内容' }, { kind: 'compaction', notice: { id: 'native', phase: 'start', at: 10000, startedAt: 10000 } }]} status="streaming" activity="compacting" />);
  expect(html).toContain('开始压缩上下文');
  expect(html).toContain('1970-01-01T00:00:10.000Z');
  expect(html).not.toContain('正在压缩对话历史');
  expect(html).not.toContain('等待 AI 回复');
  expect(renderToStaticMarkup(<AssistantTurnContent blocks={[]} status="streaming" activity="retrying" />)).toContain('模型请求失败，正在重试');
  expect(renderToStaticMarkup(<AssistantTurnContent blocks={[]} status="error" activity="compacting" error="压缩失败" />)).not.toContain('正在压缩');
});
