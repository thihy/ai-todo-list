// 会话记录 → 渲染层事件。
//
// 2.0 起会话文件里只有两种条目：原生消息，以及应用自己写进去的压缩通知。
// 1.x 时期还有「从遗留记录导入的消息」这种条目，它的兼容路径随 2.0 一起
// 删掉了 —— 这里不再有导入分支。

import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { COMPACTION_NOTICE_ENTRY } from '../../shared/ai-compaction';
import type { AIRawEvent } from '../ai/runtime';
import { TOOL_CALL_TITLE_ENTRY, type ToolTitleResolver } from './pi-events';

export function sessionEvents(
  entries: Array<{ id: string; type: string; customType?: string; data?: unknown; message?: unknown }>,
  native: (messages: AgentMessage[], resolveToolTitle?: ToolTitleResolver) => AIRawEvent[],
  resolveToolTitle?: ToolTitleResolver,
): AIRawEvent[] {
  const persistedTitles = new Map<string, string>();
  for (const entry of entries) {
    if (entry.type !== 'custom' || entry.customType !== TOOL_CALL_TITLE_ENTRY) continue;
    const data = entry.data as { callId?: unknown; title?: unknown } | undefined;
    const callId = data?.callId != null ? String(data.callId) : '';
    const title = typeof data?.title === 'string' ? data.title.trim() : '';
    if (callId && title) persistedTitles.set(callId, title);
  }

  return entries.flatMap(entry => {
    if (entry.type === 'custom' && entry.customType === COMPACTION_NOTICE_ENTRY) {
      return [{ type: 'assistant/compaction', data: entry.data }];
    }
    if (entry.type !== 'message') return [];
    return native([entry.message as AgentMessage], resolveToolTitle).map(event => {
      if (event.type !== 'tool/call') return event;
      const data = event.data as { callId?: unknown; toolTitle?: unknown } | undefined;
      const callId = data?.callId != null ? String(data.callId) : '';
      const persistedTitle = callId ? persistedTitles.get(callId) : undefined;
      if (!persistedTitle || typeof data?.toolTitle === 'string') return event;
      return { ...event, data: { ...data, toolTitle: persistedTitle } };
    });
  });
}
