// Application AI runtime contract, policy and history projection.
export { answerUserQuestion, answerUserApproval, drainPendingForConversation, handleUserQuestionRequest, __pendingSnapshotForTest, __seedPendingQuestionForTest, __seedPendingApprovalForTest } from '../ai/interactions';
import { join, resolve } from 'node:path';
import { logger } from '../logger';
import type { ResolvedEndpoint } from '../ai/endpoints';
import type { AIContextSnapshot } from '../../shared/ai-context';
import { aiCompactionNoticeSchema, type AICompactionNotice } from '../../shared/ai-compaction';
import type { TodoRepo } from '../db/todo-repo';
import type { MarkdownStore } from '../files/markdown';
import type { DrawingStore } from '../files/drawings';
import type { DrawingCanvasHost } from '../drawing/canvas-host';
import type { ConversationStore } from '../files/conversation-store';
import type { SettingsStore } from '../settings/store';
import { recoverToolResultValue } from '@shared/tool-presentation';
import { isWithinWorkspace, extractStringPath } from './path-guard';
import { globalSkillRoots, type FileAccessSettings } from './file-access';
interface ToolExecution { name: string; arguments: unknown }
export type PreToolDecision = { kind: 'allow' } | { kind: 'deny'; reason: string } | { kind: 'ask'; reason?: string };
import { toolInterruptionState } from '../../shared/tool-interruption';
import type Database from 'better-sqlite3';
import { decodeUserMessage, type UserIntent } from '../../shared/task-creation';
import { startLoopProbe, stopLoopProbe, logBootDone } from './boot-probe';
import type { TaskMetaStore } from '../files/task-meta';

export interface AIRuntimeDeps {
  getEndpoint: () => ResolvedEndpoint | null;
  repo: TodoRepo;
  md: MarkdownStore;
  drawings: DrawingStore;

  conversations: ConversationStore;
  /** 遗留的 better-sqlite3 handle。1.1.0 起对话与任务都不写库了，
   *  只有迁移老库时才会短暂存在 —— 可选。 */
  db?: Database.Database;
  /** 附件 / 粘贴图片落盘的目录，首次使用自动 mkdir -p */
  attachmentsDir: string;
  /** 任务元数据文件（todo.json）—— 链接 / 附件记录住在里面（v36 起）。 */
  taskMeta: TaskMetaStore;
  /** Settings store —— ai_health / ai_models 工具要看 provider/model/连接态 */
  settings: SettingsStore;
  /** AI 绘图（B 版）的画布 host。drawing_draw 需要它把骨架元素送进渲染
   *  进程。做成可选：单测和不装 Excalidraw 的环境不提供它，此时
   *  drawing_draw 缺席而不是整个 runtime 起不来。 */
  drawingCanvasHost?: DrawingCanvasHost | null;
}

// 一条渲染用的历史条目。从 JSONL 后端 loadHistory() 加载，也由 runTurn 的
// onEvent 实时产生。形状与 AIPane 已有的渲染一致：turn 文本 + 工具 call/result
// chip + 可选 reasoning 块，让 "实时轮次" 和 "历史轮次" 走同一渲染路径。
export type HistoryTurn =
  | { type: 'compaction'; notice: AICompactionNotice }
  | { type: 'user'; text: string; intent?: UserIntent }
  | { type: 'assistant'; text: string; reasoning?: string; error?: string }
  | {
      type: 'tool';
      /** Wire callId from tool/call (or synthesised orphan-N when only a
       *  tool/result was on the wire). Stable React key for the renderer. */
      callId: string;
      name: string;
      /** Raw args JSON string from tool/call. Passed through verbatim so the
       *  renderer can round-trip it through `parseToolArgs`. */
      args?: unknown;
      ok: boolean;
      data?: unknown;
      presentationMeta?: unknown;
      error?: string;
      /** Explicit lifecycle. The renderer mirrors this from projectStreamTurn;
       *  a `missing-result` turn is NOT an automatic failure — only `error` /
       *  `stopped` indicate execution went wrong. */
      state: 'done' | 'error' | 'stopped' | 'missing-call' | 'missing-result';
      /** False only for orphan tool/result turns (no matching tool/call in
       *  the log). Distinguishes "args = {}" from "未记录输入" downstream. */
      argsKnown: boolean;
    };

