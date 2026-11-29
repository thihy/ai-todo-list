import type { AgentSession, ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { ConversationRuntime, Executor, Execution, Message, Notice, Report } from './types.js';
import type { PetAgent } from './index.js';

/** Factory owns model/provider setup, session persistence and permission-guarded host tools. */
export interface PiSessionFactory {
  (request: { role: 'main' | 'worker'; id: string; execution?: Execution }): Promise<AgentSession>;
}
export function createPiAdapters(factory: PiSessionFactory): { conversation: ConversationRuntime; executor: Executor } {
  const sessions = new Map<string, Promise<AgentSession>>();
  const running = new Map<string, { attemptId: string; session: AgentSession }>();
  const get = (role: 'main' | 'worker', id: string, execution?: Execution) => {
    const key = `${role}:${id}`;
    let pending = sessions.get(key);
    if (!pending) { pending = factory({ role, id, execution }); sessions.set(key, pending); pending.catch(() => sessions.delete(key)); }
    return pending;
  };
  const conversation: ConversationRuntime = {
    async respond(message: Message) { await (await get('main', message.conversationId)).prompt(message.text); },
    async notify(notice: Notice) {
      await (await get('main', notice.conversationId)).prompt(`[pet-agent notice ${notice.id}] ${JSON.stringify(notice)}\n向用户呈现有用的结果或问题，不必重复例行进展。`);
    },
    async close() {
      for (const [key, pending] of sessions) if (key.startsWith('main:')) { const session = await pending; await session.abort(); session.dispose(); }
    },
  };
  const executor: Executor = {
    async run(execution) {
      // Attempt-scoped sessions avoid reusing tools captured for a cancelled/replaced assignment.
      const session = await get('worker', `${execution.work.id}:${execution.attemptId}`, execution);
      const entry = { attemptId: execution.attemptId, session };
      running.set(execution.work.id, entry);
      const abort = () => { void session.abort(); };
      execution.signal.addEventListener('abort', abort, { once: true });
      try {
        if (execution.signal.aborted) return;
        // SessionManager persists appended messages. The executor acknowledges after the turn,
        // conservatively replaying inputs after interruption rather than losing accepted input.
        await session.prompt(JSON.stringify({ work: execution.work, inputs: execution.inputs,
          instruction: '在授权范围内执行。通过 pet_report 报告结果或提出问题。不要创建替代用户待办。' }));
        if (!execution.signal.aborted) execution.acknowledge(execution.inputs.map(i => i.id));
      } finally {
        execution.signal.removeEventListener('abort', abort); running.delete(execution.work.id);
        session.dispose(); sessions.delete(`worker:${execution.work.id}:${execution.attemptId}`);
      }
    },
    async close() { await Promise.all([...running.values()].map(async r => { await r.session.abort(); })); },
  };
  return { conversation, executor };
}

// ToolDefinition uses TypeBox-compatible JSON schemas; no runtime SDK import is needed here.
const object = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required });
const string = { type: 'string' };
const result = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }], details: value });
export function createMainTools(agent: PetAgent, conversationId: string): ToolDefinition[] {
  return [
    { name: 'pet_work_list', label: '查看执行工作', description: '查看当前聊天的 Agent 工作记录，不是用户 Todo。',
      parameters: object({}, []) as never, execute: async () => result(agent.list(conversationId)) },
    { name: 'pet_work_accept', label: '承接长期工作', description: '用户明确提出工作后承接并后台执行；scope 必须忠实于请求，宿主校验授权。不要将普通闲聊创建为工作。',
      parameters: object({ messageId: string, text: string, title: string, scope: string, tools: { type: 'array', items: string } }, ['messageId','text','title','scope']) as never,
      execute: async (_id, raw) => { const args = raw as { messageId: string; text: string; title: string; scope: string; tools?: string[] }; return result(await agent.accept({ message: { id: args.messageId, text: args.text, conversationId }, title: args.title, scope: args.scope, tools: args.tools })); } },
    { name: 'pet_work_follow_up', label: '继续已有工作', description: '向明确指向的真实工作发送后续要求。先查列表，不得虚构 ID；不明确时询问用户。',
      parameters: object({ workId: string, messageId: string, text: string }, ['workId','messageId','text']) as never,
      execute: async (_id, raw) => { const args = raw as { workId: string; messageId: string; text: string }; await agent.followUp(args.workId, { id: args.messageId, text: args.text, conversationId }); return result({ delivered: true }); } },
    { name: 'pet_work_cancel', label: '停止执行工作', description: '用户明确要求停止时取消当前聊天中相应工作。',
      parameters: object({ workId: string }, ['workId']) as never,
      execute: async (_id, raw) => { const args = raw as { workId: string }; if (agent.get(args.workId)?.conversationId !== conversationId) throw new Error('Unknown work'); agent.cancel(args.workId); return result({ cancelled: true }); } },
  ];
}
export function createWorkerTools(execution: Execution): ToolDefinition[] {
  return [{ name: 'pet_report', label: '报告工作结果', description: '报告进展、等待、就绪、受阻或失败。需要用户回答时使用 question。',
    parameters: object({ kind: { type: 'string', enum: ['progress','waiting','ready','blocked','failed'] }, text: string, question: string }, ['kind','text']) as never,
    execute: async (_id, args) => { execution.report(args as Report); return result({ recorded: true }); } }];
}
