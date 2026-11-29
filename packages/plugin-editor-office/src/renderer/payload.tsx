import React, { useEffect, useState } from 'react';
import type { DocumentEditorPayload, DocumentEditorProps } from '@ai-todo/app-ui';
import './office-editor.css';

function OfficeDocumentView({ todoId, fileName }: DocumentEditorProps) {
  const [guest, setGuest] = useState<{ src: string; partition: string }>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!fileName) return;
    let active = true;
    void window.todoList.document.openOffice(todoId, fileName).then(result => {
      if (!active) return;
      if (result.ok) setGuest(result.data);
      else setError(result.message ?? '无法打开 Office 文档');
    }).catch(cause => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, [todoId, fileName]);

  if (error) return <div className="office-document-editor__status" role="alert">{error}</div>;
  if (!guest) return <div className="office-document-editor__status" role="status">正在加载 Office 编辑器…</div>;
  return React.createElement('webview', {
    ...guest,
    className: 'office-document-editor',
    'aria-label': 'Office 编辑器',
  });
}

export const documentPlugin = {
  Editor: OfficeDocumentView,
  managesContent: true,
  fullscreenMode: 'workspace',
  beforeExit: () => window.todoList.document.closeOffice(),
} satisfies DocumentEditorPayload;
