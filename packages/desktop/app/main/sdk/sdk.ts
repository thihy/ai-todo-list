// External SDK surface — exposes a typed JS API that other Node processes can
// import to drive the app from outside (CI, scripts, plugins).
//
// This is the in-process equivalent of the ACP transport: a programmatic
// handle to TODO + content + drawing ops that mirrors the IPC channels.

import type { TodoRepo } from '../files/todo-repo';
import type { MarkdownStore } from '../files/markdown';
import type { DrawingExtensionService } from '@ai-todo/contracts';
import * as gitHistory from '../git-history';
import type {
  DrawingMeta,
  GitHistoryEntry,
  DrawingScene,
  SearchFilters,
  TaskSearchResult,
  Todo,
  TodoCreate,
  TodoFilter,
  TodoPatch,
  TodoStats,
} from '../../shared/todo-types';
import { APP_VERSION } from '../../shared/constants';

export interface TodoListSdk {
  todo: {
    list(filter?: TodoFilter): Todo[];
    get(id: string): Todo | null;
    create(input: TodoCreate): Todo;
    update(id: string, patch: TodoPatch): Todo;
    delete(id: string): void;
    restore(id: string): void;
    search(query: string, limit?: number, filters?: SearchFilters): Promise<TaskSearchResult>;
    stats(windowDays?: number): TodoStats;
  };
  content: {
    readBody(id: string): { markdown: string; version: number };
    writeBody(id: string, markdown: string, expectVersion?: number): { version: number; updatedAt: number };
    /** Git-backed save history — Git 是正文历史的唯一来源。 */
    history(id: string): Promise<GitHistoryEntry[]>;
    /** Restore the progress document to a commit SHA from that history. */
    restoreVersion(id: string, sha: string): Promise<boolean>;
  };
  drawing: {
    list(todoId: string): DrawingMeta[];
    read(id: string): { scene: DrawingScene; meta: DrawingMeta };
    save(todoId: string, scene: DrawingScene, id?: string, title?: string): DrawingMeta;
    delete(id: string): void;
  };
  version: string;
}

export function createSdk(deps: {
  repo: TodoRepo;
  md: MarkdownStore;
  getDrawings: () => DrawingExtensionService | undefined;
}): TodoListSdk {
  const drawings = (): DrawingExtensionService => {
    const service = deps.getDrawings();
    if (!service) throw new Error('drawing_editor_unavailable');
    return service;
  };
  return {
    todo: {
      list: (filter = {}) => deps.repo.list(filter),
      get: (id) => deps.repo.get(id),
      create: (input) => {
        const t = deps.repo.create(input);
        deps.md.writeBody(t.id, '');
        return deps.repo.get(t.id)!;
      },
      update: (id, patch) => deps.repo.update(id, patch),
      delete: (id) => deps.repo.delete(id),
      restore: (id) => deps.repo.restore(id),
      search: (query, limit, filters) => deps.repo.searchDetailed(query, limit ?? 50, { filters }),
      stats: (windowDays) => deps.repo.stats(windowDays ?? 7),
    },
    content: {
      readBody: (id) => deps.md.readBody(id),
      writeBody: (id, markdown, expectVersion) => deps.md.writeBody(id, markdown, expectVersion),
      history: async (id) => (await gitHistory.getFileLog(deps.md.todosDirPath, deps.md.relPathFor(id))) ?? [],
      restoreVersion: (id, sha) => gitHistory.restoreFileAtSha(deps.md.todosDirPath, deps.md.relPathFor(id), sha),
    },
    drawing: {
      list: (todoId) => drawings().list(todoId),
      read: (id) => {
        const service = drawings();
        const meta = service.get(id);
        if (!meta) throw new Error('drawing_not_found');
        return { scene: service.read(id), meta };
      },
      save: (todoId, scene, id, title) => drawings().save(
        todoId,
        scene,
        id,
        title,
      ),
      delete: (id) => drawings().delete(id),
    },
    version: APP_VERSION,
  };
}
