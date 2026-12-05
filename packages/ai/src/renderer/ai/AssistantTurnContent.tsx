import React from 'react';
import { IconWarningOutline16 } from '../components/ai-ui';
import type { AssistantTurnBlock } from './stream-turn';
import { DomainReasoningRow } from './DomainReasoningRow';
import { DomainToolRow } from './DomainToolRow';
import { AssistantMarkdown } from './ui-chat/chat/AssistantMarkdown';
import { conversationT } from './conversation-locale';
import { CompactionNotice } from './CompactionNotice';

export const AssistantTurnContent: React.FC<{
  blocks: AssistantTurnBlock[];
  /** `cancelled` is set synchronously by the Stop handler in AIPane —
   *  it behaves like `error` for streaming-flag purposes (no running
   *  indicators, no pending reasoning dots) but is shown with a
   *  distinct user-facing message in the footer. */
  status: 'streaming' | 'done' | 'error' | 'cancelled';
  error?: string;
  reasoningActive?: boolean;
  renderSteering: (text: string, pending?: boolean) => React.ReactNode;
  activity?: 'waiting' | 'compacting' | 'retrying';
}> = ({ blocks, status, error, reasoningActive = false, activity, renderSteering }) => {
  const streaming = status === 'streaming';
  const lastResponseBlockIndex = blocks.reduce((last, block, index) => block.kind === 'steering' && block.pending ? last : index, -1);

  return (
    <>
      {blocks.map((block, index) => {
        if (block.kind === 'compaction') return <CompactionNotice key={`${block.notice.id}-${block.notice.phase}`} notice={block.notice} />;
        if (block.kind === 'steering') return block.pending && !streaming ? null : <React.Fragment key={`s-${index}`}>{renderSteering(block.text, block.pending)}</React.Fragment>;
        if (block.kind === 'reasoning') {
          // Reasoning rows have their own running indicator; we just pass
          // through here.
          return (
            <DomainReasoningRow
              key={`r-${index}`}
              text={block.text}
              running={streaming && reasoningActive && index === lastResponseBlockIndex}
            />
          );
        }
        if (block.kind === 'tool-call') {
          // The block's `state` is the AUTHORITATIVE source for "is this
          // tool still running?" — set explicitly by projectStreamTurn
          // when tool/call arrives (running) and tool/result arrives
          // (done/error/stopped/missing-*). NEVER infer from
          // "is this the last block in a streaming turn" — that's wrong
          // for multi-tool turns and for missing-result cases.
          const toolRunning = block.state === 'running';
          return (
            <DomainToolRow
              key={block.callId}
              callId={block.callId}
              toolName={block.name}
              toolTitle={block.toolTitle}
              args={block.args}
              argsKnown={block.argsKnown}
              result={block.result}
              resultKnown={block.resultKnown}
              presentationMeta={block.presentationMeta}
              ok={block.ok}
              state={block.state}
              running={toolRunning}
            />
          );
        }
        // 文本块空 / 纯空白时不渲染 .bubble——否则会留下一块带 padding /
        // border 的空方块（"空白小块"）。流式中也跳：流式阶段的等待提示
        // 提示由下方的 blocks.length === 0 分支承担，不重复占位。
        if (block.text.trim() === '') return null;
        return (
          <div key={`t-${index}`} className="bubble bubble--assistant">
            <AssistantMarkdown
              blocks={[{ kind: 'text', text: block.text }]}
              streaming={streaming}
              renderMessageImages={() => null}
              t={conversationT}
            />
          </div>
        );
      })}
      {streaming && (lastResponseBlockIndex === -1 || activity === 'retrying') && (
        <div className="aipane__thinking" role="status">
          <span className="aipane__dot" aria-hidden="true" />{activity === 'compacting' ? '正在压缩对话历史…' : activity === 'retrying' ? '模型请求失败，正在重试…' : '等待 AI 回复…'}
        </div>
      )}
      {status === 'error' && (
        <div className="bubble bubble--error" role="alert">
          <IconWarningOutline16 size={14} /> {error?.includes('PATH_OUTSIDE_WORKSPACE') ? <div>
            <strong>写入目标位于工作区外</strong>
            <p>读取不受工作区限制；写入仍只允许工作区或「设置 → 安全」中配置的沙箱可读写目录。</p>
            <details><summary>技术详情</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{error}</pre></details>
          </div> : error}
        </div>
      )}
    </>
  );
};
