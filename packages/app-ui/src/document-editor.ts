import type { ComponentType } from 'react';
import type {
  AppFocus,
  DocumentImportFormat,
  DocumentImportOption,
  RendererIpcResult,
  TaskFileEntry,
} from '@ai-todo/contracts';
import type { ToolPresentationComponent } from './tool-presentation.js';

export type DocumentEditorId = string;

export interface DocumentVersionViewport {
  sourceId: string;
  scrollX: number;
  scrollY: number;
  zoom: number;
}

export interface DocumentVersionPreviewProps {
  content: string;
  available: boolean;
  label: string;
  sourceId: string;
  viewport: DocumentVersionViewport | null;
  onViewport?: (value: DocumentVersionViewport) => void;
}

export type DocumentVersionPreviewComponent = ComponentType<DocumentVersionPreviewProps>;

/**
 * Host-rendered version-panel behavior declared by an editor payload. The
 * documents package owns the generic panel. A format package decides which
 * parts apply to its editor, e.g. a visual canvas may disable source view and
 * description suggestions while enabling viewport synchronization.
 */
export interface DocumentVersionPanelContribution {
  readonly previewLabel?: string;
  readonly syncLabel?: string;
  readonly allowSourceView?: boolean;
  readonly allowDescriptionSuggestion?: boolean;
  readonly allowRestore?: boolean;
}

export interface DocumentEditorProps {
  todoId: string;
  fileName?: string;
  referenceId?: string;
  content?: string;
  version?: number | null;
  error?: string | null;
  className?: string;
}

export interface DocumentEditorFocusContext {
  todoId: string;
  fileName: string;
  label: string;
  taskTitle: string | null;
  referenceId?: string;
}

export interface DocumentEditorContribution {
  id: DocumentEditorId;
  /** Installed payload identity, independent from the document kind. */
  payloadId: string;
  pluginLabel?: string;
  label: string;
  documentKinds: readonly string[];
  fileExtensions: readonly string[];
  importFormats?: readonly DocumentImportFormat[];
  importOptions?: readonly DocumentImportOption[];
  defaultTitle: string;
  createsDocuments: boolean;
  icon?: string;
  Icon?: ComponentType<{ size?: number }>;
  referenceKind?: 'file' | 'drawing';
  available: boolean;
  loading: boolean;
  loadError?: string;
  Editor?: ComponentType<DocumentEditorProps>;
  VersionPreview?: DocumentVersionPreviewComponent;
  versionPanel?: DocumentVersionPanelContribution;
  fileId?(todoId: string, fileName: string): string | null;
  editorProps?(
    todoId: string,
    fileName: string,
  ): Pick<DocumentEditorProps, 'referenceId'>;
  focus?(context: DocumentEditorFocusContext): AppFocus | null;
  className?: string;
  managesContent?: boolean;
  beforeExit?(): Promise<RendererIpcResult<boolean>>;
  /** Safe to keep mounted while switching document tabs. */
  retainOnTabSwitch?: boolean;
  create?(todoId: string): Promise<RendererIpcResult<TaskFileEntry>>;
  remove?(todoId: string, document: DocumentEditorProps): Promise<RendererIpcResult<void>>;
  rename?(
    todoId: string,
    document: DocumentEditorProps,
    title: string,
  ): Promise<RendererIpcResult<{ fileName: string; label: string }>>;
}

/**
 * Contract for an installed renderer payload. A document editor package owns
 * its editor, version preview, CRUD adapters, and AI tool presentation in the
 * same dynamically loaded module.
 */
export interface DocumentEditorPayload {
  readonly Icon?: ComponentType<{ size?: number }>;
  readonly Editor: ComponentType<DocumentEditorProps>;
  readonly VersionPreview?: DocumentVersionPreviewComponent;
  readonly versionPanel?: DocumentVersionPanelContribution;
  readonly ToolPresentation?: ToolPresentationComponent;
  fileId?(todoId: string, fileName: string): string | null;
  editorProps?(
    todoId: string,
    fileName: string,
  ): Pick<DocumentEditorProps, 'referenceId'>;
  focus?(context: DocumentEditorFocusContext): AppFocus | null;
  className?: string;
  managesContent?: boolean;
  beforeExit?(): Promise<RendererIpcResult<boolean>>;
  /** Safe to keep mounted while switching document tabs. */
  retainOnTabSwitch?: boolean;
  create?(todoId: string): Promise<RendererIpcResult<TaskFileEntry>>;
  remove?(
    todoId: string,
    document: DocumentEditorProps,
  ): Promise<RendererIpcResult<void>>;
  rename?(
    todoId: string,
    document: DocumentEditorProps,
    title: string,
  ): Promise<RendererIpcResult<{ fileName: string; label: string }>>;
}

export type DocumentEditorRegistry = Readonly<
  Record<DocumentEditorId, DocumentEditorContribution>
>;
