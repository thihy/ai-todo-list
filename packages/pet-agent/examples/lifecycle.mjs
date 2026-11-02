// Node 22+ demonstration: no Electron, model credentials or application imports.
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { PetAgent } from '../dist/index.js';
import { SqliteRepository } from '../dist/storage.js';
const root = mkdtempSync(join(tmpdir(), 'pet-agent-demo-'));
const trace = [], notices = [];
const tick = () => new Promise(resolve => setTimeout(resolve, 15));
let release, turns = 0, db, agent;
function open() {
  db = new DatabaseSync(join(root, 'pet.sqlite'));
  agent = new PetAgent({ repository: new SqliteRepository(db),
    policy: { accept: async r => ({ scope: r.scope, tools: [], reference: r.message.id }), followUp: async (_w, m) => m.text === '最近一年' },
    conversation: { respond: async m => trace.push(`chat:${m.text}`), notify: async n => notices.push(n) },
    executor: { run: async e => {
      e.acknowledge(e.inputs.map(i => i.id));
      if (e.work.title === '其他工作') { e.report({ kind: 'waiting', text: '等待后续要求' }); return; }
      turns++;
      if (turns === 1) {
        await new Promise(resolve => { release = resolve; });
        e.report({ kind: 'waiting', text: '需要范围', question: '要整理哪个时间范围？' });
      } else if (turns === 2) e.report({ kind: 'failed', text: '示例中的临时失败' });
      else e.report({ kind: 'ready', text: '最近一年的复盘提纲：成果、问题、下一步。' });
    } },
  });
  agent.subscribe(event => { if (event.type === 'work.changed') trace.push(`${event.work.title}:${event.work.status}`); });
  agent.start();
}
try {
  open();
  const work = await agent.accept({ message: { id: 'request', conversationId: 'main', text: '整理复盘提纲' }, title: '复盘提纲', scope: '整理复盘提纲' });
  await tick(); await agent.receive({ id: 'hello', conversationId: 'main', text: '你好' }); await agent.flushConversation();
  assert(trace.includes('chat:你好')); assert.equal(agent.get(work.id).status, 'working');
  const other = await agent.accept({ message: { id: 'other', conversationId: 'main', text: '其他工作' }, title: '其他工作', scope: '其他工作' });
  agent.clarify({ id: 'unclear', conversationId: 'main', text: '继续' }, [work.id, other.id]);
  release(); await tick(); assert.equal(agent.get(work.id).status, 'attention');
  await agent.close(); db.close(); open();
  assert.equal(agent.get(work.id).status, 'attention');
  await agent.followUp(work.id, { id: 'answer', conversationId: 'main', text: '最近一年' }); await tick();
  assert.equal(agent.get(work.id).status, 'failed');
  agent.retry(work.id); await tick(); assert.equal(agent.get(work.id).status, 'ready');
  assert(notices.some(n => n.kind === 'clarification')); assert(notices.some(n => n.kind === 'result'));
  assert.equal(agent.get(work.id).attempts.length, 3);
  console.log(JSON.stringify({ status: 'passed', trace, notices: notices.map(n => ({ kind: n.kind, text: n.text })) }, null, 2));
} finally { await agent?.close(); db?.close(); rmSync(root, { recursive: true, force: true }); }
