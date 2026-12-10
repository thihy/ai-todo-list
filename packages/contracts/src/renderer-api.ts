import type { AppStartupSnapshot } from './core-services.js';
import type { AICompactionNotice } from './ai-compaction.js';
import type { AIContextSnapshot } from './ai-context.js';
import type { ULID } from './tasks.js';

export type DataScope =
  | 'todos'
  | 'content'
  | 'drawings'
  | 'conversations'
  | 'tags'
  | 'automations';

export interface AppFocus {
  kind: 'document' | 'drawing' | 'task';
  todoId: string;
  documentFileName?: string;
  documentKind?: string;
  documentTitle?: string | null;
  drawingId?: string;
  drawingTitle?: string | null;
  taskTitle?: string | null;
}

export type AIModel = string;

export interface AIStreamEventBase {
  invocationId: string;
  ts?: number;
}

export interface AIStartEvent extends AIStreamEventBase {
  type: 'start';
}

export interface AIReasoningEvent extends AIStreamEventBase {
  type: 'reasoning';
  text: string;
}

export interface AITokenEvent extends AIStreamEventBase {
  type: 'token';
  token: string;
}

export interface AISessionEvent extends AIStreamEventBase {
  type: 'sessionEvent';
  event: { type: string; data?: unknown };
}

export interface AIPermissionRequestEvent extends AIStreamEventBase {
  type: 'permissionRequest';
  tool: string;
  preview: string;
  tier: 'auto' | 'notify-undo' | 'block';
}

export interface AIDoneEvent extends AIStreamEventBase {
  type: 'done';
  content: string;
  costUsd: number;
  tokensOut?: number;
  tokensIn?: number;
}

export interface AIErrorEvent extends AIStreamEventBase {
  type: 'error';
  message: string;
}

export type AIStreamEvent =
  | AIStartEvent
  | AITokenEvent
  | AIReasoningEvent
  | AISessionEvent
  | AIPermissionRequestEvent
  | AIDoneEvent
  | AIErrorEvent;

export interface UserQuestionOption {
  label: string;
  description?: string;
}

export interface UserQuestionItem {
  id: string;
  question: string;
  detail?: string;
  header?: string;
  options?: UserQuestionOption[];
  multiSelect?: boolean;
  intent?: { kind: 'plan-review'; approve: string };
}

export interface UserQuestionAnswerItem {
  id: string;
  selected: string[];
  custom?: string;
}

export interface UserQuestionRequest {
  expiresAtMs?: number;
  reqId: string;
  invocationId: string;
  conversationId?: string;
  questions: UserQuestionItem[];
}

export interface PermissionRequest {
  invocationId: string;
  toolName: string;
  args: unknown;
  reason: string;
  expiresAtMs: number;
}

export interface UserApprovalRequest {
  conversationId?: string;
  reqId: string;
  invocationId: string;
  toolName: string;
  reason: string;
  preview?: string;
  expiresAtMs: number;
}

export interface ExternalAiSubmitDetail {
  prompt: string;
  images: Array<{ name: string; mime: string; path: string; size: number }>;
  intent: 'create-task' | 'chat';
  requestId?: string;
  onAdmitted?: () => void;
  onRejected?: (message: string) => void;
}

export const AI_SUBMIT_EVENT = 'todo-list:ai-submit-external';
export const DRAWING_AI_SUBMIT_EVENT = 'todo-list:drawing-ai-submit';

export interface AIConversation {
  automationId?: string | null;
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  archived: boolean;
  lastMessagePreview?: string;
  messageCount?: number;
  permissionPreset?: string | null;
  todoId?: string | null;
  documentFileName?: string | null;
  documentKind?: string | null;
}

export interface AIConversationListResult {
  conversations: AIConversation[];
  total: number;
  remaining: number;
}

export type AIConversationHistoryTurn =
  | { type: 'compaction'; notice: AICompactionNotice }
  | { type: 'user'; text: string; intent?: 'chat' | 'create-task' }
  | { type: 'assistant'; text: string; reasoning?: string; error?: string }
  | {
      type: 'tool';
      callId: string;
      name: string;
      args?: unknown;
      toolTitle?: string;
      ok: boolean;
      data?: unknown;
      presentationMeta?: unknown;
      error?: string;
      state: 'done' | 'error' | 'stopped' | 'missing-call' | 'missing-result';
      argsKnown: boolean;
    };

export interface AIConversationHistoryResult {
  turns: AIConversationHistoryTurn[];
}

export interface AIPermissionPresetOption {
  value: string;
  name: string;
  description?: string;
}

export interface AIPermissionPresetSnapshot {
  current: string | null;
  stored: string | null;
  effective: string;
  defaultPreset: string;
  options: AIPermissionPresetOption[];
}

