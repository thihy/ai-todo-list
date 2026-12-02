import type { TodoRepo } from '../files/todo-repo';
import type { MarkdownStore } from '../files/markdown';
import type { DocumentStore } from '../files/documents';
import type { ConversationStore } from '../files/conversation-store';
import type { SettingsStore } from '../settings/store';
import type { ResolvedEndpoint } from './endpoints';
import type { TaskMetaStore } from '../files/task-meta';
import type { InboxStore } from '../files/inbox';
import type { AIToolServiceProvider } from '@ai-todo/contracts';

export interface DomainToolDeps {
  getEndpoint(): ResolvedEndpoint | null;
  repo: TodoRepo;
  md: MarkdownStore;
  /** Task-directory documents listed and written by document_* AI tools. */
  documents: DocumentStore;
  conversations: ConversationStore;
  settings: SettingsStore;
  /** 附件存储 —— 附件落在任务目录里，记录写进 todo.json。 */
  inbox: InboxStore;
  /** 任务元数据文件（todo.json）—— 链接 / 附件记录住在里面。 */
  taskMeta: TaskMetaStore;
}
export interface ToolServices {
  get(name: string): unknown;
  waterfall(name: string, ...args: unknown[]): Promise<unknown>;
}
export interface DomainToolExecution {
  signal: AbortSignal;
  services?: AIToolServiceProvider;
  agent?: {
    id?: string;
    options: { provider?: string; model?: string };
    session: { requestHeader(): { config?: { provider?: string; model?: string } } | undefined };
  };
}
