import React, { Suspense } from 'react';
import type { ListFilter, SortKey, ToastBus } from '@ai-todo/app-ui';
import {
  IconCheck,
  IconFullscreenExit,
  documentPluginAvailable,
  useTodo,
  type ToolPresentationComponent,
} from '@ai-todo/app-ui';
import type {
  RendererDocumentPluginStatus,
  RendererPaneContribution,
  RendererEditorEntryContribution,
  RendererToolPresentationContribution,
  TodoKind,
} from '@ai-todo/contracts';
import type { ExternalAiSubmitDetail, TaskDocumentsViewComponent } from '@ai-todo/tasks/renderer';
import { Composer, TodoListPane } from '@ai-todo/tasks/renderer';
import type {
  DocumentEditorPayload,
  DocumentEditorRegistry,
  DocumentEditorContribution,
} from '@ai-todo/documents/renderer';
import type { AssistantCapabilityPanel } from '@ai-todo/ai/renderer';
import { ASSISTANT_CAPABILITY_LOADERS } from '../generated/assistant-capability-loaders';
import { CURRENT_RENDERER_CONTRIBUTIONS } from './current-renderer-contributions';

const TodoEditorPane = React.lazy(() =>
  import('@ai-todo/tasks/renderer').then(module => ({ default: module.TodoEditorPane })),
);

const StatsPane = React.lazy(() =>
  import('@ai-todo/tasks/renderer').then(module => ({ default: module.StatsPane })),
);

const DocumentsView = React.lazy(() =>
  import('@ai-todo/documents/renderer').then(module => ({ default: module.DocumentsView })),
);

const AIPanelWithCapabilities = React.lazy(() =>
  import('@ai-todo/ai/renderer').then(module => ({ default: module.AIPanel })),
);

const ASSISTANT_CAPABILITIES: readonly AssistantCapabilityPanel[] =
  CURRENT_RENDERER_CONTRIBUTIONS.assistantCapabilities.flatMap(contribution => {
    const loader = ASSISTANT_CAPABILITY_LOADERS[contribution.lazyLoadKey];
    if (!loader) return [];
    return [{
      ...contribution,
      Component: React.lazy(loader),
    }];
  });

export const EditorRegistryContext = React.createContext<DocumentEditorRegistry>({});

export function composeEditorRegistry(
  entries: readonly RendererEditorEntryContribution[],
  payloads: Readonly<Record<string, DocumentEditorPayload>>,
  errors: Readonly<Record<string, string>>,
  status: RendererDocumentPluginStatus | null,
): DocumentEditorRegistry {
  const registry: Record<string, DocumentEditorContribution> = {};
  for (const entry of entries) {
    const payloadId = entry.payloadId ?? entry.id;
    const payload = payloads[payloadId];
    const available = documentPluginAvailable(status, payloadId);
    const loadError = errors[payloadId];
    const contribution: DocumentEditorContribution = {
      id: entry.id,
      payloadId,
      pluginLabel: entry.pluginLabel,
      label: entry.label,
      documentKinds: entry.documentKinds,
      fileExtensions: entry.fileExtensions,
      defaultTitle: entry.defaultTitle,
      createsDocuments: entry.createsDocuments === true,
      ...(entry.importFormats
        ? { importFormats: entry.importFormats }
        : {}),
      ...(entry.importOptions
        ? { importOptions: entry.importOptions }
        : {}),
      ...(entry.referenceKind ? { referenceKind: entry.referenceKind } : {}),
      available,
      loading: available && !payload && !loadError,
      ...(entry.icon ? { icon: entry.icon } : {}),
      ...(payload?.Icon ? { Icon: payload.Icon } : {}),
      ...(loadError ? { loadError } : {}),
      ...(available && payload ? {
        Editor: payload.Editor,
        managesContent: payload.managesContent,
        beforeExit: payload.beforeExit?.bind(payload),
        ...(payload.retainOnTabSwitch ? { retainOnTabSwitch: true } : {}),
      } : {}),
      ...(entry.previewLazyLoadKey && payload?.VersionPreview
        ? { VersionPreview: payload.VersionPreview }
        : {}),
      ...(payload?.versionPanel ? { versionPanel: payload.versionPanel } : {}),
      ...(payload?.fileId ? { fileId: payload.fileId.bind(payload) } : {}),
      ...(payload?.editorProps
        ? { editorProps: payload.editorProps.bind(payload) }
        : {}),
      ...(payload?.focus ? { focus: payload.focus.bind(payload) } : {}),
      ...(payload?.className ? { className: payload.className } : {}),
      ...(payload?.create ? { create: payload.create.bind(payload) } : {}),
      ...(payload?.remove ? { remove: payload.remove.bind(payload) } : {}),
      ...(payload?.rename ? { rename: payload.rename.bind(payload) } : {}),
    };
    for (const kind of entry.documentKinds) registry[kind] = contribution;
  }
  return registry;
}

