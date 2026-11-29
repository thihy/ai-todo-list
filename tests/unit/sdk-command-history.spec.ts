import { expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionManager, type AgentSession } from '@earendil-works/pi-coding-agent';
import { recordLocalCommand } from '../../packages/desktop/app/main/ai/sdk-command-history';

it('persists local command history even before the first model turn and updates live context', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sdk-command-'));
  try {
    const manager = SessionManager.create(root, root);
    const host = { sessionManager: manager, agent: { state: { messages: [] } } } as unknown as AgentSession;
    recordLocalCommand(host, '/help', '/skills — 查看技能', 'openai-completions');
    expect(host.agent.state.messages).toHaveLength(2);
    const restored = SessionManager.open(manager.getSessionFile()!).buildSessionContext().messages;
    expect(restored).toHaveLength(2);
    expect(restored[0].role).toBe('user');
    expect(restored[1]).toMatchObject({ role: 'assistant', model: 'app-command', usage: { input: 0, output: 0 } });
  } finally { await rm(root, { recursive: true, force: true }); }
});
