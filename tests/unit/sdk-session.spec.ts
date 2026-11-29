import { it, expect } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionManager, loadSkillsFromDir } from '@earendil-works/pi-coding-agent';
import { createSdkSession } from '../../packages/desktop/app/main/ai/sdk-session';

it('runs a coding-agent SDK session using explicit app configuration', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sdk-session-'));
  const requests: Array<{ messages: Array<{ role: string; content: unknown }>; max_tokens?: number; max_completion_tokens?: number }> = [];
  const server = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(`data: ${JSON.stringify({ id: 'sdk', model: 'test', choices: [{ index: 0, delta: { role: 'assistant', content: 'SDK_SESSION_OK' }, finish_reason: null }] })}\n\n`);
    response.write(`data: ${JSON.stringify({ id: 'sdk', model: 'test', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
    response.end('data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const manager = SessionManager.create(root, join(root, 'sessions'));
    const skillRoot = join(root, 'skills');
    const options = { cwd: root, agentDir: join(root, 'agent'), endpoint: { protocol: 'openai' as const, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, apiKey: 'test', model: 'test' }, userAgent: 'TodoList', systemPrompt: 'Reply in Chinese', tools: [], skillCatalog: () => loadSkillsFromDir({ dir: skillRoot, source: 'application' }).skills };
    Object.assign(options.endpoint, { contextWindow: 1000000, maxTokens: 32000 });
    const { session } = await createSdkSession({ ...options, sessionManager: manager });
    try {
      await session.prompt('测试');
      expect(session.model).toMatchObject({ contextWindow: 1000000, maxTokens: 32000 });
      expect(session.settingsManager.getCompactionReserveTokens()).toBe(200000);
      expect(requests[0].max_completion_tokens ?? requests[0].max_tokens).toBe(32000);
      expect(session.getLastAssistantText()).toBe('SDK_SESSION_OK');
      expect(manager.getEntries().length).toBeGreaterThanOrEqual(2);
    } finally { session.dispose(); }
    const restored = await createSdkSession({ ...options, sessionManager: SessionManager.open(manager.getSessionFile()!) });
    try {
      await restored.session.prompt('继续上一轮');
      expect(restored.session.getLastAssistantText()).toBe('SDK_SESSION_OK');
      const messages = requests.at(-1)!.messages;
      expect(messages.filter(message => message.role === 'user')).toHaveLength(2);
      expect(JSON.stringify(messages)).toContain('SDK_SESSION_OK');
      // Newly installed application skills become native commands on reload.
      await mkdir(join(skillRoot, 'probe'), { recursive: true });
      await writeFile(join(skillRoot, 'probe', 'SKILL.md'), '---\nname: probe\ndescription: Test native skill expansion\n---\nNATIVE_SKILL_INSTRUCTIONS');
      await restored.session.reload();
      const events: string[] = [];
      const off = restored.session.subscribe(event => events.push(event.type));
      try { await restored.session.prompt('/skill:probe SKILL_ARGUMENT'); } finally { off(); }
      const expanded = JSON.stringify(requests.at(-1)!.messages);
      expect(expanded).toContain('NATIVE_SKILL_INSTRUCTIONS');
      expect(expanded).toContain('SKILL_ARGUMENT');
      expect(events).toContain('message_update');
      expect(restored.session.getLastAssistantText()).toBe('SDK_SESSION_OK');
    } finally { restored.session.dispose(); }
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true }); }
}, 45000);