export function composeToolPresentations(
  entries: readonly RendererToolPresentationContribution[],
  payloads: Readonly<Record<string, DocumentEditorPayload>>,
  status: RendererDocumentPluginStatus | null,
): Readonly<Record<string, ToolPresentationComponent>> {
  const registry: Record<string, ToolPresentationComponent> = {};
  for (const entry of entries) {
    const payloadId = entry.payloadId ?? entry.id;
    if (!documentPluginAvailable(status, payloadId)) continue;
    const component = payloads[payloadId]?.ToolPresentation;
    if (!component) continue;
    for (const toolName of entry.toolNames) registry[toolName] = component;
  }
  return registry;
}

const DocumentsViewForTasks: TaskDocumentsViewComponent = (props) => (
  <DocumentsView {...props} documentEditors={React.useContext(EditorRegistryContext)} />
);

export interface TaskListPaneRuntime {
  readonly filter: ListFilter;
  readonly sort: SortKey;
  readonly onSortChange: (sort: SortKey) => void;
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
  readonly onAiCreated: (id: string) => void;
  readonly onCompose: (kind?: TodoKind) => void;
  readonly onArrangeToday: () => void;
  readonly onCollapse: () => void;
  readonly toastBus: ToastBus;
}

export interface TaskDetailPaneRuntime {
  readonly todoId: string | null;
  readonly composing: TodoKind | null;
  readonly fullscreen: boolean;
  readonly onCloseCompose: () => void;
  readonly onAiSubmit: (detail: ExternalAiSubmitDetail) => void;
  readonly navigate: (to: string) => void;
  readonly onFullscreen: (todoId: string) => void;
  readonly onExitFullscreen: () => void;
  readonly selectedDocId: string | null;
  readonly onSelectDoc: (tabId: string) => void;
  readonly defaultPlannedToday: boolean;
}

export interface AiPaneRuntime {
  readonly open: boolean;
  readonly selectedTodoId: string | null;
  readonly width: number;
  readonly onToggle: () => void;
  readonly externalSubmit: ExternalAiSubmitDetail | null;
  readonly onExternalSubmitConsumed: () => void;
}

export interface AppPaneRuntime {
  readonly taskList?: TaskListPaneRuntime;
  readonly taskDetail?: TaskDetailPaneRuntime;
  readonly ai?: AiPaneRuntime;
}

interface PaneAdapterProps {
  readonly contribution: RendererPaneContribution;
  readonly runtime: AppPaneRuntime;
}

type PaneAdapter = React.FC<PaneAdapterProps>;

const TaskListPaneAdapter: PaneAdapter = ({ contribution, runtime }) => {
  const taskList = runtime.taskList;
  if (!taskList) return <UnavailablePane contribution={contribution} />;
  return (
    <TodoListPane
      filter={taskList.filter}
      sort={taskList.sort}
      onSortChange={taskList.onSortChange}
      selectedId={taskList.selectedId}
      onSelect={taskList.onSelect}
      onAiCreated={taskList.onAiCreated}
      onCompose={taskList.onCompose}
      onArrangeToday={taskList.onArrangeToday}
      onCollapse={taskList.onCollapse}
      toastBus={taskList.toastBus}
    />
  );
};

