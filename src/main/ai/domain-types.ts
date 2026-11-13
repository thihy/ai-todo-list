import type { TodoRepo } from '../files/todo-repo';
import type { MarkdownStore } from '../files/markdown';
import type { DrawingStore } from '../files/drawings';
import type { ConversationStore } from '../files/conversation-store';
import type { SettingsStore } from '../settings/store';
import type { DrawingCanvasHost } from '../drawing/canvas-host';
import type { ResolvedEndpoint } from './endpoints';
import type { TaskMetaStore } from '../files/task-meta';
import type { InboxStore } from '../files/inbox';

export interface DomainToolDeps {
  getEndpoint(): ResolvedEndpoint | null;
  repo: TodoRepo;
  md: MarkdownStore;
  drawings: DrawingStore;
  conversations: ConversationStore;
  settings: SettingsStore;
  /** 附件存储 —— 附件落在任务目录里，记录写进 todo.json。 */
  inbox: InboxStore;
  /** 任务元数据文件（todo.json）—— 链接 / 附件记录住在里面。 */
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
