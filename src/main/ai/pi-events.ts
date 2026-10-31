import type { AgentEvent, AgentMessage } from '@earendil-works/pi-agent-core';
import type { AIRawEvent } from '../ai/runtime';

/** Keep the existing renderer protocol while replacing its event producer. */
export function piEvent(event: AgentEvent): AIRawEvent[] {
  if (event.type === 'message_update') {
    const delta = event.assistantMessageEvent;
    if (delta.type === 'text_delta' || delta.type === 'thinking_delta') return [{ type: 'assistant/chunk', data: { chunk: { type: delta.type === 'text_delta' ? 'text-delta' : 'reasoning-delta', text: delta.delta } } }];
  }
  if (event.type === 'tool_execution_start') return [{ type: 'tool/call', data: { callId: event.toolCallId, name: event.toolName, arguments: JSON.stringify(event.args) } }];
  if (event.type === 'tool_execution_end') return [{ type: 'tool/result', data: { message: { source: { callId: event.toolCallId }, content: [{ isError: event.isError, content: event.result.content }] }, meta: event.result.details } }];
  if (event.type === 'turn_end') return [{ type: 'step/end' }];
  return [];
}

export function piHistoryEvents(messages: AgentMessage[]): AIRawEvent[] {
  const events: AIRawEvent[] = [];
  for (const message of messages) {
    if (message.role === 'user') events.push({ type: 'user/message', data: { content: typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content } });
    if (message.role === 'assistant') {
      for (const block of message.content) {
        if (block.type === 'text' || block.type === 'thinking') events.push({ type: 'assistant/chunk', data: { chunk: { type: block.type === 'text' ? 'text-delta' : 'reasoning-delta', text: block.type === 'text' ? block.text : block.thinking } } });
        if (block.type === 'toolCall') events.push({ type: 'tool/call', data: { callId: block.id, name: block.name, arguments: JSON.stringify(block.arguments) } });
      }
      events.push({ type: 'step/end' });
    }
    if (message.role === 'toolResult') events.push({ type: 'tool/result', data: { message: { source: { callId: message.toolCallId }, content: [{ isError: message.isError, content: message.content }] }, meta: message.details } });
  }
  return events;
}