export interface AIAskResult {
  invocationId: string;
  costUsd: number;
  tokensOut?: number;
  content?: string;
}

export type RendererAppEvent =
  | 'app:mind-map-canvas'
  | 'pet:changed'
  | 'app:todo-created'
  | 'app:navigate'
  | 'app:update-available'
  | 'app:update-downloaded'
  | 'app:toggle-ai'
  | 'app:data-changed'
  | 'app:settings-changed'
  | 'app:plan-guide'
  | 'app:compact-interaction'
  | 'app:startup'
  | 'app:tags-changed'
  | 'app:document-window-state'
  | 'app:drawing-apply'
  | 'app:drawing-context'
  | 'app:drawing-engine'
  | 'app:drawing-export'
  | 'ai:stream'
  | 'ai:context'
  | 'ai:permission-request'
  | 'ai:user-question-request'
  | 'ai:user-question-timeout'
  | 'ai:user-approval-timeout'
  | 'ai:user-approval-request'
  | 'ai:user-question-cancelled'
  | 'ai:user-approval-cancelled';

export interface RendererAppEventMap {
  'app:mind-map-canvas': import('./mind-map-assistant.js').MindMapCanvasCommand;
  'app:data-changed': { scope: DataScope };
  'app:settings-changed': Record<string, never>;
  'app:plan-guide': Record<string, never>;
  'app:startup': AppStartupSnapshot;
  'app:todo-created': { id: string };
  'app:tags-changed': { affectedTodoIds?: string[] };
  'app:document-window-state': {
    todoId: string;
    fileName: string;
    open: boolean;
  };
  'ai:stream': AIStreamEvent;
  'ai:context': { conversationId: string; context: AIContextSnapshot };
  'ai:permission-request': PermissionRequest;
  'ai:user-question-request': UserQuestionRequest;
  'ai:user-question-timeout': { reqId: string };
  'ai:user-question-cancelled': { reqId: string };
  'ai:user-approval-timeout': { reqId: string };
  'ai:user-approval-request': UserApprovalRequest;
  'ai:user-approval-cancelled': { reqId: string };
  'pet:changed': Record<string, never>;
  'app:navigate': { route: string };
  'app:update-available': { version: string };
  'app:update-downloaded': { version: string };
  'app:toggle-ai': Record<string, never>;
  'app:compact-interaction': { active: boolean; opacity: number; titleHovered: boolean };
  'app:drawing-apply': import('./drawing-spec.js').DrawingApplyPayload;
  'app:drawing-export': import('./drawing-spec.js').DrawingExportPayload;
  'app:drawing-context': import('./drawing-engine.js').DrawingContextRequest;
  'app:drawing-engine': import('./drawing-engine.js').DrawingEngineCommand;
}

export interface RendererCustomProvider {
  id: string;
  name?: string;
  protocol?: string;
  baseUrl: string;
  model: string;
  apiKeyRedacted?: string;
  [key: string]: unknown;
}

export interface CalendarDayMark {
  working: boolean;
  label?: string;
  source?: string;
}
export type CalendarDayMarks = Record<string, CalendarDayMark>;

export interface RendererSettingsSnapshot {
  calendarDays?: CalendarDayMarks;
  provider: string;
  apiKeyRedacted: string;
  customProviders: RendererCustomProvider[];
  customProviderId: string | null;
  aiEnterAction?: 'queue' | 'steer';
  monthlyCostUsd?: number;
  [key: string]: unknown;
}

export type RendererSettingsPatch = Record<string, unknown>;

export interface RendererTagCatalogRow {
  name: string;
  color: string;
  retiredAt: number | null;
  activeCount?: number;
  historicalCount?: number;
}

export type RendererTagCatalogEntry = RendererTagCatalogRow;

export type RendererStartupComponentState = AppStartupSnapshot['ai'];

export interface RendererDrawingMeta {
  fileName?: string;
  id: ULID;
  todoId: ULID;
  title: string | null;
  thumbPath: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface RendererInboxAttachment {
  id: ULID;
  todoId: ULID;
  filePath: string;
  mime: string;
  createdAt: number;
}

export type RendererDocumentEditorId = string;

export interface RendererDocumentPluginMetadata {
  readonly name: string;
  readonly description: string;
  readonly icon: string;
  readonly contribution: import('./renderer-contributions.js').RendererContributionManifest;
}

export interface RendererDocumentPluginStatus {
  catalog?: Readonly<Record<string, RendererDocumentPluginMetadata>>;
  managed: boolean;
  editors: Readonly<Record<string, boolean>>;
  entries: Readonly<Record<string, string | null>>;
  styles: Readonly<Record<string, readonly string[]>>;
  /** Backward-compatible aliases for current document workspace callers. */
  drawing?: boolean;
  mindmap?: boolean;
}
