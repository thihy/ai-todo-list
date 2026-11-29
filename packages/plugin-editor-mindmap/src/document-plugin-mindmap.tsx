import {
  DocumentVersions,
  type DocumentEditorPayload,
  type DocumentEditorProps,
} from '@ai-todo/app-ui';
import { MindMapEditor } from './MindMapEditor.js';
import { VersionMindMapPreview } from './VersionMindMapPreview.js';
import { MindMapToolPresentation } from './renderer/ToolPresentation.js';
import { IconMindMapNote } from '@ai-todo/app-ui';

function create(todoId: string) {
  // Backend activation happens on the plugin-installed event; retry the
  // short "editor is registering" window instead of surfacing a false failure.
  const request = () => window.todoList.document.create({
    todoId,
    title: '思维导图',
    kind: 'mindmap',
  });
  return (async () => {
    for (let attempt = 0; ; attempt++) {
      const result = await request();
      if (
        result.ok ||
        attempt >= 8 ||
        (result.code !== 'editor_unavailable' && result.code !== 'no_handler')
      ) return result;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  })();
}

function remove(todoId: string, document: DocumentEditorProps) {
  return window.todoList.document.remove(
    todoId,
    document.fileName ?? '',
  );
}

function rename(
  todoId: string,
  document: DocumentEditorProps,
  title: string,
) {
  return window.todoList.document.rename(
    todoId,
    document.fileName ?? '',
    title,
  );
}

const versionPanel = {
  previewLabel: '思维导图预览',
  allowSourceView: false,
  allowDescriptionSuggestion: false,
  allowRestore: true,
} as const;

export const documentPlugin = {
  Icon: IconMindMapNote,
  Editor: (props: DocumentEditorProps) => props.fileName
    ? (
      <MindMapEditor
        todoId={props.todoId}
        fileName={props.fileName}
        content={props.content ?? ''}
        version={props.version ?? null}
        error={props.error ?? null}
        versionPanel={versionPanel}
        DocumentVersions={DocumentVersions}
      />
    )
    : null,
  VersionPreview: VersionMindMapPreview,
  versionPanel,
  ToolPresentation: MindMapToolPresentation,
  create,
  remove,
  rename,
} satisfies DocumentEditorPayload;

export default documentPlugin;
