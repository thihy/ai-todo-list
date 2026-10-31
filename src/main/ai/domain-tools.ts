import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { logger } from '../logger';
import { resolveEndpoint, healthCheck } from './endpoints';
import { getFocus } from '../app-context';
import { layoutDrawingSpec } from '../drawing/layout';
import { renderDrawingForModel, drawingRenderContent } from '../drawing/render';
import { mimeExt, sanitizeName } from '../util/mime';
import { assistantToolDefinitions } from '../automation/tools';
import { TODO_STATUSES, PRIORITIES } from '../../shared/todo-types';
import type { TodoFilter, TodoStatus, TodoCreate, TodoPatch, Priority } from '../../shared/todo-types';
import { presentToolCall, presentToolResult } from '../../shared/tool-presentation';
import type { DomainToolDeps, DomainToolExecution, ToolServices } from './domain-types';
type SkillRegistry = { list(options: { cwd?: string }): Promise<Array<{ name: string; description: string; source: string; invocation: { userInvocable: boolean } }>> };
type AttachmentStore = Parameters<typeof renderDrawingForModel>[1]['attachments'];

export function registerDomainTools(
  tools: { register(def: unknown): () => void },

  defineTool: (d: any) => unknown,
  deps: DomainToolDeps,
  ctx: ToolServices,
): () => void {
  const disposers: Array<() => void> = [];
  const { repo, md, drawings, conversations, db, attachmentsDir, settings } = deps;
  const reg = (def: unknown) => disposers.push(tools.register(def));

  const renderJson = (_args: unknown, value: unknown): { type: 'text'; text: string }[] => [
    { type: 'text', text: value === undefined ? '(no result)' : JSON.stringify(value, null, 2) },
  ];
  const jsonOutput = {
    schema: { type: 'json' },
    render: renderJson,
    presentationMeta: (_args: unknown, value: unknown): unknown => value,
  };
  for (const definition of assistantToolDefinitions()) reg(defineTool({ ...definition, output: jsonOutput }));
  reg(defineTool({ name: 'todo_metadata', description: 'Replace a real task custom string KV metadata map. Query todo_get first and preserve unrelated keys. metadataJson is a JSON object of string values; {} clears all custom fields. Only record user-supplied or verified custom data, never invent task IDs.',
    parameters: { id: { type: 'string', required: true }, metadataJson: { type: 'string', required: true } }, output: jsonOutput,
    execute: async (args: { id: string; metadataJson: string }) => repo.update(args.id, { metadata: JSON.parse(args.metadataJson) }) }));
  reg(defineTool({ name: 'skill_list', description: 'List the actual installed installed skills. Use when asked which skills are available. This is discovery; do not invoke skill with the invented name skills.', parameters: {}, output: jsonOutput,
    execute: async () => {
      const registry = ctx.get('skills') as SkillRegistry | undefined;
      if (!registry) throw new Error('Skill 服务尚未就绪，请稍后重试');
      const skills = await registry.list({ cwd: deps.settings.getAIWorkspaceDir() });
      return skills.map(skill => ({ name: skill.name, description: skill.description, source: skill.source, userInvocable: skill.invocation.userInvocable }));
    } }));

  const wire = (name: string) => ({
    presentCall: (args: unknown) => presentToolCall(name, args),
    presentResult: (args: unknown, result: { isError: boolean; meta?: unknown }) =>
      presentToolResult(name, args, result.meta, !result.isError),
  });

  // ---------------------------------------------------------------------------
  // todo.* — 对 TODO 表的 CRUD。工具参数尽量覆盖 TodoCreate / TodoPatch 全字段，
  // 让 AI 能按 tag / due date 归档，而不仅是 title + status。todo_list
  // 的过滤集也跟前端 TodoFilter 类型对齐，能直接回答"本周到期"之类的问题，
  // 不用把全表拉回来再二次过滤。
  // ---------------------------------------------------------------------------

  reg(defineTool({
    name: 'todo_list',
    ...wire('todo_list'),
    description: 'List TODO items, optionally filtered. Every field is optional; omit all of them to return every todo. The model may pass status/priority/tag as a single string or a JSON array. "all" / unknown values for status/priority mean no filter.',
    parameters: {
      description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
      status: { type: 'string', description: 'Filter by status: next | doing | done | cancelled | blocked (or comma-separated)' },
      priority: { type: 'string', description: 'Filter by priority: very-low | low | medium | high | very-high (or comma-separated)' },
      tag: { type: 'string', description: 'Filter by a single tag (matches tasks tagged with this string)' },
      dueBefore: { type: 'number', description: 'Only tasks with dueAt <= this unix ms' },
      dueAfter: { type: 'number', description: 'Only tasks with dueAt >= this unix ms' },
      search: { type: 'string', description: 'Substring match against title (server-side WHERE LIKE)' },
      parentId: { type: 'string', description: 'List direct subtasks of this parent TODO; null/omitted lists all tasks regardless of nesting' },
      archivedOnly: { type: 'boolean', description: 'Only archived tasks (the 归档 bin). Default false.' },
      includeArchived: { type: 'boolean', description: 'Include archived tasks alongside active ones. Default false — the list excludes archived tasks (auto-archived done work) to stay decluttered. Pass true when the user asks about old/completed work.' },
      deletedOnly: { type: 'boolean', description: 'Only soft-deleted tasks (the 已删除 recovery bin, newest deletion first). Default false. Deleted tasks are excluded from every other list query; this is the only way to surface them.' },
      limit: { type: 'number', description: 'Max items to return (default: all)' },
    },
    output: jsonOutput,
    async execute(args: { status?: string; priority?: string; tag?: string; dueBefore?: number; dueAfter?: number; search?: string; parentId?: string; archivedOnly?: boolean; includeArchived?: boolean; deletedOnly?: boolean; limit?: number }) {
      const filter: TodoFilter = {};
      const st = args.status;
      if (st) {
        const arr = String(st).split(',').map((s) => s.trim()).filter(Boolean);
        const valid = arr.filter((s): s is TodoStatus => (TODO_STATUSES as readonly string[]).includes(s));
        if (valid.length) filter.status = valid;
      }
      const pr = args.priority;
      if (pr) {
        const arr = String(pr).split(',').map((s) => s.trim()).filter(Boolean);
        const valid = arr.filter((s): s is Priority => (PRIORITIES as readonly string[]).includes(s));
        if (valid.length) filter.priority = valid;
      }
      if (args.tag) filter.tag = [args.tag];
      if (args.dueBefore != null) filter.dueBefore = args.dueBefore;
      if (args.dueAfter != null) filter.dueAfter = args.dueAfter;
      if (args.search) filter.search = args.search;
      if (args.parentId !== undefined && args.parentId !== '') filter.parentId = args.parentId || null;
      if (args.archivedOnly) filter.archivedOnly = true;
      else if (args.includeArchived) filter.includeArchived = true;
      if (args.deletedOnly) filter.deletedOnly = true;
      const all = repo.list(filter as never);
      return args.limit && args.limit > 0 ? all.slice(0, args.limit) : all;
    },
  }));

  reg(defineTool({
    name: 'todo_get',
    ...wire('todo_get'),
    description: 'Get a single TODO by id. Returns null if the id is unknown.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, id: { type: 'string', required: true, description: 'TODO id (ULID)' } },
    output: jsonOutput,
    async execute(args: { id: string }) { return repo.get(args.id as never); },
  }));

  reg(defineTool({
    name: 'todo_create',
    ...wire('todo_create'),
    description: 'Create a real TODO and return it with its generated id. Use a concise actionable title. Defaults are status=next and priority=low; do not invent urgency, due dates, tags, or parent ids. parentId must come from an actual todo_list/todo_search result. Set plannedFor only when the user explicitly asks to do/add it today; a due date of today alone is not enough. Markdown body starts empty — use content_writeBody only when the user supplied meaningful notes. Consent: in a create-task turn (the request carries an explicit create intent) call this directly; in ordinary chat, first put the drafted title in front of the user with ask_user_question and create only after they confirm. A message that merely mentions a thing ("报销搞定了") is never consent to create, and a completion report must never be answered by creating a stand-in task.',
    parameters: {
      description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
      title: { type: 'string', required: true, description: 'TODO title (required)' },
      status: { type: 'string', description: 'next | doing | done | cancelled | blocked (default next)' },
      priority: { type: 'string', description: 'very-low | low | medium | high | very-high (default low)' },
      dueAt: { type: 'number', description: 'Due date as unix ms; null/omitted means no due date' },
      tags: { type: 'string', description: 'JSON array of Chinese tag strings (e.g. \'["紧急","设计"]\'); 留空或省略表示不打标签' },
      parentId: { type: 'string', description: 'Parent TODO id to create as a subtask; null/omitted means top-level. Use subtasks_list on the parent to see existing children before adding more. Cycles are rejected — you cannot nest a task under one of its own descendants.' },
      plannedFor: { type: 'string', description: 'Stamp the task for the today view. Pass today\'s local date as \'YYYY-MM-DD\' (e.g. compute via `new Date().toLocaleDateString(\'en-CA\')`). Omit/null to leave unplanned. Only set when the user explicitly asks for it.' },
    },
    output: jsonOutput,
    async execute(args: { title: string; status?: string; priority?: string; dueAt?: number; tags?: string; parentId?: string; plannedFor?: string | null }) {
      const input: TodoCreate = { title: args.title };
      if (args.status && (TODO_STATUSES as readonly string[]).includes(args.status)) input.status = args.status as TodoStatus;
      if (args.priority && (PRIORITIES as readonly string[]).includes(args.priority)) input.priority = args.priority as Priority;
      if (args.dueAt != null) input.dueAt = args.dueAt;
      if (args.tags) {
        try {
          const parsed = JSON.parse(args.tags);
          if (Array.isArray(parsed)) input.tags = parsed.filter((s): s is string => typeof s === 'string');
        } catch { /* swallow malformed tag list */ }
      }
      if (args.parentId !== undefined) input.parentId = args.parentId || null;
      if (args.plannedFor !== undefined) input.plannedFor = args.plannedFor;
      const todo = repo.create(input);
      md.writeBody(todo.id as never, '');
      return repo.get(todo.id as never);
    },
  }));

  reg(defineTool({
    name: 'todo_update',
    ...wire('todo_update'),
    description: 'Update fields of an existing TODO. Pass only the fields you want to change — null clears the field (e.g. dueAt: null). Setting status="done" automatically stamps doneAt; any other status clears it. Pass parentId to reparent a task (make it a subtask of another); pass parentId=null to promote to top-level. Cycles are rejected. Pass archivedAt to archive (a unix-ms timestamp, e.g. Date.now()) or archivedAt=null to restore an archived task. Closing a loop goes through here: when the user reports existing work as finished / abandoned / stuck ("搞定了", "先放一放"), match the row first — app_currentContext when a task is focused, otherwise todo_search / todo_list — and never call todo_create to stand in for a task you could not find.',
    parameters: {
      description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
      id: { type: 'string', required: true, description: 'TODO id' },
      title: { type: 'string' },
      status: { type: 'string', description: 'next | doing | done | cancelled | blocked' },
      priority: { type: 'string', description: 'very-low | low | medium | high | very-high' },
      dueAt: { type: 'number', description: 'Due date as unix ms; null clears' },
      tags: { type: 'string', description: 'JSON array of Chinese tag strings; replaces the existing tag set' },
      parentId: { type: 'string', description: 'Parent TODO id to reparent under; null/empty string promotes to top-level.' },
      archivedAt: { type: 'number', description: 'Archive (unix ms, e.g. Date.now()) or restore (null) a task. Archived tasks leave the active list but stay in the 归档 bin.' },
    },
    output: jsonOutput,
    async execute(args: { id: string; title?: string; status?: string; priority?: string; dueAt?: number; tags?: string; parentId?: string; archivedAt?: number | null }) {
      const { id, tags, ...rest } = args;
      const patch: TodoPatch = {};
      if (rest.title !== undefined) patch.title = rest.title;
      if (rest.status && (TODO_STATUSES as readonly string[]).includes(rest.status)) patch.status = rest.status as TodoStatus;
      if (rest.priority && (PRIORITIES as readonly string[]).includes(rest.priority)) patch.priority = rest.priority as Priority;
      if (rest.dueAt !== undefined) patch.dueAt = rest.dueAt;
      if (rest.parentId !== undefined) patch.parentId = rest.parentId || null;
      if (rest.archivedAt !== undefined) patch.archivedAt = rest.archivedAt;
      if (tags !== undefined) {
        try {
          const parsed = JSON.parse(tags);
          if (Array.isArray(parsed)) patch.tags = parsed.filter((s): s is string => typeof s === 'string');
        } catch { /* swallow malformed tag list */ }
      }
      return repo.update(id, patch);
    },
  }));

  reg(defineTool({
    name: 'subtasks_list',
    ...wire('subtasks_list'),
    description: 'List the direct subtasks of a TODO (parentId == id). Returns [] if the task has no subtasks or does not exist. Use this to inspect a parent\'s children before reparenting or to summarise "the work broken out under this task".',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, parentId: { type: 'string', required: true, description: 'Parent TODO id' } },
    output: jsonOutput,
    async execute(args: { parentId: string }) {
      return repo.list({ parentId: args.parentId } as never);
    },
  }));

  reg(defineTool({
    name: 'todo_planForToday',
    ...wire('todo_planForToday'),
    description: 'Stamp an existing TODO for the today view. Pass todayKey = today\'s local date as \'YYYY-MM-DD\' (e.g. compute via `new Date().toLocaleDateString(\'en-CA\')` — the same value the renderer reads back when matching the upper section). Yesterday\'s stamp naturally drops off tomorrow morning without any sweep. Only call when the user EXPLICITLY says "今天做 X" / "加到今天" / "把 X 加到今日"; do not bulk-stamp. Returns the updated TODO. No-op (returns the existing row) when the task is already planned for that day.',
    parameters: {
      description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
      id: { type: 'string', required: true, description: 'TODO id to stamp for today' },
      todayKey: { type: 'string', required: true, description: 'Today\'s local date \'YYYY-MM-DD\'. Must match the renderer\'s equality check exactly.' },
    },
    output: jsonOutput,
    async execute(args: { id: string; todayKey: string }) {
      if (typeof args.todayKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(args.todayKey)) {
        throw new Error('todo_planForToday: todayKey must be a string \'YYYY-MM-DD\'');
      }
      return repo.update(args.id, { plannedFor: args.todayKey });
    },
  }));

  reg(defineTool({
    name: 'todo_unplan',
    ...wire('todo_unplan'),
    description: 'Remove an existing TODO from the today view (clears plannedFor). Idempotent: no-op when the task was not planned. Returns the updated TODO.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, id: { type: 'string', required: true, description: 'TODO id to remove from today\'s plan' } },
    output: jsonOutput,
    async execute(args: { id: string }) {
      return repo.update(args.id, { plannedFor: null });
    },
  }));

  reg(defineTool({
    name: 'todo_delete',
    ...wire('todo_delete'),
    description: 'Soft-delete a TODO and its entire subtree. This is a LOGICAL delete — the row, markdown body, and drawings survive so the action is always undoable via todo_restore. The task disappears from every active view (list, search, stats) and is only visible via todo_list with deletedOnly=true. No confirmation needed beyond the normal permission tier.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, id: { type: 'string', required: true, description: 'TODO id to soft-delete (cascades to its subtasks)' } },
    output: jsonOutput,
    async execute(args: { id: string }) { repo.delete(args.id as never); return { ok: true }; },
  }));

  reg(defineTool({
    name: 'todo_restore',
    ...wire('todo_restore'),
    description: 'Restore a soft-deleted TODO and its entire subtree — the inverse of todo_delete. Clears deleted_at on the task + every descendant so the whole branch returns to the active list. Safe to call on an already-live task (no-op).',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, id: { type: 'string', required: true, description: 'TODO id to restore (clears deleted_at on its subtree)' } },
    output: jsonOutput,
    async execute(args: { id: string }) { repo.restore(args.id as never); return { ok: true }; },
  }));

  reg(defineTool({
    name: 'todo_batchUpdate',
    ...wire('todo_batchUpdate'),
    description: 'Apply the same patch to multiple TODOs in one transaction. Useful for "mark all 未完成 items as done" or "reparent every task under a new parent". Returns the updated rows.',
    parameters: {
      description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
      ids: { type: 'string', required: true, description: 'JSON array of TODO ids' },
      status: { type: 'string' },
      priority: { type: 'string' },
      parentId: { type: 'string', description: 'Parent TODO id to reparent every task under; null/empty string promotes to top-level' },
      tags: { type: 'string', description: 'JSON array of Chinese tag strings; replaces the existing tag set on every task' },
    },
    output: jsonOutput,
    async execute(args: { ids: string; status?: string; priority?: string; parentId?: string; tags?: string }) {
      let ids: string[];
      try {
        const parsed = JSON.parse(args.ids);
        if (!Array.isArray(parsed)) throw new Error('ids must be a JSON array of strings');
        ids = parsed.filter((s): s is string => typeof s === 'string');
      } catch (err) {
        throw new Error(`todo_batchUpdate: invalid ids — ${(err as Error).message}`, { cause: err });
      }
      const patch: TodoPatch = {};
      if (args.status && (TODO_STATUSES as readonly string[]).includes(args.status)) patch.status = args.status as TodoStatus;
      if (args.priority && (PRIORITIES as readonly string[]).includes(args.priority)) patch.priority = args.priority as Priority;
      if (args.parentId !== undefined) patch.parentId = args.parentId || null;
      if (args.tags) {
        try {
          const parsed = JSON.parse(args.tags);
          if (Array.isArray(parsed)) patch.tags = parsed.filter((s): s is string => typeof s === 'string');
        } catch { /* swallow */ }
      }
      return repo.batchUpdate(ids as never, patch);
    },
  }));

  reg(defineTool({
    name: 'todo_search',
    ...wire('todo_search'),
    description: 'Full-text search across TODO titles and markdown bodies (FTS5-backed). Returns hits with a short snippet + score. This is the first step when matching a report to an existing task (e.g. "上次那个搞定了") — search before concluding there is nothing to update, and when several rows match, list the candidates with ask_user_question instead of guessing.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, query: { type: 'string', required: true, description: 'Search query' }, limit: { type: 'number', description: 'Max hits (default 20)' } },
    output: jsonOutput,
    async execute(args: { query: string; limit?: number }) { return repo.search(args.query, args.limit ?? 20); },
  }));

  reg(defineTool({
    name: 'todo_stats',
    ...wire('todo_stats'),
    description: 'Aggregate stats: counts by status, 7-day completion rate, average done latency. Useful as a preflight before summarising the user\'s workload.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, windowDays: { type: 'number', description: 'Window for completion stats (default 7)' } },
    output: jsonOutput,
    async execute(args: { windowDays?: number }) { return repo.stats(args.windowDays ?? 7); },
  }));

  // ---------------------------------------------------------------------------
  // content.* — TODO 的 Markdown 正文。
  // ---------------------------------------------------------------------------

  reg(defineTool({
    name: 'content_readBody',
    ...wire('content_readBody'),
    description: 'Read the markdown body of a TODO (current version). Returns markdown text + the version number.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, id: { type: 'string', required: true, description: 'TODO id' } },
    output: jsonOutput,
    async execute(args: { id: string }) { return md.readBody(args.id as never); },
  }));

  reg(defineTool({
    name: 'content_writeBody',
    ...wire('content_writeBody'),
    description: 'Write/replace the markdown body of a TODO. Creates a new version (old version preserved for content_history). For long drafts, write the full body each time — partial updates are not supported.',
    parameters: {
      description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
      id: { type: 'string', required: true, description: 'TODO id' },
      markdown: { type: 'string', required: true, description: 'New markdown content' },
    },
    output: jsonOutput,
    async execute(args: { id: string; markdown: string }) {
      // L5-A: snapshot the previous body so the renderer-side presentToolResult
      // can build a real red/green diff (DiffBlock collapses to "all +" if
      // oldText is null). readBody is best-effort — a missing/empty file
      // yields '' and still produces a valid diff against the new content.
      let oldText = '';
      try {
        oldText = md.readBody(args.id as never).markdown ?? '';
      } catch {
        /* first write, or file unreadable — diff against empty */
      }
      const res = md.writeBody(args.id as never, args.markdown);
      return { ...res, __oldText: oldText };
    },
  }));

  reg(defineTool({
    name: 'content_history',
    ...wire('content_history'),
    description: 'List saved markdown versions for a TODO, oldest to newest. Each entry has an id (version number), savedAt, and the body. Use content_restoreVersion to roll back.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, id: { type: 'string', required: true, description: 'TODO id' } },
    output: jsonOutput,
    async execute(args: { id: string }) { return md.history(args.id as never); },
  }));

  reg(defineTool({
    name: 'content_restoreVersion',
    ...wire('content_restoreVersion'),
    description: 'Restore a previous markdown version. The current version is preserved as a new version before the restore (so undo via content_history + restoreVersion is always possible). Destructive in the sense that it overwrites current body — confirm with the user first.',
    parameters: {
      description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
      id: { type: 'string', required: true, description: 'TODO id' },
      versionId: { type: 'number', required: true, description: 'Version number to restore (from content_history)' },
    },
    output: jsonOutput,
    async execute(args: { id: string; versionId: number }) { md.restoreVersion(args.id as never, args.versionId); return { ok: true }; },
  }));

  // ---------------------------------------------------------------------------
  // drawing.* — TODO 上挂的 Excalidraw 场景。
  // ---------------------------------------------------------------------------

  reg(defineTool({
    name: 'drawing_list',
    ...wire('drawing_list'),
    description: 'List Excalidraw drawings attached to a TODO. Returns metadata (id, title, thumb path, timestamps). Use drawing_read to get the scene JSON.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, todoId: { type: 'string', required: true, description: 'TODO id' } },
    output: jsonOutput,
    async execute(args: { todoId: string }) { return drawings.list(args.todoId as never); },
  }));

  reg(defineTool({
    name: 'drawing_read',
    ...wire('drawing_read'),
    description: 'Read an Excalidraw drawing scene by id. Returns the full scene JSON (elements, appState). Throws if the id is unknown or the scene file is missing on disk.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, id: { type: 'string', required: true, description: 'Drawing id' } },
    output: jsonOutput,
    async execute(args: { id: string }) { return drawings.read(args.id as never); },
  }));

  reg(defineTool({
    name: 'drawing_save',
    ...wire('drawing_save'),
    description: 'ESCAPE HATCH — overwrite an Excalidraw drawing with a full scene JSON. For ANY generated diagram (flowchart, architecture, mind map) use drawing_draw instead: it takes shapes + labels + positions and the app fills in the Excalidraw internals. Only use this to import an externally authored scene. Pass `id` to update an existing drawing; omit to create a new one (label defaults to 绘图 → 绘图.excalidraw). Changing `title` renames the drawing AND its file on disk. The `scene` is the full Excalidraw scene JSON.',
    parameters: {
      description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
      todoId: { type: 'string', required: true, description: 'TODO id this drawing belongs to' },
      scene: { type: 'string', required: true, description: 'Serialized Excalidraw scene JSON string, equivalent to JSON.stringify({ elements: [...], appState: {...} }). Preserve arrays, numeric and boolean types inside the JSON. Never encode arrays as {item: ...} or XML. Invalid scenes are rejected without overwriting the drawing.' },
      id: { type: 'string', description: 'Existing drawing id to update (omit to create)' },
      title: { type: 'string', description: 'Label for the drawing; also renames the file. Omit on update to keep the current label, omit on create to get the default 绘图.' },
    },
    output: jsonOutput,
    async execute(args: { todoId: string; scene: unknown; id?: string; title?: string }) {
      const scene = typeof args.scene === 'string' ? JSON.parse(args.scene) : args.scene;
      return drawings.save(args.todoId as never, scene, args.id as never, args.title);
    },
  }));

  // drawing_draw —— 画流程图 / 架构图的**首选**工具。
  reg(defineTool({
    name: 'drawing_render',
    ...wire('drawing_render'),
    description: 'Render the full current drawing as a PNG and return the actual image for visual inspection. Use after drawing or editing to inspect layout, overlapping labels and arrow crossings; do not infer the rendered result only from JSON. Includes content outside the viewport and current unsaved canvas edits. Requires an image-capable model. The PNG is also saved in the task directory.',
    parameters: { id: { type: 'string', required: true, description: 'Real drawing id from drawing_list or app_currentContext' } },
    output: { schema: { type: 'json' }, render: drawingRenderContent,
      presentationMeta: (_args: unknown, value: unknown) => value },
    async execute(args: { id: string }, exec: DomainToolExecution) {
      const attachments = ctx.get('attachments') as AttachmentStore | undefined;
      if (!attachments) throw new Error('图片附件服务不可用。');
      const route = exec.agent?.session.requestHeader()?.config;
      const provider = route?.provider ?? exec.agent?.options.provider;
      const model = route?.model ?? exec.agent?.options.model;
      const llm = ctx.get('llm') as { resolveModelInfo(p: string, m: string, signal: AbortSignal): Promise<{ inputModalities?: readonly string[] }> } | undefined;
      if (!provider || !model || !llm) throw new Error('无法确认当前模型的图片输入能力。');
      const info = await llm.resolveModelInfo(provider, model, exec.signal);
      if (!info.inputModalities?.includes('image')) throw new Error('当前模型不支持图片输入，请切换支持视觉的模型后查看绘图。');
      if (!deps.drawingCanvasHost) throw new Error('绘图导出未连接。');
      return renderDrawingForModel(args.id, { drawings, host: deps.drawingCanvasHost, attachments });
    },
  }));
  //
  // 为什么不让模型直接调 drawing_save：Excalidraw 的每个 element 都要带
  // id / seed / version / versionNonce / index / angle / strokeColor … 一整套
  // 机械字段，其中 versionNonce 每次重算都要变。模型徒手产出这套东西只会
  // 得到空白画布或非法元素。drawing_draw 让模型只描述语义（拓扑 + 文案 +
  // 栅格位置），排版在 main 算，Excalidraw 的字段由渲染进程的官方
  // convertToExcalidrawElements 补齐。
  //
  // 画布没打开时不需要用户手动去开：工具会自己把应用导航到那张绘图，等
  // 画布就绪后再把元素送进去 —— 用户能看着 AI 画。
  const drawingCanvasHost = deps.drawingCanvasHost ?? null;
  if (drawingCanvasHost) {
    reg(defineTool({
      name: 'drawing_draw',
      ...wire('drawing_draw'),
      description: [
        'Draw a diagram (flowchart / architecture / mind map) into an Excalidraw drawing on a task.',
        'PREFER THIS OVER drawing_save for any generated diagram — describe WHAT to draw, not the Excalidraw JSON.',
        'You supply nodes (shape + label + grid position) and edges (from/to + optional edge label); the app computes',
        'coordinates, arrow geometry, and every Excalidraw element field. Give each node a short unique `key` (lowercase',
        'ascii, e.g. "start", "check") and reference it from edges. `column` runs left-to-right, `row` top-to-bottom;',
        'leave gaps (column 0, 2, 4) so arrows have room. If the drawing tab is not open the app opens it automatically,',
        'so the user watches it being drawn.',
      ].join(' '),
      parameters: {
        description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
        todoId: { type: 'string', required: true, description: 'TODO id this diagram belongs to' },
        id: { type: 'string', description: 'Existing drawing id to append to (omit to create a new drawing)' },
        title: { type: 'string', description: 'Label when creating a new drawing (omit for the default 绘图)' },
        nodes: {
          type: 'array',
          required: true,
          description: 'Shapes to draw. Each needs a unique `key`, a `kind`, and a grid `column`/`row`.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              key: { type: 'string', description: 'Unique short id used by edges (e.g. "start")' },
              kind: { type: 'string', description: 'rectangle | ellipse | diamond | text | cylinder. Use ellipse for start/end, rectangle for a step, diamond for a decision, text for a free-floating label. cylinder is accepted for storage/database nodes and rendered as a compatible rectangle; Excalidraw does not have native cylinder elements.' },
              text: { type: 'string', description: 'Label inside the shape' },
              column: { type: 'number', description: 'Grid column, left to right, from 0' },
              row: { type: 'number', description: 'Grid row, top to bottom, from 0' },
            },
          },
        },
        edges: {
          type: 'array',
          description: 'Arrows between nodes. Omit for a mind map with no connections.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              from: { type: 'string', description: 'Source node key' },
              to: { type: 'string', description: 'Target node key' },
              label: { type: 'string', description: 'Optional arrow label, e.g. "是" / "否"' },
            },
          },
        },
      },
      output: jsonOutput,
      async execute(args: { todoId: string; id?: string; title?: string; nodes?: unknown[]; edges?: unknown[] }) {
        const host = deps.drawingCanvasHost;
        if (!host) {
          throw new Error('drawing_draw unavailable: canvas host not wired');
        }
        // 校验 + 排版放最前面：非法 spec 要立刻把可读的原因抛回给模型，
        // 让它在下一轮纠正，而不是先建出一张空画布。
        const skeletons = layoutDrawingSpec({
          nodes: (args.nodes ?? []) as never,
          edges: (args.edges ?? []) as never,
        });

        // 目标画布：给了 id 就追加到那张；没给就先建一张空的（文件名按
        // DrawingStore 的默认规则走，和用户手动新建完全一致），再把内容填进去。
        const todoId = args.todoId as never;
        let drawingId = args.id as string | undefined;
        let created = false;
        if (!drawingId) {
          const meta = drawings.save(
            todoId,
            { elements: [], appState: {} } as never,
            undefined,
            args.title,
          );
          drawingId = meta.id as string;
          created = true;
        }

        const outcome = await host.applyToCanvas({
          todoId: args.todoId,
          drawingId,
          skeletons,
          // 新建的绘图滚到内容，追加到已有绘图不动用户的视口。
          scrollToContent: created,
        });
        if (!outcome.ok) {
          throw new Error(`绘制失败：${outcome.error ?? '未知原因'}`);
        }
        return {
          ok: true,
          drawingId,
          created,
          elements: skeletons.length,
        };
      },
    }));
  }

  reg(defineTool({
    name: 'drawing_delete',
    ...wire('drawing_delete'),
    description: 'Permanently delete a drawing. Destructive — confirm with the user first.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, id: { type: 'string', required: true, description: 'Drawing id' } },
    output: jsonOutput,
    async execute(args: { id: string }) { drawings.delete(args.id as never); return { ok: true }; },
  }));

  reg(defineTool({
    name: 'drawing_setThumb',
    ...wire('drawing_setThumb'),
    description: 'Set the thumbnail image for a drawing (a data: URL, typically captured from the canvas). The renderer uses this to show a preview chip in the drawing list. Not destructive.',
    parameters: {
      description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
      id: { type: 'string', required: true, description: 'Drawing id' },
      dataUrl: { type: 'string', required: true, description: 'data: URL of the thumbnail image (e.g. data:image/png;base64,...)' },
    },
    output: jsonOutput,
    async execute(args: { id: string; dataUrl: string }) { drawings.setThumb(args.id as never, args.dataUrl); return { ok: true }; },
  }));

  // ---------------------------------------------------------------------------
  // inbox.* — 把磁盘文件（filePath）或粘贴图片（data: URL）挂到 TODO。
  // 对应 main/index.ts 的 inbox_attach / inbox_attachBlob IPC。常用于
  // "把这个文件挂到这个 todo"、"把这张截图加到 bug"。文件通常已经在磁盘上
  // （截图 / 剪贴板图片保存路径），或者以 data: URL 的形式传来。
  // ---------------------------------------------------------------------------

  reg(defineTool({
    name: 'inbox_attach',
    ...wire('inbox_attach'),
    description: 'Attach a file from disk to a TODO. Copies the file into the app\'s attachments directory and records it in inbox_attachments. Returns the new attachment row.',
    parameters: {
      description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
      todoId: { type: 'string', required: true, description: 'Target TODO id' },
      filePath: { type: 'string', required: true, description: 'Absolute path to the file to attach' },
      mime: { type: 'string', required: true, description: 'MIME type (e.g. "image/png", "application/pdf")' },
    },
    output: jsonOutput,
    async execute(args: { todoId: string; filePath: string; mime: string }) {
      mkdirSync(attachmentsDir, { recursive: true });
      const id = randomUUID();
      const filename = `${id}-${basename(args.filePath)}`;
      const target = join(attachmentsDir, filename);
      copyFileSync(args.filePath, target);
      const now = Date.now();
      db.prepare(
        'INSERT INTO inbox_attachments (id, todo_id, file_path, mime, created_at) VALUES (?, ?, ?, ?, ?)',
      ).run(id, args.todoId, target, args.mime, now);
      return { id, todoId: args.todoId, filePath: target, mime: args.mime, createdAt: now };
    },
  }));

  reg(defineTool({
    name: 'inbox_attachBlob',
    ...wire('inbox_attachBlob'),
    description: 'Attach a pasted image (data: URL) to a TODO. Decodes the data URL, writes the bytes to disk, records the row. Use for screenshots / clipboard images the user said "add this picture to the todo".',
    parameters: {
      description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
      todoId: { type: 'string', required: true, description: 'Target TODO id' },
      dataUrl: { type: 'string', required: true, description: 'data: URL of the image (e.g. data:image/png;base64,iVBORw0K...)' },
      filename: { type: 'string', required: true, description: 'Original filename (used for extension inference and display)' },
      mime: { type: 'string', required: true, description: 'MIME type (e.g. "image/png")' },
    },
    output: jsonOutput,
    async execute(args: { todoId: string; dataUrl: string; filename: string; mime: string }) {
      mkdirSync(attachmentsDir, { recursive: true });
      const id = randomUUID();
      const comma = args.dataUrl.indexOf(',');
      const header = args.dataUrl.slice(0, comma);
      const isBase64 = /;base64/i.test(header);
      const payload = args.dataUrl.slice(comma + 1);
      const buf = isBase64
        ? Buffer.from(payload, 'base64')
        : Buffer.from(decodeURIComponent(payload), 'utf8');
      const ext = mimeExt(args.mime);
      const filename = `${id}-${sanitizeName(args.filename) || 'pasted'}.${ext}`;
      const target = join(attachmentsDir, filename);
      writeFileSync(target, buf);
      const now = Date.now();
      db.prepare(
        'INSERT INTO inbox_attachments (id, todo_id, file_path, mime, created_at) VALUES (?, ?, ?, ?, ?)',
      ).run(id, args.todoId, target, args.mime, now);
      return { id, todoId: args.todoId, filePath: target, mime: args.mime, createdAt: now };
    },
  }));

  // ---------------------------------------------------------------------------
  // conversation.* — 管理 AI 自己的会话。
  //
  // 大多数情况下 AI 的 ai.ask 都跑在用户当前所在的会话上（runtime 会隐式
  // 带上），但偶尔 AI 需要开副线程（"让我在草稿线程里捋一下"）、找历史会话
  // （"上次的设计评审我们叫什么"）、或者归档已完成的会话。
  // ---------------------------------------------------------------------------

  reg(defineTool({
    name: 'conversation_list',
    ...wire('conversation_list'),
    description: 'List AI conversations. By default archived threads are hidden. Each row includes the title, timestamps, and an archived flag. Use conversation_history to load the turns of a specific conversation.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, includeArchived: { type: 'boolean', description: 'Include archived conversations (default false)' } },
    output: jsonOutput,
    async execute(args: { includeArchived?: boolean }) {
      const includeArchived = args.includeArchived ?? false;
      const total = conversations.count(includeArchived);
      const list = conversations.list({ includeArchived });
      return { conversations: list, total };
    },
  }));

  reg(defineTool({
    name: 'conversation_create',
    ...wire('conversation_create'),
    description: 'Create a new (empty) AI conversation. Returns the new conversation row (id, title, timestamps). The default title is "新对话 <timestamp>" — the application derives a short title from the first user prompt, or the user can rename it via the UI.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, title: { type: 'string', description: 'Optional explicit title; omit to use the default new-conversation title' } },
    output: jsonOutput,
    async execute(args: { title?: string }) { return { conversation: conversations.create(args.title ? { title: args.title } : undefined) }; },
  }));

  reg(defineTool({
    name: 'conversation_rename',
    ...wire('conversation_rename'),
    description: 'Rename an AI conversation. Throws if the id is unknown or the title is empty.',
    parameters: {
      description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
      id: { type: 'string', required: true, description: 'Conversation id' },
      title: { type: 'string', required: true, description: 'New title' },
    },
    output: jsonOutput,
    async execute(args: { id: string; title: string }) {
      const ok = conversations.rename(args.id, args.title);
      if (!ok) throw new Error(`conversation_rename: ${args.id} not found or archived`);
      return { ok: true };
    },
  }));

  reg(defineTool({
    name: 'conversation_archive',
    ...wire('conversation_archive'),
    description: 'Archive an AI conversation (soft delete). Hidden from the default list. Reversible via conversation_unarchive. The on-disk JSONL log is NOT touched.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, id: { type: 'string', required: true, description: 'Conversation id' } },
    output: jsonOutput,
    async execute(args: { id: string }) { return { ok: conversations.archive(args.id) }; },
  }));

  reg(defineTool({
    name: 'conversation_unarchive',
    ...wire('conversation_unarchive'),
    description: 'Restore an archived conversation so it shows in the default list again.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, id: { type: 'string', required: true, description: 'Conversation id' } },
    output: jsonOutput,
    async execute(args: { id: string }) { return { ok: conversations.unarchive(args.id) }; },
  }));

  reg(defineTool({
    name: 'conversation_delete',
    ...wire('conversation_delete'),
    description: 'Hard delete the DB row of an AI conversation. The on-disk JSONL event log is NOT cleaned up by this (out of scope). Prefer conversation_archive for "I\'m done with this thread" semantics.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, id: { type: 'string', required: true, description: 'Conversation id' } },
    output: jsonOutput,
    async execute(args: { id: string }) { return { ok: conversations.delete(args.id) }; },
  }));

  reg(defineTool({
    name: 'conversation_history',
    ...wire('conversation_history'),
    description: 'Load the persisted turn history of a conversation. Returns the same shape the AIPane uses: { type: "user" | "assistant" | "tool", text?, reasoning?, name?, args?, ok?, data?, error? }. Use this to "remember" what a past conversation discussed.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' }, id: { type: 'string', required: true, description: 'Conversation id' } },
    output: jsonOutput,
    async execute(args: { id: string }) {

      void args.id;
      return {
        turns: [],
        note: 'conversation_history at the tool layer is a stub; the AIPane UI loads the full history for the user when they switch threads. If you need to recall a past conversation, ask the user to open it.',
      };
    },
  }));

  // ---------------------------------------------------------------------------
  // ai.* — 自我探查：检查连通性、发现可用模型、读累计花费。
  // ---------------------------------------------------------------------------

  reg(defineTool({
    name: 'ai_health',
    ...wire('ai_health'),
    description: 'Check the AI provider connection. Returns { ok, mode, latencyMs?, error? }. "shim" mode means offline / no API key — model calls will echo pre-canned answers. Use this before declaring "the API is broken" — it might just be missing credentials.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' } },
    output: jsonOutput,
    async execute() {
      try {
        const s = settings.get();
        const ep = resolveEndpoint(s);
        if (!ep) return { ok: false, mode: 'shim', error: 'no_api_key' };
        if (ep.protocol !== 'openai' || s.provider !== 'ollama') {
          if (!ep.apiKey) return { ok: false, mode: 'shim', error: 'no_api_key' };
        }
        const hc = await healthCheck(ep);
        return { ok: hc.ok, mode: hc.ok ? 'real' : 'shim', latencyMs: hc.latencyMs, error: hc.error };
      } catch (err) {
        return { ok: false, mode: 'shim', error: (err as Error).message };
      }
    },
  }));

  reg(defineTool({
    name: 'ai_models',
    ...wire('ai_models'),
    description: 'List the configured model(s) for the active provider AND that model\'s real input modalities. Returns the list of models the user has enabled (per-provider defaults from settings) plus `canReadImages`. Useful when the user asks "which model are you?", and — importantly — when `read_image` refused because the model is text-only: call this to confirm the actual capability instead of guessing, then tell the user which model to switch to.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' } },
    output: jsonOutput,
    async execute() {
      const s = settings.get();
      // Resolve the capability from the SAME seam `read_image`'s gate uses
      // (`llm.resolveModel` → inputModalities). The settings checkbox only
      // *feeds* that declaration for the hand-written custom route; reading
      // the fact back out of settings would be a second, divergent source of
      // truth — exactly the kind of drift that leaves the AI telling the user
      // "this model can't see images" when it can, or the reverse.
      let inputModalities: string[] = [];
      try {
        const llm = ctx.get('llm') as { resolveModel?: (p: string, m: string) => Promise<{ inputModalities?: readonly string[] }> } | undefined;
        const resolved = await llm?.resolveModel?.(s.provider, s.model);
        if (resolved?.inputModalities) inputModalities = [...resolved.inputModalities];
      } catch (err) {
        // An unconfigured / unknown model is normal, not an error worth
        // failing the introspection call over — report text-only so callers
        // stay fail-closed.
        logger.debug(`ai_models: resolveModel failed: ${(err as Error).message}`);
      }
      return {
        model: s.model,
        provider: s.provider,
        models: [s.model],
        inputModalities,
        canReadImages: inputModalities.includes('image'),
      };
    },
  }));

  reg(defineTool({
    name: 'ai_stats',
    ...wire('ai_stats'),
    description: 'Read the cumulative AI cost from settings (sum of every successful turn\'s costUsd). Useful when the user asks "how much have you spent this month?"',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' } },
    output: jsonOutput,
    async execute() {
      const s = settings.get();
      return { monthlyCostUsd: s.monthlyCostUsd, lastHeartbeatAt: s.lastHeartbeatAt };
    },
  }));

  // ---------------------------------------------------------------------------
  // app_currentContext — "用户现在看的是什么"。
  //
  // renderer 通过 app.focus.set 把当前聚焦的实体（task / document / drawing）
  // 推到 main，这个工具读取那个指针并补全数据，让模型能基于真实信息作答——
  // 比如"重写我正在看的这个任务的进展文档"需要 task id + doc id，本工具一
  // 次性返回。
  //
  // 当没有聚焦时返回 null——别回退到"猜最近的任务"，那样会编造上下文、
  // 把编辑偷偷张冠李戴。如果返回 null，让用户说想做什么，或调 todo_list
  // 找候选。
  // ---------------------------------------------------------------------------

  reg(defineTool({
    name: 'app_currentContext',
    ...wire('app_currentContext'),
    description: 'Read the user\'s current focus (what they have open right now — a task, document, or drawing). Returns the full row(s) so you can act on them with todo_update / content_writeBody / drawing_save etc. without a separate lookup. Returns null when nothing is focused — the user is on the list/stats view, in which case call todo_list to find a candidate. A non-null task focus is the strongest signal for a bare report like "搞定了" / "处理完了": it almost always refers to that task, so prefer it over guessing from keywords — but name the task you claimed in your reply so a wrong guess is obvious.',
    parameters: { description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' } },
    output: jsonOutput,
    async execute() {
      const f = getFocus();
      if (!f) return null;
      if (f.kind === 'task') {
        const t = repo.get(f.todoId as never);
        return { kind: 'task', task: t };
      }
      if (f.kind === 'document') {
        const t = repo.get(f.todoId as never);
        // 文档就是文件（schema v21）—— 没有 DB 行可查，焦点指针里带的
        // 文件名 / 标签就是全部信息，AI 拿它去 content_* / document_write
        // 操作即可。
        return {
          kind: 'document',
          task: t,
          document: {
            fileName: f.documentFileName,
            kind: f.documentKind,
            title: f.documentTitle,
          },
        };
      }
      if (f.kind === 'drawing') {
        const t = repo.get(f.todoId as never);
        const g = drawings.get(f.drawingId as never);
        return { kind: 'drawing', task: t, drawing: g };
      }
      return null;
    },
  }));

  reg(defineTool({
    name: 'ask_user_approval',
    ...wire('ask_user_approval'),
    description: 'Pause the agent loop and ask the user to approve or reject a specific tool call. Returns one of: "allowed-once" | "rejected" | "cancelled" | "unavailable". Use this BEFORE performing an irreversible side effect (deleting a file, sending a message, etc.). The user can always "reject" — the agent loop then aborts the tool call. Auto-cancels after 90s.',
    parameters: {
      description: { type: 'string', description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）' },
      toolName: { type: 'string', required: true, description: 'Name of the tool the agent is about to call (for display in the approval card)' },
      reason: { type: 'string', required: true, description: 'Human-readable explanation of what this tool will do and why the user should approve' },
      preview: { type: 'string', description: 'Optional JSON-stringified preview of the args (shown in the card so the user sees what they\'re approving)' },
    },
    output: jsonOutput,
    async execute(args: { toolName: string; reason: string; preview?: string }, exec: DomainToolExecution) {
      if (typeof args.toolName !== 'string' || !args.toolName) {
        throw new Error('ask_user_approval: toolName is required');
      }
      if (typeof args.reason !== 'string' || !args.reason) {
        throw new Error('ask_user_approval: reason is required');
      }
      const noAnswerer = (): unknown => 'unavailable';
      const result = await ctx.waterfall(
        'approval/request',
        { agent: exec.agent, signal: exec.signal, toolName: args.toolName, reason: args.reason, preview: args.preview },
        noAnswerer,
      );
      return result as 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable';
    },
  }));

  return () => disposers.forEach(d => { try { d(); } catch { /* noop */ } });
}
