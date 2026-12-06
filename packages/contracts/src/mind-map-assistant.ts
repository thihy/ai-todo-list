import type {
  mindMapLayouts,
  mindMapThemes,
} from './mind-map-appearance-options.js';

export interface MindMapSuggestion {
  title: string;
  children: MindMapSuggestion[];
}

export interface MindMapSuggestionRequest {
  instruction: string;
  target: string;
  outline: string;
  mode?: MindMapAssistantMode;
}

export type MindMapAssistantMode = 'expand' | 'edit' | 'appearance';

export interface MindMapAppearanceProposal {
  layout?: keyof typeof mindMapLayouts;
  theme?: keyof typeof mindMapThemes;
  branchColors?: boolean;
  reason: string;
}

export type MindMapEdit =
  | { kind: 'rename'; id: string; title: string }
  | { kind: 'reorder'; id: string; childIds: string[] }
  | { kind: 'move'; id: string; parentId: string }
  | { kind: 'style'; id: string; fillColor?: string; color?: string };

export type MindMapProposal =
  | { kind: 'expand'; branches: MindMapSuggestion[] }
  | { kind: 'edit'; edits: MindMapEdit[] }
  | { kind: 'appearance'; appearance: MindMapAppearanceProposal };

export interface MindMapCanvasContext {
  revision: string;
  target: string;
  outline: string;
}

export interface MindMapCanvasRegistration {
  editorId: string;
  todoId: string;
  fileName: string;
  active: boolean;
}

export type MindMapCanvasCommand = { requestId: string; editorId: string } & (
  { kind: 'context' } | { kind: 'review'; revision: string; proposal: MindMapProposal }
);

export type MindMapCanvasResponse = { requestId: string; editorId: string } & (
  { ok: false; error: string } | { ok: true; context?: MindMapCanvasContext }
);
