import { register, okResult, failResult } from './router';
import type { AIAskReq, AIAskRes, IpcResult } from '../../shared/ipc-schema';
import { observeAiCreatedTasks, notifyAiCreatedTask } from '../notification/ai-created-tasks';
import { AIExecutionRegistry } from '../ai/execution-state';
import type { AIService } from '../ai/types';
import { resolveEndpoint, healthCheck } from '../ai/endpoints';
import { getAIRuntime, peekAIRuntime, answerUserQuestion, answerUserApproval, revokeSessionTool, listSessionGranted, type AIRuntimeDeps } from '../ai/runtime';
import { costForUsage } from '../ai/pricing';
import type { SettingsStore } from '../settings/store';
import { BrowserWindow, dialog } from 'electron';
import { getDrawingCanvasHost } from './drawing-canvas-handlers';
import { logger } from '../logger';
import type { AIStreamEvent } from '../../shared/ai-types';
import type { DataScope } from '../../shared/todo-list-api';
import type { TodoRepo } from '../db/todo-repo';
import type { ConversationRepo } from '../db/conversation-repo';
import type { MarkdownStore } from '../files/markdown';
import type { DrawingStore } from '../files/drawings';
import * as composerInbox from '../ai/composer-inbox';
import type Database from 'better-sqlite3';
import type { TaskMetaStore } from '../files/task-meta';

interface HandlerDeps {
  getMainWindow?: () => BrowserWindow | null;
  aiService: AIService;
  settings: SettingsStore;
  repo: TodoRepo;
  conversations: ConversationRepo;
  md: MarkdownStore;
  drawings: DrawingStore;
  /** Raw better-sqlite3 handle — used by the AI tool surface. 附件记录 v36 起
   *  住在任务的 todo.json 里（mirrors inbox.attach IPC）。 */
  db: Database.Database;
  /** Absolute path to the directory where inbox attachments are copied
   *  on disk; used by the AI tool surface for inbox.attach / attachBlob. */
  attachmentsDir: string;
  /** 任务元数据文件（todo.json）—— 链接 / 附件记录住在里面（v36 起）。 */
  taskMeta: TaskMetaStore;
  /** Root data dir — parent of `.todo-list/`. Used by composer-inbox
   *  cleanup paths (delete / deleteMany / sweep) to wipe the per-conv
   *  AI composer attachments on disk. */
  rootDir: string;
}

let deps: HandlerDeps | null = null;
const executions = new AIExecutionRegistry();

/** Shared request entry for interactive chat and scheduled instructions. */
export let askAi: (req: AIAskReq, execution?: { automation: boolean }) => Promise<IpcResult<AIAskRes>> = async () => failResult('ai_not_ready', 'AI 尚未就绪');

/** L4-H: build the AIRuntimeDeps from the current bound `deps`. Used by
 *  every `ai.*` and `ai.conversation.*` handler that needs the runtime,
 *  so we don't have to spell out the 9-field object literal at every call
 *  site. The runtime is single-instance (see aiService-runtime.ts:runtimePromise)
 *  so the cost of constructing the closure on every call is negligible. */
function buildRuntimeDeps(): AIRuntimeDeps | null {
  if (!deps) return null;
  return {
    getEndpoint: () => resolveEndpoint(deps!.settings.get()),
    repo: deps.repo,
    md: deps.md,
    drawings: deps.drawings,
    conversations: deps.conversations,
    db: deps.db,
    attachmentsDir: deps.attachmentsDir,
    taskMeta: deps.taskMeta,
    settings: deps.settings,
    drawingCanvasHost: getDrawingCanvasHost(),
  };
}

