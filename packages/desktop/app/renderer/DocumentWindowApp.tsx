import React, { Suspense, useEffect, useState } from 'react';
import { ErrorBoundary, PaneDivider } from '@ai-todo/app-ui';
import { AIPanel } from '@ai-todo/ai/renderer';
import type { DocumentWindowContextRes } from '@ai-todo/contracts/ipc-schema';
import { DocumentsView } from '@ai-todo/documents/renderer';
import { useDocumentPluginRuntime } from './contributions/document-plugin-runtime';

export const DocumentWindowApp: React.FC = () => {
  const [context, setContext] = useState<DocumentWindowContextRes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aiWidth, setAiWidth] = useState(420);
  const pluginRuntime = useDocumentPluginRuntime();

  useEffect(() => {
    let alive = true;
    void window.todoList.documentWindow.context()
      .then(result => {
        if (!alive) return;
        if (!result.ok) {
          setError(result.message ?? '无法读取独立文档窗口上下文');
          return;
        }
        setContext(result.data);
        document.title = `${result.data.taskTitle} · ${result.data.documentTitle}`;
      })
      .catch(cause => {
        if (alive) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => { alive = false; };
  }, []);

  if (error) {
    return (
      <div className="document-window__state" role="alert">
        <strong>无法打开文档窗口</strong>
        <span>{error}</span>
      </div>
    );
  }
  if (!context) {
    return <div className="document-window__state" role="status">正在打开文档…</div>;
  }

  return (
    <ErrorBoundary>
      <div className="document-window">
        <main className="document-window__editor">
          <Suspense fallback={<div className="document-window__state" role="status">正在加载编辑器…</div>}>
            <DocumentsView
              todoId={context.todoId}
              taskTitle={context.taskTitle}
              isGroup={context.isGroup}
              selectedDocId={context.tabId}
              onSelectDoc={null}
              documentEditors={pluginRuntime.editors}
              singleDocument
            />
          </Suspense>
        </main>
        <PaneDivider onDrag={dx => setAiWidth(width => Math.max(320, width - dx))} />
        <AIPanel
          open
          selectedTodoId={context.todoId}
          width={aiWidth}
          onToggle={() => undefined}
          boundConversation={context.conversation}
        />
      </div>
    </ErrorBoundary>
  );
};
