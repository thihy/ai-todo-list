import type { AgentEvent, AgentMessage } from '@earendil-works/pi-agent-core';
import type { AIRawEvent } from '../ai/runtime';

export const TOOL_CALL_TITLE_ENTRY = 'tool-call-title';

export type ToolTitleResolver = (toolName: string) => string | undefined;

function toolTitleFor(toolName: string, resolveToolTitle?: ToolTitleResolver): string | undefined {
  const title = resolveToolTitle?.(toolName)?.trim();
  return title && title !== toolName ? title : undefined;
}

/** Keep the existing renderer protocol while replacing its event producer. */
export function piEvent(event: AgentEvent, resolveToolTitle?: ToolTitleResolver): AIRawEvent[] {
  if (event.type === 'message_update') {
    const delta = event.assistantMessageEvent;
    if (delta.type === 'thinking_end') return [{ type: 'assistant/reasoning-end' }];
    if (delta.type === 'text_delta' || delta.type === 'thinking_delta') return [{ type: 'assistant/chunk', data: { chunk: { type: delta.type === 'text_delta' ? 'text-delta' : 'reasoning-delta', text: delta.delta } } }];
  }
  if (event.type === 'tool_execution_start') {
    const toolTitle = toolTitleFor(event.toolName, resolveToolTitle);
    return [{ type: 'tool/call', data: { callId: event.toolCallId, name: event.toolName, arguments: JSON.stringify(event.args), ...(toolTitle ? { toolTitle } : {}) } }];
  }
  if (event.type === 'tool_execution_end') return [{ type: 'tool/result', data: { message: { source: { callId: event.toolCallId }, content: [{ isError: event.isError, content: event.result.content }] }, meta: event.result.details } }];
  if (event.type === 'turn_end') return [{ type: 'step/end' }];
  return [];
}

/** Native session lifecycle, distinct from received model reasoning. */
export function piSessionActivity(event: { type: string }): AIRawEvent[] {
  if (event.type === 'compaction_start') return [{ type: 'assistant/activity', data: { activity: 'compacting' } }];
  if (event.type === 'auto_retry_start' || event.type === 'summarization_retry_scheduled') return [{ type: 'assistant/activity', data: { activity: 'retrying' } }];
  if (event.type === 'compaction_end' || event.type === 'auto_retry_end') return [{ type: 'assistant/activity', data: { activity: 'waiting' } }];
  return [];
}

export function piHistoryEvents(messages: AgentMessage[], resolveToolTitle?: ToolTitleResolver): AIRawEvent[] {
  const events: AIRawEvent[] = [];
  for (const message of messages) {
    if (message.role === 'user') events.push({ type: 'user/message', data: { content: typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content } });
    if (message.role === 'assistant') {
      for (const block of message.content) {
        if (block.type === 'text' || block.type === 'thinking') events.push({ type: 'assistant/chunk', data: { chunk: { type: block.type === 'text' ? 'text-delta' : 'reasoning-delta', text: block.type === 'text' ? block.text : block.thinking } } });
        if (block.type === 'toolCall') {
          const toolTitle = toolTitleFor(block.name, resolveToolTitle);
          events.push({ type: 'tool/call', data: { callId: block.id, name: block.name, arguments: JSON.stringify(block.arguments), ...(toolTitle ? { toolTitle } : {}) } });
        }
      }
      events.push({ type: 'step/end' });
      const error = message.stopReason === 'error' ? message.errorMessage || '模型请求失败，请重试。'
        : message.stopReason === 'length' ? '模型达到长度限制，回复未完成。请压缩对话历史或新建对话后重试。'
        : message.stopReason === 'stop' && message.content.length === 0 ? '模型未返回回复内容，本次请求已结束。请检查本机模型服务，或新建对话后重试。' : undefined;
      if (error) events.push({ type: 'assistant/failure', data: { message: error } });
    }
    if (message.role === 'toolResult') events.push({ type: 'tool/result', data: { message: { source: { callId: message.toolCallId }, content: [{ isError: message.isError, content: message.content }] }, meta: message.details } });
  }
  return events;
}
