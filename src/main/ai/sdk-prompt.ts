import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { piEvent, piSessionActivity } from './pi-events';
import type { AIRawEvent } from './runtime';

export const COMPACTION_FAILED = '对话历史过长，自动压缩失败，本次请求已停止。历史记录已保留。请新建对话继续，或使用 /compact 压缩后重试。';
const SUMMARY_GUIDANCE = 'Keep the summary under 800 words. Preserve exact task/drawing IDs, paths, user constraints, verified changes, failures and the outstanding request. Do not repeat scene JSON, image data or long tool outputs. Summarize only; do not continue the task.';

export async function compactSdkHistory(session: AgentSession, instructions: string | undefined, onEvent: (event: AIRawEvent) => void) {
  const off = session.subscribe(event => { for (const value of piSessionActivity(event)) onEvent(value); });
  try { return await session.compact(`${SUMMARY_GUIDANCE}\n${instructions ?? ''}`); }
  catch { throw new Error(COMPACTION_FAILED); }
  finally { off(); }
}

/** The SDK may resolve prompt() after failed auto-compaction or empty output. */
export async function runSdkPrompt(session: AgentSession, prompt: string, signal: AbortSignal, onEvent: (event: AIRawEvent) => void) {
  let content = '', tokensIn = 0, tokensOut = 0;
  let failure: string | undefined;
  let compactionFailure: string | undefined;
  let compacting = false;
  let compactionsSinceResponse = 0;
  const stream = session.agent.streamFunction;
  session.agent.streamFunction = (model, context, options) => {
    signal.throwIfAborted();
    if (compactionFailure) throw new Error(compactionFailure);
    return stream!(model, compacting ? { ...context, systemPrompt: `${context.systemPrompt ?? ''}\n${SUMMARY_GUIDANCE}` } : context, options);
  };
  const off = session.subscribe(event => {
    if (event.type === 'compaction_start') {
      compacting = true;
      if (++compactionsSinceResponse > 1) compactionFailure = '压缩后对话上下文仍然过长，本次请求已停止，未继续反复压缩。历史记录已保留，请新建对话继续。';
    }
    if (event.type === 'compaction_end') compacting = false;
    for (const value of [...piEvent(event as Parameters<typeof piEvent>[0]), ...piSessionActivity(event)]) onEvent(value);
    if (event.type === 'compaction_end' && event.errorMessage) {
      compactionFailure ??= COMPACTION_FAILED;
      // Stop before another request with the same oversized context. Never
      // replay tool operations after a failed summary.
      void session.abort();
    }
    if (event.type === 'message_end' && event.message.role === 'assistant') {
      compactionsSinceResponse = 0;
      const message = event.message;
      content += message.content.filter(block => block.type === 'text').map(block => block.text).join('');
      tokensIn += message.usage.input; tokensOut += message.usage.output;
      // Successful native recovery replaces the earlier failure.
      failure = message.stopReason === 'error' ? message.errorMessage || '模型请求失败，请检查模型配置后重试。'
        : message.stopReason === 'length' ? '模型达到长度限制，回复未完成。请压缩对话历史或新建对话后重试。'
        : undefined;
    }
  });
  try {
    await session.prompt(prompt);
    signal.throwIfAborted();
    if (compactionFailure || failure) throw new Error(compactionFailure || failure);
    if (!content.trim()) throw new Error('模型未返回回复内容，本次请求已结束。请检查本机模型服务，或新建对话后重试。');
    return { content, tokensIn, tokensOut };
  } finally { off(); session.agent.streamFunction = stream; }
}
