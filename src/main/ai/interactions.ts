import { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { logger } from '../logger';
import type { UserQuestionAnswer, UserQuestionRequest } from '../../shared/ai-types';

/** 等待用户答复的最长时间，超时自动取消 */
const INTERACTION_TIMEOUT_MS = 90_000;

interface PendingQuestion {
  resolve: (a: UserQuestionAnswer) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  /** AI agent id = conversationId; lets us drain only this conv's
   *  pending entries on dispose / cancel without nuking peer convs. */
  conversationId: string;
}
interface PendingApproval {
  resolve: (o: 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable') => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  conversationId: string;
}

const pendingQuestions = new Map<string, PendingQuestion>();
const pendingApprovals = new Map<string, PendingApproval>();

/** TEST-ONLY: snapshot count of pending HITL entries per conversation.
 *  Used by tests/unit/runtime-cancel.spec.ts to verify that
 *  `drainPendingForConversation()` clears entries for one conversation
 *  without touching peer conversations. Empty objects mean no pending
 *  state — caller can't distinguish "absent conv" from "no entries",
 *  which is fine because the contract is "drain removes all my entries". */
export function __pendingSnapshotForTest(): { questions: Record<string, number>; approvals: Record<string, number> } {
  const questions: Record<string, number> = {};
  for (const entry of pendingQuestions.values()) {
    questions[entry.conversationId] = (questions[entry.conversationId] ?? 0) + 1;
  }
  const approvals: Record<string, number> = {};
  for (const entry of pendingApprovals.values()) {
    approvals[entry.conversationId] = (approvals[entry.conversationId] ?? 0) + 1;
  }
  return { questions, approvals };
}

/** TEST-ONLY: inject a fake pending question entry. Returns the answer
 *  promise plus a cleanup handle that the test MUST call in afterEach
 *  to clear the timer + map entry. Used to verify drainPendingForConversation
 *  rejects the pending promise when the conversation is cancelled.
 *
 *  The returned promise has a no-op `.catch` attached so vitest doesn't
 *  flag drain-time rejections as unhandled — tests that want to assert
 *  on the rejection still get the real promise back via `promise`. */
export function __seedPendingQuestionForTest(conversationId: string, reqId: string): {
  promise: Promise<unknown>;
  cleanup: () => void;
} {
  let resolveFn!: (a: unknown) => void;
  let rejectFn!: (e: Error) => void;
  const promise = new Promise<unknown>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  // Swallow drain-time rejection so vitest doesn't flag an unhandled
  // rejection — tests that care about the rejection attach their own
  // `.rejects` matcher to `promise`.
  promise.catch(() => {});
  // 60s timer is plenty — drain tests should settle within a tick.
  const timer = setTimeout(() => {}, 60_000);
  pendingQuestions.set(reqId, { resolve: resolveFn, reject: rejectFn, timer, conversationId });
  return {
    promise,
    cleanup: () => {
      clearTimeout(timer);
      pendingQuestions.delete(reqId);
    },
  };
}

/** TEST-ONLY: same shape as __seedPendingQuestionForTest but for approvals.
 *  Approval drain resolves the promise (not rejects), so no swallow needed. */
export function __seedPendingApprovalForTest(conversationId: string, reqId: string): {
  promise: Promise<'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'>;
  cleanup: () => void;
} {
  let resolveFn!: (o: 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable') => void;
  let rejectFn!: (e: Error) => void;
  const promise = new Promise<'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  promise.catch(() => {});
  const timer = setTimeout(() => {}, 60_000);
  pendingApprovals.set(reqId, { resolve: resolveFn, reject: rejectFn, timer, conversationId });
  return {
    promise,
    cleanup: () => {
      clearTimeout(timer);
      pendingApprovals.delete(reqId);
    },
  };
}

/** 渲染端应答 ai.userQuestion.answer 时调用。reqId 找不到 pending 条目
 *  （超时/重复）返回 false。渲染端把完整 { reqId, answers } 给我们，我们
 *  用同样的形状 resolve waterfall promise。 */
export function answerUserQuestion(reqId: string, answers: UserQuestionAnswer['answers']): boolean {
  const entry = pendingQuestions.get(reqId);
  if (!entry) return false;
  clearTimeout(entry.timer);
  pendingQuestions.delete(reqId);
  entry.resolve({ reqId, answers });
  return true;
}

/** 渲染端应答 ai.userApproval.answer 时调用。把渲染端的简化词表
 *  ('allow-once' | 'reject') 映射到 AI 的 ApprovalOutcome
 *  ('allowed-once' | 'rejected')。'cancelled' 和 'unavailable' 留给超时/
 *  无 answerer 路径。 */
export function answerUserApproval(reqId: string, decision: 'allow-once' | 'reject'): boolean {
  const entry = pendingApprovals.get(reqId);
  if (!entry) return false;
  clearTimeout(entry.timer);
  pendingApprovals.delete(reqId);
  entry.resolve(decision === 'allow-once' ? 'allowed-once' : 'rejected');
  return true;
}

/** dispose() 时清空所有 pending —— runtime 拆掉时不留僵尸定时器 */
export function cancelAllPending(): void {
  for (const entry of pendingQuestions.values()) {
    clearTimeout(entry.timer);
    entry.reject(new Error('ask_user_question was aborted before the user answered'));
  }
  pendingQuestions.clear();
  for (const entry of pendingApprovals.values()) {
    clearTimeout(entry.timer);
    entry.resolve('cancelled');
  }
  pendingApprovals.clear();
}

/** Drain only the pending HITL entries that belong to one conversation.
 *  Used by runtime.cancel(convId) and disposeConversation(convId) so a
 *  single conversation going idle / being deleted doesn't yank peer
 *  conversations' in-flight questions or approvals. Broadcasts the
 *  matching `ai:user-question-cancelled` / `ai:user-approval-cancelled`
 *  events so the renderer can drop its `activeQuestion` /
 *  `activeApproval` mirror.
 *
 *  Exported for tests — the integration surface (runtime.cancel /
 *  disposeConversation) calls this internally. The signal-driven
 *  settle path inside the approval / question waterfall listeners
 *  uses the same `broadcastCancel` helper, so this function doubles
 *  as a behavioural proxy for that path. */
export function drainPendingForConversation(conversationId: string): void {
  for (const [reqId, entry] of pendingQuestions) {
    if (entry.conversationId !== conversationId) continue;
    clearTimeout(entry.timer);
    entry.reject(new Error('ask_user_question was aborted before the user answered'));
    pendingQuestions.delete(reqId);
    broadcastCancel('question', reqId);
  }
  for (const [reqId, entry] of pendingApprovals) {
    if (entry.conversationId !== conversationId) continue;
    clearTimeout(entry.timer);
    entry.resolve('cancelled');
    pendingApprovals.delete(reqId);
    broadcastCancel('approval', reqId);
  }
}

/** Push a cancel event for one pending entry. Centralised so both
 *  per-conv drain and signal-driven settle share the same broadcast. */
function broadcastCancel(kind: 'question' | 'approval', reqId: string): void {
  const channel = kind === 'question' ? 'ai:user-question-cancelled' : 'ai:user-approval-cancelled';
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, { reqId });
  }
}

/** 给渲染端构造 UserQuestionRequest payload。抽出来让 waterfall 监听器
 *  一行写完 */
function questionRequestPayload(reqId: string, request: { questions: ReadonlyArray<{ id: string; question: string; detail?: string; header?: string; options?: ReadonlyArray<{ label: string; description?: string }>; multiSelect?: boolean }> }): UserQuestionRequest {
  return {
    reqId,
    // invocationId 不在 AI request 形状里；渲染端只按 reqId 关联（要加就得
    // 在 ctx.userQuestions.ask 上额外走 LLM adapter，不值当）
    invocationId: '',
    questions: request.questions.map((q) => ({
      id: q.id,
      question: q.question,
      detail: q.detail,
      header: q.header,
      options: q.options?.map((o) => ({ label: o.label, description: o.description })),
      multiSelect: q.multiSelect,
    })),
  };
}

/** Bridge one AI user-questions waterfall call to the renderer.
 *
 *  Extracted from the `user-questions/request` listener so the signal-handling
 *  path is unit-testable without booting the runtime. Three settle paths:
 *    1. user answers via IPC (resolve with their answer) — not modelled here,
 *       that path runs through answerUserQuestion(reqId, ...).
 *    2. signal aborts (`request.signal.abort()` from agent.cancel / parent
 *       cancellation / parent agent disposal). Settles 'cancelled' and broadcasts
 *       `ai:user-question-cancelled`. Without this, Stop clicks during a
 *       pending question left whenIdle() unresolved → AIPane hung "running".
 *    3. 90 s timeout. Settles 'timeout' and broadcasts `ai:user-question-timeout`.
 *    4. drainPendingForConversation(convId) — clears the map entry externally;
 *       our settle() then sees `!pendingQuestions.has(reqId)` and bails before
 *       broadcasting again (drain already broadcast).
 *
 *  Idempotency: the `settled` flag guards our own settle() calls; the
 *  pendingQuestions.has() guard handles external drain. Both are needed
 *  because a timer fire and a signal abort can race.
 *
 *  Exported so tests in tests/unit/user-question-listener.spec.ts can drive
 *  the listener body without spinning up the runtime. */
export function handleUserQuestionRequest(
  request: {
    questions: ReadonlyArray<{ id: string; question: string; detail?: string; header?: string; options?: ReadonlyArray<{ label: string; description?: string }>; multiSelect?: boolean }>;
    signal?: AbortSignal;
    agent?: { id?: unknown };
  },
  fallbackConversationId = '',
): Promise<UserQuestionAnswer> {
  const conversationId = request.agent?.id != null ? String(request.agent.id) : fallbackConversationId;
  const reqId = randomUUID();
  return new Promise<UserQuestionAnswer>((resolve, reject) => {
    let settled = false;
    const settle = (kind: 'timeout' | 'cancelled'): void => {
      if (settled) return;
      settled = true;
      // Drop the signal listener so an abort that arrives later (or the one
      // we just fired) doesn't try to clearTimeout on a dead timer.
      if (signal && !signal.aborted) signal.removeEventListener('abort', onAbort);
      // External drain already cleaned this entry — it also broadcast its
      // own cancel, so we just bail without re-broadcasting.
      if (!pendingQuestions.has(reqId)) return;
      pendingQuestions.delete(reqId);
      clearTimeout(timer);
      if (kind === 'cancelled') {
        broadcastCancel('question', reqId);
      } else {
        for (const w of BrowserWindow.getAllWindows()) {
          if (!w.isDestroyed()) w.webContents.send('ai:user-question-timeout', { reqId });
        }
      }
      reject(new Error('ask_user_question was aborted before the user answered'));
    };
    const timer = setTimeout(() => settle('timeout'), INTERACTION_TIMEOUT_MS);
    const signal = request.signal;
    const onAbort = (): void => settle('cancelled');
    // Set the pending entry BEFORE the signal-aborted branch so settle()
    // can find it and call reject. Otherwise the early-return bails on
    // !pendingQuestions.has(reqId) and the promise hangs forever.
    pendingQuestions.set(reqId, { resolve, reject, timer, conversationId });
    if (signal) {
      if (signal.aborted) { settle('cancelled'); return; }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const payload = {
      ...questionRequestPayload(reqId, request),
      expiresAtMs: Date.now() + INTERACTION_TIMEOUT_MS,
      ...(conversationId ? { conversationId } : {}),
    };
    logger.info(`AI user-questions/request: reqId=${reqId} questions=${payload.questions.length} conv=${conversationId}`);
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send('ai:user-question-request', payload);
    }
  });
}

export function handleUserApprovalRequest(req: {
    agent: { id?: unknown };
    toolName: string;
    callId?: unknown;
    reason?: string;
    preview?: string;
    signal?: AbortSignal;
  }): Promise<'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'> {
    const convId = req.agent?.id != null ? String(req.agent.id) : '';
    const reqId = randomUUID();
    return new Promise((resolve) => {
      let settled = false;
      const settle = (outcome: 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (signal && !signal.aborted) signal.removeEventListener('abort', onAbort);
        pendingApprovals.delete(reqId);
        // cancelled / unavailable: the user did NOT click the card —
        // either we timed out (90 s) or the conversation's agent was
        // aborted (Stop button). Push a cancel event so the renderer
        // drops its `activeApproval` mirror. The user-button path
        // (allowed-once / rejected) goes through answerUserApproval →
        // resolve and does NOT fire this event because the renderer
        // already clears its own state on the click handler.
        if (outcome === 'cancelled' || outcome === 'unavailable') {
          broadcastCancel('approval', reqId);
        }
        resolve(outcome);
      };
      const timer = setTimeout(() => {
        settle('unavailable');
        for (const w of BrowserWindow.getAllWindows()) {
          if (!w.isDestroyed()) w.webContents.send('ai:user-approval-timeout', { reqId });
        }
      }, INTERACTION_TIMEOUT_MS);
      const signal = req.signal;
      const onAbort = (): void => settle('cancelled');
      if (signal) {
        if (signal.aborted) { settle('cancelled'); return; }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      pendingApprovals.set(reqId, { resolve: (o) => settle(o), reject: () => settle('unavailable'), timer, conversationId: convId });
      const expiresAtMs = Date.now() + INTERACTION_TIMEOUT_MS;
      logger.info(`AI approval/request: reqId=${reqId} tool=${req.toolName} callId=${String(req.callId ?? '')}`);
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) {
          w.webContents.send('ai:user-approval-request', {
            conversationId: convId,
            reqId,
            invocationId: '',
            toolName: req.toolName,
            reason: req.reason ?? '',
            preview: req.preview,
            expiresAtMs,
          });
        }
      }
    });
  }
