import {
  DocumentVersions,
  type DocumentEditorPayload,
  type DocumentEditorProps,
} from '@ai-todo/app-ui';
import { drawingFileId } from '@ai-todo/contracts';
import { ExcalidrawEditor } from './ExcalidrawEditor.js';
import { VersionDrawingPreview } from './VersionDrawingPreview.js';
import { DrawingToolPresentation } from './renderer/ToolPresentation.js';
import { IconDrawing } from '@ai-todo/app-ui';

// Backend activation happens on the plugin-installed event. A create can
// arrive one tick earlier, so retry the transient "handler not ready" window.
async function createInitialDrawing(todoId: string) {
  for (let attempt = 0; ; attempt++) {
    const result = await window.todoList.drawing.save(todoId, {
      elements: [],
      appState: {},
    });
    if (result.ok || result.code !== 'no_handler' || attempt >= 8) return result;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}

async function create(todoId: string) {
  const result = await createInitialDrawing(todoId);
  if (!result.ok) return result;
  const fileName = result.data.fileName;
  if (!fileName) {
    return {
      ok: false as const,
      code: 'invalid_drawing',
      message: '新建绘图未返回文件名',
    };
  }
  return {
    ok: true as const,
    data: {
      kind: 'drawing',
      fileName,
      label: result.data.title ?? fileName.replace(/\.excalidraw$/i, ''),
      sizeBytes: 0,
      mtimeMs: result.data.updatedAt,
    },
  };
}

async function remove(_todoId: string, document: DocumentEditorProps) {
  if (!document.referenceId) {
    return {
      ok: false as const,
      code: 'invalid_drawing',
      message: '缺少绘图引用',
    };
  }
  return window.todoList.drawing.delete(document.referenceId);
}

async function rename(
  _todoId: string,
  document: DocumentEditorProps,
  title: string,
) {
  if (!document.referenceId) {
    return {
      ok: false as const,
      code: 'invalid_drawing',
      message: '缺少绘图引用',
    };
  }
  const result = await window.todoList.drawing.rename(
    document.referenceId,
    title,
  );
  if (!result.ok) return result;
  if (!result.data.fileName) {
    return {
      ok: false as const,
      code: 'invalid_drawing',
      message: '重命名绘图未返回文件名',
    };
  }
  return {
    ok: true as const,
    data: {
      kind: 'drawing',
      fileName: result.data.fileName,
      label: result.data.title
        ?? result.data.fileName.replace(/\.excalidraw$/i, ''),
      sizeBytes: 0,
      mtimeMs: result.data.updatedAt,
    },
  };
}

const versionPanel = {
  previewLabel: '绘图预览',
  syncLabel: '同步视图',
  allowSourceView: false,
  allowDescriptionSuggestion: true,
  allowRestore: true,
} as const;

export const documentPlugin = {
  Icon: IconDrawing,
  Editor: (props: DocumentEditorProps) => props.referenceId
    ? (
      <ExcalidrawEditor
        todoId={props.todoId}
        drawingId={props.referenceId}
        className={props.className}
        DocumentVersions={DocumentVersions}
        versionPanel={versionPanel}
      />
    )
    : null,
  VersionPreview: VersionDrawingPreview,
  versionPanel,
  ToolPresentation: DrawingToolPresentation,
  fileId: drawingFileId,
  editorProps: (todoId, fileName) => ({
    referenceId: drawingFileId(todoId, fileName),
  }),
  focus: ({ todoId, label, taskTitle, referenceId }) => referenceId
    ? {
        kind: 'drawing',
        todoId,
        drawingId: referenceId,
        drawingTitle: label,
        taskTitle,
      }
    : null,
  className: 'docs-workspace__excalidraw',
  create,
  remove,
  rename,
} satisfies DocumentEditorPayload;

export default documentPlugin;
