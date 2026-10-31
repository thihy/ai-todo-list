import type { AgentSession } from '@earendil-works/pi-coding-agent';
import type { Api, Message } from '@earendil-works/pi-ai';

/** Local command replies are application-generated, with zero provider usage. */
export function recordLocalCommand(session: Pick<AgentSession, 'agent' | 'sessionManager'>, prompt: string, content: string, api: Api): void {
  const timestamp = Date.now();
  const messages: Message[] = [
    { role: 'user', content: prompt, timestamp },
    { role: 'assistant', content: [{ type: 'text', text: content }], api, provider: 'todo-list', model: 'app-command',
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: 'stop', timestamp },
  ];
  for (const message of messages) session.sessionManager.appendMessage(message);
  session.agent.state.messages = [...session.agent.state.messages, ...messages];
}
