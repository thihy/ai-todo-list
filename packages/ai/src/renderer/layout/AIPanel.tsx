// Resident AI panel — right side of the app, collapsible to a narrow rail.
// Open state is owned by App; this component renders the expanded chat
// (AIPane) or a vertical rail with an expand affordance. When open, the
// aside's width is the persisted pane width (so the user can resize the
// panel and it survives restart); when collapsed, it shrinks to the rail.
//
// 面板永远渲染（不会消失）：要么展开（AIPane），要么折叠成 40px rail。
// 这与"响应式自动折叠 = 让 AI 助手进入折叠态"的设计一致 —— AI 助手
// 本来就支持折叠成 rail，响应式只是替用户按了一次折叠按钮，并不是
// 把面板藏起来。

import React, { Suspense, useRef } from 'react';
import { IconChevronLeft, IconSparkle } from '@ai-todo/app-ui';
import type { AIConversation, ExternalAiSubmitDetail } from '@ai-todo/contracts';
import type { AssistantCapabilityPanel } from '../components/AssistantCapabilities';

const AIPane = React.lazy(() =>
  import('../panes/AIPane').then(m => ({ default: m.AIPane })),
);

export const AIPanel: React.FC<{
  open: boolean;
  selectedTodoId?: string | null;
  width: number;
  onToggle: () => void;
  externalSubmit?: ExternalAiSubmitDetail | null;
  onExternalSubmitConsumed?: () => void;
  assistantCapabilities?: readonly AssistantCapabilityPanel[];
  boundConversation?: AIConversation | null;
}> = ({
  open,
  selectedTodoId,
  width,
  onToggle,
  externalSubmit,
  onExternalSubmitConsumed,
  assistantCapabilities,
  boundConversation,
}) => {
  const hasOpened = useRef(false);
  if (open) hasOpened.current = true;
  return (
    <aside
      className={`ai-panel${open ? ' is-open' : ''}`}
      aria-label="AI 助手"
      // Open: persisted pane width. Collapsed: shrink to the rail width so
      // the rail hugs the right edge — previously the aside kept the 384px
      // open default and the 40px rail floated at its left with a gap.
      style={open ? { width } : { width: 'var(--ai-rail-w)' }}
    >
      {hasOpened.current && (
        <div style={{ display: open ? 'contents' : 'none' }}>
          {/* Keep the loaded pane alive on collapse; its header owns the toggle. */}
          <Suspense fallback={<div className="ai-panel__loading" role="status" aria-live="polite">加载中…</div>}>
            <AIPane
              selectedTodoId={selectedTodoId}
              onCollapse={onToggle}
              externalSubmit={externalSubmit}
              onExternalSubmitConsumed={onExternalSubmitConsumed}
              assistantCapabilities={assistantCapabilities}
              boundConversation={boundConversation}
            />
          </Suspense>
        </div>
      )}
      {!open && (
        <button
          type="button"
          className="ai-rail"
          onClick={onToggle}
          aria-label="展开 AI 助手"
          aria-expanded={false}
        >
          <span className="ai-rail__icon"><IconSparkle size={16} /></span>
          <span className="ai-rail__label">AI 助手</span>
          <IconChevronLeft size={14} />
        </button>
      )}
    </aside>
  );
};