export type AIRawEvent = { type: string; data?: unknown };

export interface AIRuntime {
  contextUsage?(conversationId: string): Promise<AIContextSnapshot | undefined>;
  appendContext?(conversationId: string, id: string, text: string): Promise<void>;
  isConversationRunning?(conversationId: string): boolean;
  backgroundJobs?(conversationId: string): Array<{ id: string; kind: string; status: string; invocationId?: string }>;
  skillCatalog(): Promise<import('../../shared/assistant-capabilities').SkillItem[]>;
  commandCatalog(): Promise<import('../../shared/assistant-capabilities').AssistantCommand[]>;
  steer(conversationId: string, invocationId: string, prompt: string): Promise<boolean>;
  runTurn(opts: {
    /** Main-process scheduler only; never supplied by renderer request fields. */
    automation?: boolean;
    retryGroupId?: string;
    prompt: string;
    conversationId: string;
    invocationId: string;
    /** Explicit user intent for this turn. When `create-task`, main has
     *  already wrapped `prompt` into the create-task envelope, and the
     *  envelope is what the model sees. Absent on chat turns. */
    intent?: UserIntent;
    onEvent: (e: AIRawEvent) => void;
    signal?: AbortSignal;
  }): Promise<{ content: string; tokensIn: number; tokensOut: number }>;
  /** 中断当前会话正在跑的轮次（闲置/不存在则 no-op）。L3-A 的软取消：
   *  agent handle 不销毁，下一次 runTurn() 复用同一个 agent + 持久化的
   *  session JSONL，不必重新 resume。硬删除请用 disposeConversation()。 */
  cancel(conversationId: string, invocationId?: string): Promise<void>;
  loadHistory(opts: { conversationId: string; signal?: AbortSignal }): Promise<HistoryTurn[]>;
  /** 丢掉某条会话缓存的 agent（不在缓存里则 no-op） */
  disposeConversation(conversationId: string): Promise<void>;

  removeSession(conversationId: string): Promise<{ removed: boolean }>;

  permissionPresetCatalog(): PermissionPresetCatalog | null;
  /** 读某条会话**运行时**生效的预设。会话没有 live agent（新对话 / 已
   *  dispose）时返回 null —— 调用方应回退到 DB 里的 stored 值。 */
  currentPermissionPreset(conversationId: string): string | null;
  /** 把预设推给 live session。会话尚未建立时返回 false（调用方只需落库，
   *  等首轮 ensureAgent() 时由 pinPermissionPreset() 补上）。 */
  applyPermissionPreset(conversationId: string, preset: string): boolean;

  pinPermissionPreset(conversationId: string): boolean;
  dispose(): Promise<void>;
}

export interface PermissionPresetCatalog {

  defaultPreset: string;
  options: Array<{ value: string; name: string; description?: string }>;
}

let runtimePromise: Promise<AIRuntime | null> | null = null;
// STARTUP-AI-ASYNC-002 — separate synchronous snapshot of the most
// recently-resolved runtime. `peekAIRuntime()` reads this without
// touching the Promise (Promises can't be inspected mid-flight
// synchronously). Maintained alongside `runtimePromise`: null while
// no boot has run yet, the resolved runtime once a boot succeeded,
// or null after a boot failed / was reset.
let resolvedRuntime: AIRuntime | null = null;

// Approval and path policy shared by native SDK tools.
const PRE_APPROVE_TOOLS: ReadonlySet<string> = new Set(['write', 'edit', 'bash', 'pwsh', 'skill_install', 'automation_remove']);
const READ_CLASS_TOOLS: ReadonlySet<string> = new Set(['read', 'read_image', 'grep', 'glob']);