export function registerAiHandlers(aiService: AIService): void {
  register('ai.execution', async (_event, req) => {
    // Context initialization must not hide the authoritative execution state
    // when a model is unconfigured or its session cannot be opened.
    const context = await peekAIRuntime()?.contextUsage?.(req.conversationId).catch(() => undefined);
    return okResult({ ...executions.snapshot(req.conversationId), agentRunning: peekAIRuntime()?.isConversationRunning?.(req.conversationId) ?? false, jobs: peekAIRuntime()?.backgroundJobs?.(req.conversationId) ?? [], context });
  });

  register('ai.health', async () => {
    try {
      if (!deps) return okResult({ ok: false, mode: aiService.health().mode, error: 'not_ready' });
      const s = deps.settings.get();
      const ep = resolveEndpoint(s);
      // Ollama (local) has no API key but is still reachable — treat a resolved
      // endpoint as sufficient. Shim / unconfigured custom → no_api_key.
      if (!ep) return okResult({ ok: false, mode: aiService.health().mode, error: 'no_api_key' });
      if (ep.protocol !== 'openai' || s.provider !== 'ollama') {
        if (!ep.apiKey) return okResult({ ok: false, mode: aiService.health().mode, error: 'no_api_key' });
      }
      const hc = await healthCheck(ep);
      if (hc.ok) deps.settings.recordHeartbeat();
      return okResult({ ok: hc.ok, mode: aiService.health().mode, latencyMs: hc.latencyMs, error: hc.error });
    } catch (err) {
      return failResult('health_failed', (err as Error).message);
    }
  });

  register('ai.models', () => Promise.resolve(okResult({ models: aiService.models() })));

  register('ai.cancel', async (_e, req) => {
    // L2: cancel by conversationId. The runtime aborts the in-flight turn on
    // the cached agent for that conversation; no-op if no agent is alive.
    if (!deps) return failResult('ai_not_ready', 'AI not initialised');
    // STARTUP-AI-ASYNC-002: short-circuit on `peekAIRuntime` instead of
    // calling `getAIRuntime` — cancel during cold-boot would otherwise
    // trigger a second boot path. The renderer UI already blocks cancel
    // while ai.status is loading, so this code path is only reached for
    // a stale renderer / RPC race.
    if (!peekAIRuntime()) return failResult('ai_not_ready', 'AI not initialised');
    if (!req.conversationId) return failResult('no_conversation_id', 'conversationId required');
    if (req.invocationId && !executions.snapshot(req.conversationId).invocations.some(item => item.invocationId === req.invocationId)
      && !peekAIRuntime()?.backgroundJobs?.(req.conversationId).some(job => job.invocationId === req.invocationId && ['running', 'stopping'].includes(job.status))) {
      return okResult({ ok: true }); // A late Stop must not cancel a replacement turn.
    }
    try {
      const runtime = await getAIRuntime(buildRuntimeDeps()!);
      executions.stopping(req.conversationId, req.invocationId);
      if (runtime) await runtime.cancel(req.conversationId, req.invocationId);
      return okResult({ ok: true });
    } catch (err) {
      return failResult('cancel_failed', (err as Error).message);
    }
  });

  // Streaming "ask AI" used by the AIPane submit; main pushes stream events.
  register('ai.steer', async (_event, req) => {
    if (!req || typeof req.prompt !== 'string' || !req.prompt.trim() || req.prompt.length > 1_000_000 || typeof req.conversationId !== 'string' || typeof req.invocationId !== 'string') {
      return failResult('bad_request', '引导消息参数无效');
    }
    if (!deps || !peekAIRuntime()) return failResult('ai_not_ready', 'AI not initialised');
    const conv = deps.conversations.get(req.conversationId);
    if (!conv || conv.archived) return failResult('unknown_conversation', '对话不可用');
    try {
      const accepted = await peekAIRuntime()!.steer(req.conversationId, req.invocationId, req.prompt);
      return okResult({ accepted });
    } catch {
      return failResult('steer_failed', '引导消息未提交，请重试');
    }
  });

  askAi = async (req, execution) => {
    if (req.retryGroupId !== undefined && (typeof req.retryGroupId !== 'string' || !req.retryGroupId || req.retryGroupId.length > 128)) {
      return failResult('bad_request', 'Invalid retry group');
    }
    if (!deps) return failResult('ai_not_ready', 'AI not initialised');
    if (!req.conversationId) {
      return failResult('no_conversation_id', 'conversationId required (call ai.conversation.create first)');
    }
    // Validate the conversation row exists. The DB row is the user-visible
    // truth; if the renderer tries to write to an id without a row, fail
    // loudly rather than silently creating one. Archived conversations are
    // NOT writable (the user can unarchive first).
    const conv = deps.conversations.get(req.conversationId);
    if (!conv) return failResult('unknown_conversation', `no conversation row for ${req.conversationId}`);
    if (conv.archived) return failResult('conversation_archived', `conversation ${req.conversationId} is archived`);

    const s = deps.settings.get();
    const ep = resolveEndpoint(s);
    if (!ep) return failResult('no_api_key', 'Set API key / baseURL in settings first');
    if (ep.protocol !== 'openai' || s.provider !== 'ollama') {
      if (!ep.apiKey) return failResult('no_api_key', 'Set API key in settings first');
    }

    // Use the caller-provided id so the renderer can match streamed token/done
    // events that arrive before this IPC response resolves.
    const invocationId = req.invocationId ?? crypto.randomUUID();

    // Validate intent up-front so a typo from a future caller can't leak
    // into the runtime's envelope encoding (only `'create-task'` flips the
    // wire; anything else — including a bad value — falls back to chat).
    const intent: 'chat' | 'create-task' | undefined =
      req.intent === 'create-task' ? 'create-task'
      : req.intent === 'chat' ? 'chat'
      : undefined;

    const send = (event: AIStreamEvent): void => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('ai:stream', event);
      }
    };
    // Push a coarse-grained data-changed event so the renderer's task list /
    // sidebar / inbox / stats re-fetch after the AI mutates the DB in the main
    // process. The AI tools run on the real repo (deps.repo), so without this
    // the left pane stays stale until the user navigates.
    const broadcastDataChanged = (scope: DataScope): void => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('app:data-changed', { scope });
      }
    };

    send({ type: 'start', invocationId });

    // L4-E: model id for pricing is resolved from the same endpoint the runtime
    // will use; pricing lives in ../ai/pricing.ts and is null for unknown
    // models (costUsd collapses to 0 — never fabricated).
    const pricingModel = ep.model ?? 'deepseek-chat';
    // Narrowed local: the early `if (!deps)` guards above have already proven
    // this is non-null for the rest of the handler, but TS doesn't carry that
    // into nested callbacks. Using a const alias keeps the narrowing local and
    // lets the `case 'done'` branch call `d.settings.addCost(...)` safely.
    const d = deps!;
    const observeCreatedTasks = observeAiCreatedTasks({
      getTask: id => d.repo.get(id),
      onCreated: task => {
        broadcastDataChanged('todos');
        for (const window of BrowserWindow.getAllWindows()) {
          if (!window.isDestroyed()) window.webContents.send('app:todo-created', { id: task.id });
        }
        notifyAiCreatedTask(task, d.getMainWindow ?? (() => null), !!conv.automationId);
      },
    });

    const peeked = peekAIRuntime();
    if (!peeked) return failResult('ai_not_ready', 'AI still booting — try again once the AI panel shows ready');
    const runtime = peeked;

    let costUsd: number;

    const finishExecution = executions.begin(req.conversationId, invocationId);
    broadcastDataChanged('conversations');
    try {
      const turnResult = await runtime.runTurn({
        prompt: req.prompt,
        conversationId: req.conversationId,
        invocationId,
        intent,
        retryGroupId: req.retryGroupId,
        automation: execution?.automation === true && !!conv.automationId,
        onEvent: (e) => {

          send({ type: 'sessionEvent', invocationId, event: e });
          observeCreatedTasks(e);
          if (e?.type === 'tool/call') {
            const d = e.data as { name?: string } | undefined;
            const name = d?.name;
            if (name) {
              const scopes = mutatingScopes(name);
              if (scopes.length > 0) {
                for (const scope of scopes) broadcastDataChanged(scope);
              } else {
                // Unknown successful tool call — broadcast a broad 'todos'
                // signal as a safety net so future tools added without a
                // mutatingScopes() entry still cause the most-critical
                // surfaces (task list / detail header) to refresh. Tools
                // that should ONLY touch content/drawings should declare so
                // explicitly above; this fallback only kicks in for tools
                // the map has never heard of.
                broadcastDataChanged('todos');
              }
            }
          }
        },
      });

      // L4-E：算价格并广播 settings-changed。当 aiService-runtime 不再合成 'done'
      // 事件，价格计算从流事件挪到 runTurn resolve 之后，依赖其返回的
      // tokensIn / tokensOut / content 三个值。
      costUsd = costForUsage(pricingModel, {
        inputTokens: turnResult.tokensIn,
        outputTokens: turnResult.tokensOut,
      });
      if (costUsd > 0) {
        d.settings.addCost(costUsd);
        logger.info(`turn cost: $${costUsd.toFixed(6)} (${turnResult.tokensIn}↑ / ${turnResult.tokensOut}↓ ${pricingModel})`);
        // Notify any open SettingsPane / Statusbar to re-fetch
        // monthlyCostUsd. Without this the UI shows stale cost
        // until the user reopens settings.
        for (const w of BrowserWindow.getAllWindows()) {
          if (!w.isDestroyed()) w.webContents.send('app:settings-changed', {});
        }
      }
      send({ type: 'done', invocationId, content: turnResult.content, costUsd, tokensOut: turnResult.tokensOut, tokensIn: turnResult.tokensIn });
      // Bump updated_at so the sidebar sorts this conversation to the top.
      // Cheap: a single UPDATE; no event broadcasting needed (the renderer
      // can re-list when it next focuses the conversation list).
      deps.conversations.touch(req.conversationId);

      return okResult({ invocationId, costUsd, tokensOut: turnResult.tokensOut, content: turnResult.content });
    } catch (err) {
      const message = (err as Error).message;
      send({ type: 'error', invocationId, message });
      return failResult('invoke_failed', message);
    } finally {
      finishExecution();
      broadcastDataChanged('conversations');
    }
  };
  register('ai.ask', (_e, req) => askAi(req));

  // ----- ai.conversation.* -----

  register('ai.conversation.list', async (_e, req) => {
    if (!deps) return Promise.resolve(failResult('ai_not_ready', 'AI not initialised'));
    try {

      const includeArchived = req?.includeArchived === true;
      const offset = req?.offset ?? 0;
      const total = deps.conversations.count(includeArchived);
      const conversations = deps.conversations.list({
        includeArchived,
        limit: req?.limit,
        offset,
      });
      const remaining = Math.max(0, total - offset - conversations.length);
      return Promise.resolve(okResult({ conversations, total, remaining }));
    } catch (err) {
      return Promise.resolve(failResult('list_failed', (err as Error).message));
    }
  });

  register('ai.conversation.create', async (_e, req) => {
    if (!deps) return failResult('ai_not_ready', 'AI not initialised');
    try {
      if (req?.todoId !== undefined) {
        return okResult({ conversation: deps.conversations.forTodo(req.todoId) });
      }
      const conv = deps.conversations.create({ title: req?.title });
      // 容量上限：创建后立即按 updated_at ASC 删最老的，直到未归档数 ≤ 上限。
      // maxConversations = 0 表示不限，跳过 sweep。sweep 只动 DB 不动 JSONL
      // （纯 DB 操作，不依赖 runtime，避免阻塞 create 路径），但被 sweep
      // 走的会话对应的 AI composer inbox 文件需要按 id 清理。
      const max = deps.settings.get().maxConversations;
      if (max > 0) {
        const sweptIds = deps.conversations.sweep(max);
        if (sweptIds.length > 0) {
          logger.info(`conversation sweep: removed ${sweptIds.length} old row(s) to stay under cap ${max}`);
          // 广播 data-changed 让所有窗口的 AIPane 列表自动刷新
          for (const w of BrowserWindow.getAllWindows()) {
            if (!w.isDestroyed()) w.webContents.send('app:data-changed', { scope: 'conversations' });
          }
          // Composer inbox cleanup：每个被 sweep 的 id 顺序清理。
          // 失败仅 warn —— sweep 的语义本就是「硬删除」，残留孤儿文件
          // 可以下次手动清，不应该阻塞 create 响应。
          for (const id of sweptIds) {
            try {
              await composerInbox.cleanupForConv(deps.rootDir, id);
            } catch (err) {
              console.warn(`[ai.conversation.create] composer inbox cleanup failed for ${id}:`, (err as Error).message);
            }
          }
        }
      }
      return okResult({ conversation: conv });
    } catch (err) {
      return failResult('create_failed', (err as Error).message);
    }
  });

  register('ai.conversation.rename', (_e, req) => {
    if (!deps) return Promise.resolve(failResult('ai_not_ready', 'AI not initialised'));
    if (!req?.id) return Promise.resolve(failResult('no_conversation_id', 'id required'));
    try {
      const ok = deps.conversations.rename(req.id, req.title);
      if (!ok) return Promise.resolve(failResult('not_found', `conversation ${req.id} not found`));
      const conv = deps.conversations.get(req.id)!;
      return Promise.resolve(okResult({ conversation: conv }));
    } catch (err) {
      return Promise.resolve(failResult('rename_failed', (err as Error).message));
    }
  });

  register('ai.conversation.archive', (_e, req) => {
    if (!deps) return Promise.resolve(failResult('ai_not_ready', 'AI not initialised'));
    if (!req?.id) return Promise.resolve(failResult('no_conversation_id', 'id required'));
    try {
      const ok = deps.conversations.archive(req.id);
      return Promise.resolve(okResult({ ok }));
    } catch (err) {
      return Promise.resolve(failResult('archive_failed', (err as Error).message));
    }
  });

  register('ai.conversation.unarchive', (_e, req) => {
    if (!deps) return Promise.resolve(failResult('ai_not_ready', 'AI not initialised'));
    if (!req?.id) return Promise.resolve(failResult('no_conversation_id', 'id required'));
    try {
      const ok = deps.conversations.unarchive(req.id);
      return Promise.resolve(okResult({ ok }));
    } catch (err) {
      return Promise.resolve(failResult('unarchive_failed', (err as Error).message));
    }
  });

  register('ai.conversation.delete', async (_e, req) => {
    if (!deps) return failResult('ai_not_ready', 'AI not initialised');
    if (!req?.id) return failResult('no_conversation_id', 'id required');
    try {
      const deleted = deps.conversations.delete(req.id);
      // Best-effort: dispose the runtime's cached agent for this conversation
      // so we don't keep an idle handle on a deleted row.
      try {
        const runtime = await getAIRuntime(buildRuntimeDeps()!);
        if (runtime) {
          await runtime.disposeConversation(req.id);

          const r = await runtime.removeSession(req.id);
          if (r.removed) logger.info(`conversation delete: also removed JSONL for ${req.id}`);
        }
      } catch (err) {
        // Non-fatal — the agent will be dropped on next dispose() anyway.
        console.warn('[ai.conversation.delete] runtime dispose failed:', (err as Error).message);
      }
      // Composer inbox cleanup: same best-effort policy — failure here
      // must not block the DB delete result the renderer is waiting on.
      try {
        await composerInbox.cleanupForConv(deps.rootDir, req.id);
      } catch (err) {
        console.warn(`[ai.conversation.delete] composer inbox cleanup failed for ${req.id}:`, (err as Error).message);
      }
      return okResult({ deleted });
    } catch (err) {
      return failResult('delete_failed', (err as Error).message);
    }
  });

  // L3-F: themed delete confirmation via dialog.showMessageBox. Replaces
  // the previous window.confirm() which renders an unthemed browser dialog
  // on Win11 — jarring against the rest of the app's chrome. The native
  // dialog inherits the OS theme (light/dark/high-contrast) and uses the
  // platform's standard warning presentation. Buttons are localised and
  // the destructive option is positioned second per platform convention
  // (Windows + macOS show destructive actions on the right).
  register('ai.conversation.confirmDelete', async (_e, req) => {
    try {
      if (!req?.id || !req?.title) return failResult('bad_request', 'id and title required');
      const win = BrowserWindow.getFocusedWindow() ?? undefined;
      const result = await dialog.showMessageBox(win as never, {
        type: 'warning',
        buttons: ['取消', '删除'],
        defaultId: 0,
        cancelId: 0,
        title: '删除对话',
        message: `删除对话"${req.title}"？`,
        detail: '对话本身将从侧栏移除。其 AI 历史日志会保留在本地供后续清理（设置 → 数据目录）。',
        noLink: true,
      });
      return okResult({ confirmed: result.response === 1 });
    } catch (err) {
      return failResult('confirm_failed', (err as Error).message);
    }
  });

  register('ai.permissionPreset.get', async (_e, req) => {
    if (!deps) return failResult('ai_not_ready', 'AI not initialised');
    const rt = peekAIRuntime();
    const catalog = rt?.permissionPresetCatalog() ?? null;
    // 无 conversationId = draft 新对话（行还没建）。只回选项表 + 默认值，
    // 让 UI 能先把选择器渲染出来。见 AIPermissionPresetGetReq 的注释。
    if (!req?.conversationId) {
      return okResult({
        current: null,
        stored: null,
        effective: catalog?.defaultPreset ?? 'auto',
        defaultPreset: catalog?.defaultPreset ?? 'auto',
        options: catalog?.options ?? [],
      });
    }
    const conv = deps.conversations.get(req.conversationId);
    if (!conv) return failResult('unknown_conversation', `no conversation row for ${req.conversationId}`);
    const stored = conv.permissionPreset ?? null;
    const current = rt?.currentPermissionPreset(req.conversationId) ?? null;

    const effective = stored ?? current ?? catalog?.defaultPreset ?? 'auto';
    return okResult({
      current,
      stored,
      effective,
      defaultPreset: catalog?.defaultPreset ?? 'auto',
      options: catalog?.options ?? [],
    });
  });

  register('ai.permissionPreset.set', async (_e, req) => {
    if (!deps) return failResult('ai_not_ready', 'AI not initialised');
    if (!req?.conversationId) return failResult('bad_request', 'conversationId required');
    if (!req?.preset) return failResult('bad_request', 'preset required');
    const conv = deps.conversations.get(req.conversationId);
    if (!conv) return failResult('unknown_conversation', `no conversation row for ${req.conversationId}`);

    const rt = peekAIRuntime();
    const catalog = rt?.permissionPresetCatalog() ?? null;
    if (catalog && !catalog.options.some((o) => o.value === req.preset)) {
      return failResult('unknown_preset', `unknown preset "${req.preset}"`);
    }
    // 先落库（用户意图），再推给 live session（运行时真相）。顺序很重要：
    // 即便 apply 失败（会话还没建），意图也已经存下来了，首轮会补上。
    const stored = deps.conversations.setPermissionPreset(req.conversationId, req.preset);
    if (!stored) return failResult('set_failed', 'conversation row not updated');
    const applied = rt?.applyPermissionPreset(req.conversationId, req.preset) ?? false;
    return okResult({ stored: req.preset, applied });
  });

  register('ai.permissionPreset.confirm', async (_e, req) => {
    try {
      if (!req?.preset) return failResult('bad_request', 'preset required');
      const win = BrowserWindow.getFocusedWindow() ?? undefined;
      const result = await dialog.showMessageBox(win as never, {
        type: 'warning',
        buttons: ['取消', '仍然切换'],
        defaultId: 0,
        cancelId: 0,
        title: '切换到完全访问',
        message: '允许 AI 无审批执行任意命令？',
        detail:
          '「完全访问」会关闭沙箱并把审批策略设为 never —— AI 可以在本机任意路径'
          + '读写文件、执行任意命令，且不再逐次征求你的同意。\n\n'
          + '仅在明确知道自己在做什么时使用。切换回其他预设即可恢复审批。',
        noLink: true,
      });
      return okResult({ confirmed: result.response === 1 });
    } catch (err) {
      return failResult('confirm_failed', (err as Error).message);
    }
  });

  // 批量硬删：删多行 DB + 各自 JSONL 日志（沿用 L3-G 模式）。
  // 与 ai.conversation.delete 不同的点：
  //   1) DB 走单条 IN(...) SQL，事务原子；
  //   2) JSONL 清理是顺序 await 多个 disposeConversation/removeSession，
  //      任何一个失败只 warn 不中断其余（部分清理也优于整批回滚）。
  // 上限 200：超过会 fail('too_many')，避免一次发起的 IPC 太大撑爆内存
  // 或锁太久 DB。
  register('ai.conversation.deleteMany', async (_e, req) => {
    if (!deps) return failResult('ai_not_ready', 'AI not initialised');
    if (!Array.isArray(req?.ids) || req.ids.length === 0) {
      return failResult('bad_request', 'ids required');
    }
    if (req.ids.length > 200) {
      return failResult('too_many', 'cannot delete more than 200 at once');
    }
    try {
      const deleted = deps.conversations.deleteMany(req.ids);
      // JSONL 清理：参考 ai.conversation.delete 的 L3-G 模式。
      // 整体 wrap 在 try 里，runtime 不可用或 per-id 失败都不影响 DB 删除。
      try {
        const runtime = await getAIRuntime(buildRuntimeDeps()!);
        if (runtime) {
          for (const id of req.ids) {
            try {
              await runtime.disposeConversation(id);
              await runtime.removeSession(id);
            } catch (e) {
              console.warn(`[ai.conversation.deleteMany] JSONL cleanup failed for ${id}:`, (e as Error).message);
            }
          }
        }
      } catch (e) {
        console.warn('[ai.conversation.deleteMany] runtime unavailable:', (e as Error).message);
      }
      // Composer inbox cleanup — per-id, best-effort. 失败的 id 不影响
      // 整体成功响应（DB 已删，用户看不到半清理状态）。
      for (const id of req.ids) {
        try {
          await composerInbox.cleanupForConv(deps.rootDir, id);
        } catch (e) {
          console.warn(`[ai.conversation.deleteMany] composer inbox cleanup failed for ${id}:`, (e as Error).message);
        }
      }
      // 广播让所有窗口的列表自动刷新（与 ai.ask 的 broadcastDataChanged 行为一致）
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('app:data-changed', { scope: 'conversations' });
      }
      return okResult({ deleted });
    } catch (err) {
      return failResult('delete_many_failed', (err as Error).message);
    }
  });

  // 批量删除的主题化 confirm：与 ai.conversation.confirmDelete 同一模式，
  // 但 message 用 count、detail 里塞前 3 个 titles 作为示例。
  register('ai.conversation.confirmDeleteMany', async (_e, req) => {
    try {
      const count = typeof req?.count === 'number' && req.count > 0 ? req.count : 0;
      if (count === 0) return failResult('bad_request', 'count required');
      const titles = Array.isArray(req?.titles)
        ? req.titles.filter((t): t is string => typeof t === 'string' && t.length > 0)
        : [];
      const preview = titles.length > 0
        ? `（含：${titles.slice(0, 3).map((t) => `"${t}"`).join('、')}${titles.length > 3 ? ' 等' : ''}）`
        : '';
      const win = BrowserWindow.getFocusedWindow() ?? undefined;
      const result = await dialog.showMessageBox(win as never, {
        type: 'warning',
        buttons: ['取消', '删除'],
        defaultId: 0,
        cancelId: 0,
        title: '批量删除对话',
        message: `删除选中的 ${count} 条对话？`,
        detail: `将被永久移除${preview}。其 AI 历史日志会一并清理。`,
        noLink: true,
      });
      return okResult({ confirmed: result.response === 1 });
    } catch (err) {
      return failResult('confirm_failed', (err as Error).message);
    }
  });

  register('ai.conversation.history', async (_e, req) => {
    if (!deps) return failResult('ai_not_ready', 'AI not initialised');
    if (!req?.id) return failResult('no_conversation_id', 'id required');
    // STARTUP-AI-ASYNC-002 — synchronously peek; do NOT trigger a fresh
    // boot from this handler. AIPane gates its history effect on
    // ai.status === 'ready', so we shouldn't normally get here during
    // cold-boot, but a stale StrictMode-double effect could fire this
    // once. Return `ai_not_ready` rather than empty turns so the
    // renderer's effect re-runs once ready flips true (empty turns
    // would silently become "loaded").
    const peeked = peekAIRuntime();
    if (!peeked) return failResult('ai_not_ready', 'AI still booting');
    const runtime = peeked;
    try {
      const turns = await runtime.loadHistory({ conversationId: req.id });
      return okResult({ turns });
    } catch (err) {
      return failResult('history_failed', (err as Error).message);
    }
  });

  register('ai.userQuestion.answer', (_e, req) => {
    const reqId = req?.reqId;
    const answers = req?.answers;
    if (typeof reqId !== 'string' || !reqId) {
      return failResult('bad_request', 'reqId required');
    }
    if (!Array.isArray(answers) || answers.length === 0) {
      return failResult('bad_request', 'answers must be a non-empty array');
    }
    for (const a of answers) {
      if (typeof a?.id !== 'string' || !a.id) {
        return failResult('bad_request', 'every answer needs an id');
      }
      if (!Array.isArray(a.selected)) {
        return failResult('bad_request', 'answer.selected must be an array of labels');
      }
    }
    const ok = answerUserQuestion(reqId, answers);
    if (!ok) {
      // The pending entry is gone (timeout, already-answered, runtime
      // torn down). The renderer will display "已超时" via the
      // ai:user-question-timeout event, so we just acknowledge here.
      return okResult({ ok: true });
    }
    return okResult({ ok: true });
  });

  register('ai.userApproval.answer', (_e, req) => {
    const reqId = req?.reqId;
    const decision = req?.decision;
    if (typeof reqId !== 'string' || !reqId) {
      return failResult('bad_request', 'reqId required');
    }
    if (decision !== 'allow-once' && decision !== 'reject') {
      return failResult('bad_request', "decision must be 'allow-once' or 'reject'");
    }
    const ok = answerUserApproval(reqId, decision);
    if (!ok) return okResult({ ok: true });
    return okResult({ ok: true });
  });

  // Tag-input popover uses this as a fire-and-forget hint. STRICTLY advisory:
  // every failure path collapses to `{tags: []}` so the renderer's popover
  // never blocks on the AI. The renderer drops the response if the user closes
  // the popover or switches tasks before it lands (request id), so we don't
  // need an explicit cancellation channel here.
  const SUGGEST_TIMEOUT_MS = 5_000;
  const SUGGEST_DEFAULT_LIMIT = 4;
  const SUGGEST_MAX_LIMIT = 8;

  function clampSuggestLimit(req: unknown): number {
    if (typeof req !== 'number' || !Number.isFinite(req)) return SUGGEST_DEFAULT_LIMIT;
    const n = Math.floor(req);
    if (n <= 0) return SUGGEST_DEFAULT_LIMIT;
    return Math.min(n, SUGGEST_MAX_LIMIT);
  }

  function normalizeSuggestedTags(raw: unknown, existing: Set<string>, limit: number): string[] {
    if (!Array.isArray(raw)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      // 中文标签 toLowerCase 是 no-op;历史英文标签仍然被规范成小写比较,
      // 同一个中/英 tag 在大小写无关维度上重复返回会被 seen 去重。
      const norm = item.trim().replace(/^#/, '').toLowerCase();
      if (!norm) continue;
      if (seen.has(norm)) continue;
      if (existing.has(norm)) continue;
      seen.add(norm);
      out.push(norm);
      if (out.length >= limit) break;
    }
    return out;
  }

  /** Pull a JSON array out of the model's text. Most models return clean JSON
   *  for a strong prompt, but a defensive `[…]` extraction fallback handles
   *  cases where the model wraps its answer in a markdown fence or appends a
   *  one-line rationale after the array. */
  function parseTagsFromText(text: string): unknown {
    const trimmed = text.trim();
    if (!trimmed) return null;
    try { return JSON.parse(trimmed); } catch { /* fall through */ }
    const m = trimmed.match(/\[[^[\]]*\]/);
    if (!m) return null;
    try { return JSON.parse(m[0]); } catch { return null; }
  }

  /** One-shot non-streaming chat completion across the three protocols the
   *  app supports (openai / openresponses / anthropic). Returns the raw text
   *  of the model's first message, or null on any structural problem —
   *  callers treat null and `[]` the same way (advisory, no error path). */
  async function callNonStreamingChat(
    ep: { protocol: 'openai' | 'openresponses' | 'anthropic'; baseUrl: string; apiKey: string; model: string },
    systemMsg: string,
    userMsg: string,
    signal: AbortSignal,
  ): Promise<string | null> {
    const baseUrl = ep.baseUrl.replace(/\/+$/, '');
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    let url: string;
    let body: unknown;

    if (ep.protocol === 'anthropic') {
      url = `${baseUrl}/v1/messages`;
      headers['x-api-key'] = ep.apiKey;
      headers['anthropic-version'] = '2023-06-01';
      body = {
        model: ep.model,
        max_tokens: 256,
        system: systemMsg,
        messages: [{ role: 'user', content: userMsg }],
      };
    } else if (ep.protocol === 'openresponses') {
      url = `${baseUrl}/responses`;
      if (ep.apiKey) headers.Authorization = `Bearer ${ep.apiKey}`;
      body = {
        model: ep.model,
        input: `${systemMsg}\n\n${userMsg}`,
        max_output_tokens: 256,
        stream: false,
      };
    } else {
      url = `${baseUrl}/chat/completions`;
      if (ep.apiKey) headers.Authorization = `Bearer ${ep.apiKey}`;
      body = {
        model: ep.model,
        stream: false,
        messages: [
          { role: 'system', content: systemMsg },
          { role: 'user', content: userMsg },
        ],
      };
    }

    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
    if (!res.ok) {
      logger.warn(`suggestTags: HTTP ${res.status} from ${url}`);
      return null;
    }
    const data = (await res.json()) as unknown;

    if (ep.protocol === 'anthropic') {
      const content = (data as { content?: Array<{ type: string; text?: string }> }).content;
      if (!Array.isArray(content)) return null;
      const text = content.find((b) => b?.type === 'text' && typeof b.text === 'string')?.text;
      return typeof text === 'string' ? text : null;
    }
    if (ep.protocol === 'openresponses') {
      const output = (data as { output?: Array<{ content?: Array<{ type: string; text?: string }> }> }).output;
      if (!Array.isArray(output)) return null;
      for (const item of output) {
        const parts = item?.content;
        if (Array.isArray(parts)) {
          const text = parts.find((p) => p?.type === 'output_text' && typeof p.text === 'string')?.text;
          if (typeof text === 'string') return text;
        }
      }
      return null;
    }
    // openai (DeepSeek, OpenAI, Ollama, anything OpenAI-compatible)
    const choice = (data as { choices?: Array<{ message?: { content?: unknown } }> }).choices?.[0];
    const content = choice?.message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      const parts: string[] = [];
      for (const part of content) {
        if (part && typeof part === 'object' && (part as { type?: string }).type === 'text') {
          const t = (part as { text?: string }).text;
          if (typeof t === 'string') parts.push(t);
        }
      }
      if (parts.length > 0) return parts.join('\n');
    }
    return null;
  }

  register('ai.suggestTags', async (_e, req) => {
    // Missing context / unconfigured endpoint → silent empty. The popover's
    // AI section is rendered as "no recs" in that case, which is fine and
    // avoids polluting the log on every popover open.
    const title = typeof req?.title === 'string' ? req.title.trim() : '';
    if (!title) return okResult({ tags: [] });
    if (!deps) return okResult({ tags: [] });
    const ep = resolveEndpoint(deps.settings.get());
    if (!ep) return okResult({ tags: [] });

    const limit = clampSuggestLimit(req?.limit);
    const existing = new Set<string>();
    if (Array.isArray(req?.existingTags)) {
      for (const t of req.existingTags) {
        if (typeof t === 'string' && t.trim()) {
          existing.add(t.trim().replace(/^#/, '').toLowerCase());
        }
      }
    }

    const systemMsg =
      '你是一个中文个人 todo 列表的标签推荐助手。' +
      '只返回一个 JSON 数组,内容是简短的中文标签(2~6 个汉字或常见短词,如"工作"/"家庭"/"紧急")。' +
      '不要使用英文单词、不要 markdown、不要解释、不要标点。';
    const bodyChunk =
      typeof req?.body === 'string' && req.body.trim().length > 0
        ? `\n正文: ${req.body.trim().slice(0, 1200)}`
        : '';
    const userMsg =
      `标题: ${title}${bodyChunk}\n\n` +
      `最多推荐 ${limit} 个标签。已存在的标签(避开): ${Array.from(existing).join(', ') || '(无)'}。` +
      `只返回 JSON 数组,例如 ["工作","紧急"]。`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SUGGEST_TIMEOUT_MS);
    try {
      const text = await callNonStreamingChat(ep, systemMsg, userMsg, controller.signal);
      if (!text) return okResult({ tags: [] });
      const parsed = parseTagsFromText(text);
      const tags = normalizeSuggestedTags(parsed, existing, limit);
      return okResult({ tags });
    } catch (err) {
      logger.warn(`suggestTags: ${(err as Error).message}`);
      return okResult({ tags: [] });
    } finally {
      clearTimeout(timer);
    }
  });

  // ===== OPENSPEC §ai-assistant Persistent and session tool grants =====
  //
  // 4 个新通道：
  //   - ai.userApproval.grantAlways({ reqId, toolName })
  //       把工具加进 settings.aiGrantedTools（持久化）并 resolve 当前 waterfall
  //       为 'allowed-once'，用户不再被问。渲染端的"始终允许此工具"按钮触发。
  //   - ai.userApproval.grantSession({ reqId, toolName, conversationId })
  //       写入 sessionGrantsByConv（内存态）并 resolve 当前 waterfall。会话
  //       结束 / disposeConversation 时随清空。渲染端的"本次会话允许"按钮触发。
  //   - ai.tools.listGranted({ conversationId })
  //       返回 always + 当前会话 session 的工具列表，settings UI 用它做
  //       "AI 工具授权"页。
  //   - ai.tools.revoke({ toolName, scope, conversationId? })
  //       从 settings 或 session Map 删一条授权；下一次同工具的 approval
  //       请求会重新落到 PendingApprovalCard。
  // Keep old IPC names fail-closed for stale renderer instances.
  register('ai.userApproval.grantAlways', async () => failResult('tool_grants_disabled', '不再支持按工具名授权，请审批本次操作。'));
  register('ai.userApproval.grantSession', async () => failResult('tool_grants_disabled', '不再支持按工具名授权，请审批本次操作。'));

  register('ai.tools.listGranted', async (_e, req: { conversationId?: string }) => {
    if (!deps) return failResult('ai_not_ready', 'AI not initialised');
    const settings = deps.settings.get();
    const always = Object.entries(settings.aiGrantedTools)
      .filter(([, scope]) => scope === 'always')
      .map(([toolName]) => toolName);
    const session = req?.conversationId ? listSessionGranted(req.conversationId) : [];
    return okResult({ always, session });
  });

  register('ai.tools.revoke', async (_e, req: { toolName: string; scope: 'always' | 'session'; conversationId?: string }) => {
    if (!deps) return failResult('ai_not_ready', 'AI not initialised');
    if (!req?.toolName) return failResult('bad_request', 'toolName is required');
    if (req.scope === 'always') {
      const prev = deps.settings.get().aiGrantedTools;
      if (prev[req.toolName] !== 'always') {
        return okResult({ ok: true, revoked: false, scope: 'always' });
      }
      // 不修改其他字段；spread + delete 保持其它工具的授权不变
      const next = { ...prev };
      delete next[req.toolName];
      deps.settings.patch({ aiGrantedTools: next });
      return okResult({ ok: true, revoked: true, scope: 'always' });
    }
    if (req.scope === 'session') {
      if (!req.conversationId) {
        return failResult('bad_request', 'conversationId is required for scope=session');
      }
      const revoked = revokeSessionTool(req.conversationId, req.toolName);
      return okResult({ ok: true, revoked, scope: 'session' });
    }
    return failResult('bad_request', `unknown scope ${String(req?.scope)}`);
  });
}

export function bindAiDeps(d: HandlerDeps): void {
  deps = d;
}

export type { HandlerDeps };

export function mutatingScopes(name: string): DataScope[] {
  switch (name) {
    case 'todo_create':
    case 'todo_update':
    case 'todo_delete':
    case 'todo_restore':
    case 'todo_batchUpdate':
    case 'todo_planForToday':
    case 'todo_unplan':
      return ['todos'];
    case 'content_writeBody':
    case 'content_restoreVersion':
      return ['content'];
    case 'drawing_save':
    case 'drawing_delete':
    case 'drawing_setThumb':
    case 'drawing_draw':
      // 见上面的注释：绘图的文件集合影响 tab 列表（content），场景本身
      // 影响列表和打开中的画布（drawings）。
      return ['drawings', 'content'];
    case 'conversation_create':
    case 'conversation_rename':
    case 'conversation_archive':
    case 'conversation_unarchive':
    case 'conversation_delete':
      return ['conversations'];

    case 'write':
    case 'edit':
    case 'bash':
    case 'pwsh':
    case 'grep':
    case 'glob':
    case 'read':
    case 'read_image':
      return [];
    default:
      return [];
  }
}
