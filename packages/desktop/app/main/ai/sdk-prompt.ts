import { estimateTokens, type AgentSession } from '@earendil-works/pi-coding-agent';
import { piEvent, TOOL_CALL_TITLE_ENTRY, type ToolTitleResolver } from './pi-events';
import { createPiActivityReporter } from './sdk-compaction-events';
import type { AIRawEvent } from './runtime';

export const COMPACTION_FAILED = 'Pi 上下文压缩失败，历史记录已保留。';

export async function compactSdkHistory(session: AgentSession, instructions: string | undefined, onEvent: (event: AIRawEvent) => void) {
  const off = session.subscribe(createPiActivityReporter(session, onEvent));
  try { return await session.compact(instructions); }
  catch (error) { throw new Error(`${COMPACTION_FAILED}${error instanceof Error ? error.message : String(error)}`, { cause: error }); }
  finally { off(); }
}

/** Present model failures without changing Pi's native compaction or recovery. */
export async function runSdkPrompt(session: AgentSession, prompt: string, signal: AbortSignal, onEvent: (event: AIRawEvent) => void, requireSuccessfulTools = false) {
  let content = '', tokensIn = 0, tokensOut = 0;
  let failure: string | undefined;
  let compactionFailure: string | undefined;
  const toolFailures = new Map<string, string>();
  const activity = createPiActivityReporter(session, onEvent);
  const resolveToolTitle: ToolTitleResolver = name => session.getToolDefinition(name)?.label;
  let receivedInitialUserMessage = false;
  const off = session.subscribe(event => {
    if (event.type === 'queue_update') onEvent({ type: 'user/steering-queue', data: { messages: event.steering } });
    if (event.type === 'message_start' && event.message.role === 'user') {
      if (receivedInitialUserMessage) {
        const content = event.message.content;
        const text = typeof content === 'string' ? content : content.filter(block => block.type === 'text').map(block => block.text).join('\n');
        onEvent({ type: 'user/steering', data: { text } });
      }
      receivedInitialUserMessage = true;
    }
    for (const value of piEvent(event as Parameters<typeof piEvent>[0], resolveToolTitle)) onEvent(value);
    if (event.type === 'tool_execution_start') {
      const toolTitle = resolveToolTitle(event.toolName)?.trim();
      if (toolTitle && toolTitle !== event.toolName) {
        try {
          session.sessionManager.appendCustomEntry(TOOL_CALL_TITLE_ENTRY, {
            callId: event.toolCallId,
            title: toolTitle,
          });
        } catch {
          // Title persistence is display metadata; never break tool execution for it.
        }
      }
    }
    activity(event);
    if (requireSuccessfulTools && event.type === 'tool_execution_end') {
      if (event.isError) toolFailures.set(event.toolName, (event.result.content as Array<{ type: string; text?: string }>).filter(block => block.type === 'text').map(block => block.text ?? '').join('\n').slice(0, 2000));
      else toolFailures.delete(event.toolName);
    }
    if (event.type === 'compaction_end' && event.errorMessage) {
      compactionFailure = `${COMPACTION_FAILED}${event.errorMessage}`;
    }
    if (event.type === 'message_end' && event.message.role === 'assistant') {
      // A native recovery may produce a successful response after compaction failed.
      if (event.message.stopReason === 'stop') compactionFailure = undefined;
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
    const settings = session.settingsManager.getCompactionSettings();
    const usage = session.getContextUsage();
    const pendingTokens = estimateTokens({ role: 'user', content: prompt, timestamp: Date.now() });
    if (settings.enabled && usage?.tokens && usage.tokens + pendingTokens >= usage.contextWindow - settings.reserveTokens) {
      try {
        await session.compact();
      } catch {
        // Pi reports compaction errors through its session events. Still let it send the prompt.
      }
    }
    signal.throwIfAborted();
    await session.prompt(prompt);
    signal.throwIfAborted();
    if (failure) throw new Error(compactionFailure || failure);
    if (toolFailures.size) throw new Error(`自动化工具执行失败：${[...toolFailures].map(([name, detail]) => `${name}: ${detail}`).join('\n')}`);
    if (!content.trim()) throw new Error(compactionFailure || '模型未返回回复内容，本次请求已结束。请检查本机模型服务，或新建对话后重试。');
    return { content, tokensIn, tokensOut };
  } finally { off(); }
}
