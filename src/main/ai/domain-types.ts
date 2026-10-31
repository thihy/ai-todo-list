import type Database from 'better-sqlite3';
import type { TodoRepo } from '../db/todo-repo';
import type { MarkdownStore } from '../files/markdown';
import type { DrawingStore } from '../files/drawings';
import type { ConversationRepo } from '../db/conversation-repo';
import type { SettingsStore } from '../settings/store';
import type { DrawingCanvasHost } from '../drawing/canvas-host';
import type { ResolvedEndpoint } from './endpoints';

export interface DomainToolDeps {
  getEndpoint(): ResolvedEndpoint | null;
  repo: TodoRepo;
  md: MarkdownStore;
  drawings: DrawingStore;
  conversations: ConversationRepo;
  settings: SettingsStore;
  db: Database.Database;
  attachmentsDir: string;
  drawingCanvasHost?: DrawingCanvasHost | null;
}
export interface ToolServices {
  get(name: string): unknown;
  waterfall(name: string, ...args: unknown[]): Promise<unknown>;
}
export interface DomainToolExecution {
  signal: AbortSignal;
  agent?: {
    id?: string;
    options: { provider?: string; model?: string };
    session: { requestHeader(): { config?: { provider?: string; model?: string } } | undefined };
  };
}