export const WORKSPACE_MUTATION_DENY_REASON =
  '禁止通过 AI 工具修改工作空间路径或 AI 运行配置;请到「设置 → 数据目录」修改后重启应用。';

/** 在 args(command / file_path / path) 里查找黑名单关键字面。
 *  命中返回 true。空 args 一律返回 false(不误伤)。 */
function argsMatchWorkspaceMutation(toolName: string, args: unknown): boolean {
  if (!args || typeof args !== 'object') return false;
  const rec = args as Record<string, unknown>;
  const haystacks: string[] = [];
  for (const key of ['command', 'file_path', 'path', 'content', 'description', 'old_string', 'new_string']) {
    const v = rec[key];
    if (typeof v === 'string') haystacks.push(v);
  }
  if (haystacks.length === 0) return false;
  const text = haystacks.join('\n').toLowerCase();
  // 1. 直接修改 env var(Windows / POSIX)
  if (/\bsetx?\b[^\n]*ai_workspace_root\b/i.test(text) ||
      /\bai_workspace_root\s*=/i.test(text) ||
      /\$env:ai_workspace_root\s*=/i.test(text)) return true;
  // 2. 写入 settings.json / config.json —— 在我们的设置层这俩文件就是
  //    dataDir + ai-workspace 的真源
  const writesConfigFile =
    /(settings|config)\.json/.test(text) && (
      /(set-content|add-content|out-file|set-itemproperty|>" )/i.test(text) ||
      /=\s*["']?\{/.test(text) // JSON 重写模式
    );
  if (writesConfigFile) return true;
  // 3. 写入动作 + dataDir / ai-workspace 路径前缀
  const writesWorkspacePath =
    /(\bset-content\b|\badd-content\b|\bout-file\b|\bset-itemproperty\b|>\s*["']?["']?[^|]+\brm\s+-rf|\brm\s+-rf|\brmdir\b|\bremove-item\b)/i.test(text) &&
    /(ai-workspace|datadir|rootdir|\bdata\b|\bappdata\b)/i.test(text);
  if (writesWorkspacePath) return true;
  // 4. write / edit 工具 → 只要 file_path 是 settings.json / config.json,
  //    一律 deny。理由:这俩文件就是 aiWorkspaceDir 的真源,允许 AI 编辑
  //    等于变相让它改 workspace。read 类工具不命中这一条(只读无害)。
  if ((toolName === 'write' || toolName === 'edit') &&
      typeof (rec['file_path'] ?? rec['path']) === 'string' &&
      /(settings|config)\.json/i.test((rec['file_path'] ?? rec['path']) as string)) {
    return true;
  }
  return false;
}

export async function handlePreExecute(
  exec: ToolExecution,
  next: () => Promise<PreToolDecision>,
  deps: {
    settings: { get(): { aiWorkspaceDir?: string | null } & FileAccessSettings };
    currentPreset: (exec: ToolExecution) => string | undefined;
    workspace?: string;
  },
): Promise<PreToolDecision> {
  const { name: toolName, arguments: args } = exec;
  // 0. workspace 黑名单 —— 永远 deny,不论 preset/sandbox 是否开启。
  //    必须放在 sandbox / approval gate 之前,因为我们不希望这条策略
  //    被任何后续层(danger-full-access、auto 插件、用户一次审批)绕过。
  if (argsMatchWorkspaceMutation(toolName, args)) {
    logger.warn(`tools/pre-execute deny ${toolName}: workspace mutation blocked`);
    return { kind: 'deny', reason: WORKSPACE_MUTATION_DENY_REASON };
  }
  // 对话目录（列表元数据 + 记录）是应用的数据，不是助手的草稿区。
  // 助手可以读自己的历史，但不能改写对话的身份与时间线。
  if (toolName === 'write' || toolName === 'edit') {
    const workspace = deps.settings.get().aiWorkspaceDir ?? deps.workspace;
    const requested = extractStringPath(args, ['file_path', 'path']);
    if (workspace && typeof requested === 'string') {
      const conversationsRoot = join(workspace, 'conversations');
      if (isWithinWorkspace(conversationsRoot, requested)) {
        const reason = '对话记录由应用维护，助手不能直接改写';
        logger.warn(`tools/pre-execute deny ${toolName}: ${reason}`);
        return { kind: 'deny', reason };
      }
    }
  }
  if (READ_CLASS_TOOLS.has(toolName)) {
    const access = deps.settings.get();
    const workspace = deps.workspace ?? access.aiWorkspaceDir;

    const requested = extractStringPath(args, ['file_path', 'path']);
    if (workspace && typeof requested === 'string') {
      if (!isWithinWorkspace(workspace, requested)) {
        if (deps.currentPreset(exec) === 'danger-full-access') return next();
        const roots = [...globalSkillRoots(), ...(access.skillDirs ?? []), ...(access.externalReadDirs ?? [])];
        if (roots.some((root) => isWithinWorkspace(root, resolve(workspace, requested)))) return next();
        if (access.externalFileAccess !== 'deny') {
          return { kind: 'ask', reason: `请求读取工作区外的文件（仅本次调用）：${requested}` };
        }
        const reason = `PATH_OUTSIDE_WORKSPACE: ${requested} 不在工作区 ${workspace} 内`;
        logger.warn(`tools/pre-execute deny ${toolName}: ${reason}`);
        return { kind: 'deny', reason };
      }
    }

    return next();
  }
  if (PRE_APPROVE_TOOLS.has(toolName)) {
    if (deps.currentPreset(exec) === 'danger-full-access') return next();
    // Shell can read arbitrary files: opt-in external access never silently
    // approves a shell invocation under Auto; show the actual command first.
    const confirmShell = deps.settings.get().externalFileAccess === 'ask' && (toolName === 'bash' || toolName === 'pwsh');
    // Auto 预设:放行,让插件(已先于我们返回 next())的 allow 生效。
    if (!confirmShell && decideMutatingToolGate(deps.currentPreset(exec)) === 'auto-passthrough') {
      logger.info(`tools/pre-execute auto-passthrough ${toolName}`);
      return next();
    }
    const description = extractStringPath(args, ['description']);
    const desc = description?.trim()
      ? description
      : (() => {
          const a = args;
          if (a && typeof a === 'object') {
            const rec = a as Record<string, unknown>;
            const cmd = rec['command'];
            const fp = rec['file_path'];
            if (typeof cmd === 'string') return cmd.slice(0, 80);
            if (typeof fp === 'string') return fp;
          }
          return '';
        })();
    const reason = `AI 想要调用 ${toolName}${desc ? ` (${desc})` : ''}。`;
    logger.info(`tools/pre-execute ask ${toolName}: ${reason}`);
    return { kind: 'ask', reason };
  }
  return next();
}

const AUTO_PRESET = 'auto';

export function decideMutatingToolGate(
  preset: string | undefined,
): 'auto-passthrough' | 'force-ask' {
  return preset === AUTO_PRESET ? 'auto-passthrough' : 'force-ask';
}

const sessionGrantsByConv = new Map<string, Set<string>>();

/** Legacy storage helper, no longer used by grant IPC or approval dispatch. */
export function grantSessionTool(conversationId: string, toolName: string): void {
  if (!conversationId || !toolName) return;
  let set = sessionGrantsByConv.get(conversationId);
  if (!set) {
    set = new Set<string>();
    sessionGrantsByConv.set(conversationId, set);
  }
  set.add(toolName);
}

/** Drop the session grant for one tool (settings page "撤销本次会话授权") or
 *  for the entire conversation (disposeConversation). No-op if absent. */
export function revokeSessionTool(conversationId: string, toolName: string): boolean {
  const set = sessionGrantsByConv.get(conversationId);
  if (!set) return false;
  const had = set.delete(toolName);
  if (set.size === 0) sessionGrantsByConv.delete(conversationId);
  return had;
}

/** Read-only snapshot of the session-grant set for one conversation.
 *  Used by `ai.tools.listGranted` IPC to surface currently-allowed tools in
 *  the settings UI. */
export function listSessionGranted(conversationId: string): string[] {
  const set = sessionGrantsByConv.get(conversationId);
  return set ? Array.from(set) : [];
}

/** Dispose all session-level grants for a conversation (called from
 * disposeConversation in main index). Keeps the map leak-free across long
 * sessions. */
export function clearSessionGrants(conversationId: string): void {
  sessionGrantsByConv.delete(conversationId);
}

/** Initialize the native SDK runtime once; failures are explicit. */
export function getAIRuntime(deps: AIRuntimeDeps): Promise<AIRuntime | null> {
  if (!runtimePromise) {
    const started = Date.now(), loop = startLoopProbe();
    let importMs = 0, initializedMs = 0, result: 'ok' | 'failed' = 'failed';
    const pending: Promise<AIRuntime | null> = import('./sdk-runtime').then(async module => {
      importMs = Date.now() - started;
      const rt = await module.createSdkRuntime(deps);
      initializedMs = Date.now() - started - importMs;
      if (runtimePromise !== pending) {
        await rt.dispose();
        return null;
      }
      result = 'ok';
      resolvedRuntime = rt;
      return rt;
      })
      .catch((err) => {
        logger.warn(`Pi SDK boot failed; AI runtime unavailable: ${(err as Error).message}`);
        if (runtimePromise === pending) { runtimePromise = null; resolvedRuntime = null; }
        return null;
      }).finally(() => {
        logBootDone({ totalMs: Date.now() - started, dynamicImportMs: importMs, runtimeInitMs: initializedMs, assemblyMs: 0 }, stopLoopProbe(loop), result);
      });
    runtimePromise = pending;
  }
  return runtimePromise;
}

/** STARTUP-AI-ASYNC-002 — read-only probe. Returns the live `AIRuntime`
 *  if the boot has completed, or `null` if it hasn't started / is in
 *  flight / has failed. Crucially this does NOT trigger a boot the way
 *  `getAIRuntime()` does — it's a status check used by `ai-handlers`
 *  to short-circuit runtime-dependent calls (`ai.ask`, `ai.cancel`,
 *  `ai.conversation_history`) with `ai_not_ready` while the cold-boot
 *  is still warming up behind the AIPane loading overlay.
 *
 *  `null` covers four distinct cases (pending / loading / failed /
 *  never-cached); the caller doesn't need to distinguish — all four
 *  mean "AI is not ready, refuse the call". */
export function peekAIRuntime(): AIRuntime | null {
  if (!runtimePromise) return null;
  // The promise is module-scoped and resolved once; either it settled
  // to a runtime, or it settled to null (previous boot failure). We
  // inspect its resolved value synchronously — Promise cannot be
  // inspected mid-flight without racing, so we check via the resolved
  // status stored alongside the promise.
  const cached = resolvedRuntime;
  if (cached !== undefined) return cached;
  // In-flight: treat as not-ready. The caller will get `ai_not_ready`
  // and the user sees "AI 正在启动" in the panel.
  return null;
}

export async function resetAIRuntimeForRetry(): Promise<void> {
  const cached = runtimePromise;
  runtimePromise = null;
  resolvedRuntime = null;
  if (!cached) return;
  try {
    const runtime = await cached;
    if (!runtime) return;
    try {
      await runtime.dispose();
    } catch (err) {
      logger.warn(`resetAIRuntimeForRetry: dispose failed: ${(err as Error).message}`);
    }
  } catch (err) {
    // The previous boot itself rejected — its `.catch` already nulled the
    // promise and logged. Nothing more to do.
    logger.warn(`resetAIRuntimeForRetry: previous boot rejected: ${(err as Error).message}`);
  }
}

export class AIBootFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AIBootFailedError';
  }
}

export async function warmupAIRuntime(deps: AIRuntimeDeps): Promise<AIRuntime> {
  const t0 = Date.now();
  const runtime = await getAIRuntime(deps);
  if (!runtime) {
    // getAIRuntime() already logged the cause at warn; here we just
    // raise a typed signal so the boot orchestrator can convert to
    // ai-failed without inspecting log lines.
    throw new AIBootFailedError('Pi SDK runtime boot failed; see previous warn log');
  }
  logger.info(`warmupAIRuntime: runtime ready in ${Date.now() - t0}ms`);
  return runtime;
}

function isInjectionUserMessage(data: unknown): boolean {
  const source = (data as { source?: { kind?: string } } | undefined)?.source?.kind;
  return source === 'plugin' || source === 'system' || source === 'skill-catalog';
}

export function foldHistory(events: ReadonlyArray<{ type: string; data?: unknown }>): HistoryTurn[] {
  const turns: HistoryTurn[] = [];
  const retryGroups = new Map<string, string>();

  const pendingResults = new Map<string, { ok: boolean; data?: unknown; presentationMeta?: unknown; error?: string; interruption?: 'stopped' | 'missing-result' }>();
  const orphanResults: Array<{ block: { isError?: boolean; content?: unknown[] } | undefined; presentationMeta: unknown }> = [];
  for (const ev of events) {
    if (ev.type === 'tool/result') {
      const d = ev.data as {
        error?: unknown;
        message?: {
          source?: { callId?: unknown };
          content?: Array<{ isError?: boolean; content?: unknown[] }>;
        };
        meta?: unknown;
      } | undefined;
      const rawCallId = d?.message?.source?.callId;
      const block = d?.message?.content?.[0];
      if (rawCallId != null) {
        pendingResults.set(String(rawCallId), {
          ok: !block?.isError,
          interruption: toolInterruptionState(d?.error),
          data: block?.content,
          presentationMeta: d?.meta,
          error: block?.isError ? JSON.stringify(block?.content) : undefined,
        });
      } else {
        orphanResults.push({ block, presentationMeta: d?.meta });
      }
    }
  }

  let orphanSynthCounter = 0;

  // Helper: classify a tool/result's terminal state. Mirrors stream-turn.ts'
  // `handleToolResult` — `cancelled:` prefix ⇒ stopped, not error.
  const classifyResult = (
    ok: boolean,
    data: unknown,
    error: string | undefined,
  ): 'done' | 'error' | 'stopped' => {
    if (ok) return 'done';
    const recovered = recoverToolResultValue(data);
    if (typeof recovered === 'string' && recovered.startsWith('cancelled:')) return 'stopped';
    // Preserve explicit error string; otherwise unknown failure.
    void error;
    return 'error';
  };

  let bufText = '';
  let bufReasoning = '';

  const flushAssistant = (): void => {
    if (bufText || bufReasoning) {
      const out: HistoryTurn = bufReasoning
        ? { type: 'assistant', text: bufText, reasoning: bufReasoning }
        : { type: 'assistant', text: bufText };
      turns.push(out);
      bufText = '';
      bufReasoning = '';
    }
  };

  const emitOrphan = (orphan: { block: { isError?: boolean; content?: unknown[] } | undefined; presentationMeta: unknown }): void => {
    flushAssistant();
    const ok = !orphan.block?.isError;
    const data = orphan.block?.content;
    const resultState = classifyResult(ok, data, undefined);
    turns.push({
      type: 'tool',
      // Synthesised callId — orphan results never carried a source.callId,
      // and we mint a stable per-position id so React keys don't churn if
      // the user reloads.
      callId: `orphan-${orphanSynthCounter++}`,
      name: '',
      args: undefined,
      ok,
      data,
      presentationMeta: orphan.presentationMeta,
      // `missing-call` always — there is no tool/call, so the renderer
      // falls back to "工具调用信息缺失" + "未记录输入". The result-side
      // state (done / stopped / error) is preserved as `ok` and `error`
      // so the status dot still tells the truth about the execution.
      error: ok ? undefined : resultState === 'stopped' ? undefined : JSON.stringify(data),
      state: 'missing-call',
      argsKnown: false,
    });
  };

  for (const ev of events) {
    if (ev.type === 'command/run') {
      flushAssistant();
      const data = ev.data as { name?: string; args?: string };
      turns.push({ type: 'user', text: `/${data.name ?? ''}${data.args ?? ''}` });
    } else if (ev.type === 'assistant/compaction') {
      flushAssistant();
      const notice = aiCompactionNoticeSchema.safeParse(ev.data);
      if (notice.success) turns.push({ type: 'compaction', notice: notice.data });
    } else if (ev.type === 'command/done') {
      flushAssistant();
      const data = ev.data as { text?: string };
      if (data.text) turns.push({ type: 'assistant', text: data.text });
    } else if (ev.type === 'user/message') {
      flushAssistant();

      if (isInjectionUserMessage(ev.data)) continue;
      const d = ev.data as {
        content?: Array<{ type?: string; text?: string }>;
        source?: { retryGroupId?: unknown };
      } | undefined;
      const text = (d?.content ?? [])
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text as string)
        .join('');
      if (text) {
        const group = d?.source?.retryGroupId;
        if (typeof group === 'string' && group) {
          if (retryGroups.get(group) === text) continue;
          retryGroups.set(group, text);
        }
        // 通过共享解码函数剥离封套前缀 / JSON——卡片只展示 description
        // (description=用户原始描述，attachment 等附加内容剥离)；intent
        // 用来在渲染端挑出 create-task 卡片。解析失败仍保留原始文本
        // (decodeUserMessage 兜底)，不丢消息。
        const decoded = decodeUserMessage(text);
        if (decoded.intent === 'create-task') {
          turns.push({ type: 'user', text: decoded.description ?? decoded.text, intent: 'create-task' });
        } else {
          turns.push({ type: 'user', text: decoded.text });
        }
      }
    } else if (ev.type === 'assistant/chunk') {
      // 聚合 streaming delta。chunks 只在当前 step 内有效，step 边界
      // （step/end、user turn、tool call）触发下面的 flush。
      // 其他 chunk 类型（block-start、block-end）是记账用的——忽略。
      const d = ev.data as {
        chunk?: { type?: string; text?: string };
      } | undefined;
      const chunk = d?.chunk;
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
        bufText += chunk.text;
      } else if (chunk?.type === 'reasoning-delta' && typeof chunk.text === 'string') {
        bufReasoning += chunk.text;
      }
      // 其他 chunk 类型（block-start、block-end）是记账用的——忽略。
    } else if (ev.type === 'assistant/message') {
      // chunks 没填进 buffer 时（极短回复直接落 final 事件，没流过）回退到
      // message 自身的 content block。两者都在时 chunks 优先——final 事件的
      // text 是空的，即使 chunks 带了答案。
      if (!bufText && !bufReasoning) {
        const d = ev.data as {
          message?: {
            content?: Array<{ type?: string; text?: string }>;
          };
        } | undefined;
        const blocks = d?.message?.content ?? [];
        bufText = blocks
          .filter((b) => b?.type === 'text' && typeof b.text === 'string')
          .map((b) => b.text as string)
          .join('');
        bufReasoning = blocks
          .filter((b) => b?.type === 'reasoning' && typeof b.text === 'string')
          .map((b) => b.text as string)
          .join('');
      }
    } else if (ev.type === 'assistant/failure') {
      flushAssistant();
      const message = (ev.data as { message?: string } | undefined)?.message;
      if (message) turns.push({ type: 'assistant', text: '', error: message });
    } else if (ev.type === 'step/end' || ev.type === 'turn/end') {
      flushAssistant();
    } else if (ev.type === 'tool/call') {
      // tool call 会打断 assistant 的文本——把已累积的部分 flush 后再
      // 输出 tool turn。
      flushAssistant();
      const d = ev.data as { callId?: unknown; name?: string; arguments?: string } | undefined;
      const rawCallId = d?.callId != null ? String(d.callId) : '';
      // tool/call with no callId (corrupt / partial log) is still surfaced
      // as a tool turn — synthesis is better than dropping the call on
      // the floor, but we mark it as `missing-call` so the renderer knows
      // to show "工具调用信息缺失" + "未记录输入". Same treatment as an
      // orphan tool/result so the historical view stays resilient.
      const callId = rawCallId !== '' ? rawCallId : `orphan-${orphanSynthCounter++}`;
      const result = pendingResults.get(callId);
      if (result) {
        const state = result.interruption ?? classifyResult(result.ok, result.data, result.error);
        turns.push({
          type: 'tool',
          callId,
          name: d?.name ?? '',
          args: d?.arguments,
          ok: result.ok,
          data: result.data,
          presentationMeta: result.presentationMeta,
          error: state === 'stopped' ? undefined : result.error,
          state,
          argsKnown: true,
        });
        pendingResults.delete(callId);
      } else {
        // tool/call with NO matching tool/result — `missing-result` is NOT
        // an automatic failure (the renderer treats it as "结果未记录" with
        // a neutral pill, not a red dot). Only `error` / `stopped` indicate
        // execution went wrong. For the no-callId path above we ALSO emit
        // a tool turn (instead of dropping) but with state='missing-call'
        // since we don't even know whether a result would have matched.
        if (rawCallId === '') {
          turns.push({
            type: 'tool',
            callId,
            name: d?.name ?? '',
            args: d?.arguments,
            ok: false,
            data: undefined,
            presentationMeta: undefined,
            error: undefined,
            state: 'missing-call',
            argsKnown: true,
          });
        } else {
          turns.push({
            type: 'tool',
            callId,
            name: d?.name ?? '',
            args: d?.arguments,
            ok: false,
            data: undefined,
            presentationMeta: undefined,
            error: undefined,
            state: 'missing-result',
            argsKnown: true,
          });
        }
      }
    }
    // 其他事件（已处理的 chunks、结构性 start 事件、session/end-seed、
    // request/*）刻意跳过。
  }

  // Drain orphan results — tool/result events whose callId never matched
  // any tool/call in the log (rare; defensive). Emit them with
  // `state='missing-call'` and `argsKnown=false` so the renderer can
  // surface "未记录输入" and the title fallback "工具调用信息缺失".
  for (const orphan of orphanResults) {
    emitOrphan(orphan);
  }

  // Drain straggler tool/results — buffered in pass 1 whose matching
  // tool/call never arrived. The renderer needs to render them as orphans
  // rather than silently dropping them. This branch is rare (result-only
  // without any matching call) and is what makes the historical view
  // resilient to partial logs.
  for (const [strayCallId, result] of pendingResults.entries()) {
    flushAssistant();
    const resultState = result.interruption ?? classifyResult(result.ok, result.data, result.error);
    turns.push({
      type: 'tool',
      callId: `orphan-${orphanSynthCounter++}-${strayCallId}`,
      name: '',
      args: undefined,
      ok: result.ok,
      data: result.data,
      presentationMeta: result.presentationMeta,
      // `missing-call` regardless of result ok-ness — the call is missing.
      // `ok` and `error` still carry the result's truth so the row's
      // status dot is honest about what we know happened.
      error: resultState === 'stopped' ? undefined : result.error,
      state: 'missing-call',
      argsKnown: false,
    });
  }

  // 末尾 flush——日志中途结束、没显式边界时也要把累积的内容吐出来。
  flushAssistant();
  return turns;
}
