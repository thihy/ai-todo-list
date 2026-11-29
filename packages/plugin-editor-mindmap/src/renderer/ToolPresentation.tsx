import React from 'react';
import type { AIToolPresentationProps } from '@ai-todo/contracts';

function status(props: AIToolPresentationProps): string {
  if (props.state === 'running') return '正在读取当前导图';
  if (!props.ok) return '导图操作未完成';
  if (props.toolName === 'mindmap_reviewProposal') return '已在画布中等待确认';
  return '已读取当前导图上下文';
}

export const MindMapToolPresentation:
React.FC<AIToolPresentationProps> = props => (
  <div
    className="mindmap-tool-presentation"
    data-tool={props.toolName}
    style={{
      border: '1px solid var(--border-default)',
      borderRadius: 8,
      padding: 10,
      background: 'var(--bg-surface)',
    }}
  >
    <strong>思维导图</strong>
    <span style={{ color: 'var(--fg-secondary)', marginInlineStart: 8 }}>
      {status(props)}
    </span>
  </div>
);