const TaskDetailPaneAdapter: PaneAdapter = ({ contribution, runtime }) => {
  const taskDetail = runtime.taskDetail;
  if (!taskDetail) return <UnavailablePane contribution={contribution} />;
  if (taskDetail.fullscreen && taskDetail.todoId) {
    return <FullscreenDocument {...taskDetail} todoId={taskDetail.todoId} />;
  }
  if (taskDetail.composing) {
    return (
      <div className="task-detail task-detail--compose">
        <Composer
          key={taskDetail.composing}
          kind={taskDetail.composing}
          onClose={taskDetail.onCloseCompose}
          navigate={taskDetail.navigate}
          onAiSubmit={taskDetail.onAiSubmit}
          defaultPlannedToday={taskDetail.defaultPlannedToday}
        />
      </div>
    );
  }
  if (!taskDetail.todoId) {
    return (
      <div className="task-detail task-detail--empty">
        <IconCheck size={28} className="task-detail__empty-glyph" />
        <div className="task-detail__empty-title">未选择任务</div>
        <div className="task-detail__empty-hint">
          从左侧列表选择一个任务查看详情，或点击上方「新建任务」。
        </div>
      </div>
    );
  }
  const todoId = taskDetail.todoId;
  return (
    <div className="task-detail">
      <Suspense fallback={<PaneLoading label="加载任务详情…" />}>
        <TodoEditorPane
          key={todoId}
          todoId={todoId}
          documentsView={DocumentsViewForTasks}
          onFullscreen={() => taskDetail.onFullscreen(todoId)}
          selectedDocId={taskDetail.selectedDocId}
          onSelectDoc={taskDetail.onSelectDoc}
        />
      </Suspense>
    </div>
  );
};

const StatsPaneAdapter: PaneAdapter = () => (
  <Suspense fallback={<PaneLoading label="加载中…" />}>
    <StatsPane />
  </Suspense>
);

const AiPaneAdapter: PaneAdapter = ({ contribution, runtime }) => {
  const ai = runtime.ai;
  if (!ai) return <UnavailablePane contribution={contribution} />;
  return (
    <Suspense fallback={<PaneLoading label="加载 AI 助手…" />}>
      <AIPanelWithCapabilities
        open={ai.open}
        selectedTodoId={ai.selectedTodoId}
        width={ai.width}
        onToggle={ai.onToggle}
        externalSubmit={ai.externalSubmit}
        onExternalSubmitConsumed={ai.onExternalSubmitConsumed}
        assistantCapabilities={ASSISTANT_CAPABILITIES}
      />
    </Suspense>
  );
};

const PANE_ADAPTERS: Readonly<Record<string, PaneAdapter>> = {
  'current/task-list': TaskListPaneAdapter,
  'current/task-detail': TaskDetailPaneAdapter,
  'current/stats': StatsPaneAdapter,
  'current/ai-panel': AiPaneAdapter,
};

export const PaneAdapterHost: PaneAdapter = ({ contribution, runtime }) => {
  const Adapter = PANE_ADAPTERS[contribution.lazyLoadKey];
  return Adapter
    ? <Adapter contribution={contribution} runtime={runtime} />
    : <UnavailablePane contribution={contribution} />;
};

const FullscreenDocument: React.FC<TaskDetailPaneRuntime & { readonly todoId: string }> = ({
  todoId,
  onExitFullscreen,
  selectedDocId,
  onSelectDoc,
}) => {
  const { todo } = useTodo(todoId);
  const taskTitle = todo?.title ?? null;
  const editors = React.useContext(EditorRegistryContext);
  return (
    <div className="task-detail task-detail--fullscreen">
      <div className="fullscreen-doc">
        <div className="fullscreen-doc__header">
          <div className="fullscreen-doc__title">{taskTitle ?? '任务'}</div>
          <button
            type="button"
            className="fullscreen-doc__exit"
            onClick={onExitFullscreen}
            title="退出全屏 (Esc)"
            aria-label="退出全屏"
          >
            <IconFullscreenExit size={16} /> 退出全屏
          </button>
        </div>
        <div className="fullscreen-doc__body">
          <Suspense fallback={<PaneLoading label="加载中…" />}>
            <DocumentsView
              todoId={todoId}
              taskTitle={taskTitle}
              isGroup={todo?.kind === 'group'}
              documentEditors={editors}
              onFullscreen={onExitFullscreen}
              fullscreen
              selectedDocId={selectedDocId ?? todo?.selectedDocTab ?? null}
              onSelectDoc={onSelectDoc}
            />
          </Suspense>
        </div>
      </div>
    </div>
  );
};

const PaneLoading: React.FC<{ readonly label: string }> = ({ label }) => (
  <div className="ai-panel__loading" role="status" aria-live="polite">{label}</div>
);

const UnavailablePane: React.FC<{ readonly contribution: RendererPaneContribution }> = ({
  contribution,
}) => (
  <div className="task-detail task-detail--empty" role="status">
    <div className="task-detail__empty-title">{contribution.title}不可用</div>
    <div className="task-detail__empty-hint">
      对应的界面插件未启用或加载失败，其他功能仍可继续使用。
    </div>
  </div>
);
