// 会话记录 → 渲染层事件。
//
// 2.0 起会话文件里只有两种条目：原生消息，以及应用自己写进去的压缩通知。
// 1.x 时期还有「从遗留记录导入的消息」这种条目，它的兼容路径随 2.0 一起
// 删掉了 —— 这里不再有导入分支。

import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { COMPACTION_NOTICE_ENTRY } from '../../shared/ai-compaction';
import type { AIRawEvent } from '../ai/runtime';

export function sessionEvents(
  entries: Array<{ id: string; type: string; customType?: string; data?: unknown; message?: unknown }>,
  native: (messages: AgentMessage[]) => AIRawEvent[],
): AIRawEvent[] {
  return entries.flatMap(entry => {
    if (entry.type === 'custom' && entry.customType === COMPACTION_NOTICE_ENTRY) {
      return [{ type: 'assistant/compaction', data: entry.data }];
    }
    return entry.type === 'message' ? native([entry.message as AgentMessage]) : [];
  });
}
