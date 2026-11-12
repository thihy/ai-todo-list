import type Database from 'better-sqlite3';
import type { TodoRepo } from '../db/todo-repo';
import type { MarkdownStore } from '../files/markdown';
import type { DrawingStore } from '../files/drawings';
import type { ConversationStore } from '../files/conversation-store';
import type { SettingsStore } from '../settings/store';
import type { DrawingCanvasHost } from '../drawing/canvas-host';
import type { ResolvedEndpoint } from './endpoints';
import type { TaskMetaStore } from '../files/task-meta';

export interface DomainToolDeps {
  getEndpoint(): ResolvedEndpoint | null;
  repo: TodoRepo;
  md: MarkdownStore;
  drawings: DrawingStore;
  conversations: ConversationStore;
  settings: SettingsStore;
  /** 遗留库句柄 —— 1.1.0 起不再需要（见 AIRuntimeDeps）。 */
  db?: Database.Database;
  attachmentsDir: string;
  /** 任务元数据文件（todo.json）—— 链接 / 附件记录住在里面（v36 起）。 */
  taskMeta: TaskMetaStore;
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
