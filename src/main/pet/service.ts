import { BrowserWindow, screen } from 'electron';
import Database from 'better-sqlite3';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { PetAgent, type Execution, type Message, type Notice, type Report } from 'pet-agent';
import { SqliteRepository } from 'pet-agent/storage';
import { createMainTools, createWorkerTools } from 'pet-agent/pi';
import type { AIRuntime, AIRuntimeDeps } from '../ai/runtime';
import { register, okResult } from '../ipc/router';
import { registerInteractionHandlers } from '../ipc/interaction-handlers';
import type { PetSnapshot, PetChatMessage, PetCharacter } from '../../shared/pet-types';
import { logger } from '../logger';

interface HostState {
  enabled: boolean; character: PetCharacter; panelOpen: boolean; motion: boolean;
  conversationId: string; workers: Record<string, string>; messages: PetChatMessage[];
  notices: string[]; bounds?: { x: number; y: number };
}
const MAIN_PROMPT = `你是用户的桌宠主 Agent，小猫或小狗是你的外观。保持自然、简洁的连续对话。
简短请求直接回答；用户明确交办的长工作使用 pet_work_accept 后继续服务用户，不等待执行器。
pet_work_accept 创建的是内部执行工作，不是用户 Todo。普通聊天创建用户 Todo 仍必须遵守用户确认规则。
每条输入的真实 messageId 会在可信宿主信封中给出，调用承接或追加工具时使用它，不得虚构。
追加要求先查询 pet_work_list，明确指向时使用 pet_work_follow_up；有歧义时询问用户，不猜测。
执行器结果和问题自动到达。不要轮询、sleep 或长时间等待，不重复向用户报告例行进展。
用户要求停止时使用 pet_work_cancel。不要把执行器的草稿称为完成结果。`;
const WORKER_PROMPT = `你是桌宠的后台执行 Agent。完成当前授权工作并验证结果。不要扩大范围。
通过 pet_report 报告 progress/waiting/ready/blocked/failed。需要用户回答时填写 question。
工具权限由宿主执行，不能自行扩大。完成后必须报告 ready 和可用结果；真实受阻才报告 blocked。
执行记录不是用户 Todo。不要为报告或提问创建占位待办。`;
const BASE_TOOLS = ['read', 'read_image', 'grep', 'find', 'glob', 'ls', 'skill', 'skill_list', 'web_fetch', 'web_search', 'todo_list', 'todo_get', 'todo_search', 'todo_write', 'job_output', 'job_list', 'job_kill'];
const REQUESTABLE_TOOLS = ['write', 'edit', 'pwsh', 'bash', 'todo_create', 'todo_update', 'content_read', 'content_write', 'document_list', 'document_read', 'document_write', 'document_create', 'ask_user_question', 'ask_user_approval'];

/** Desktop host owns media/window/chat; pet-agent owns durable work coordination. */
export class PetService {
  private db: Database.Database;
  private host: HostState;
  private agent: PetAgent;
  private repository: SqliteRepository;
  private runtime?: Promise<AIRuntime>;
  private executions = new Map<string, Execution>();
  private win: BrowserWindow | null = null;
  private busy = 0;
  private dragTimer?: ReturnType<typeof setInterval>;
  private broadcastTimer?: ReturnType<typeof setTimeout>;
  private closed = false;
  constructor(private deps: AIRuntimeDeps, rootDir: string) {
    const dir = join(rootDir, 'pet-agent'); mkdirSync(dir, { recursive: true });
    this.db = new Database(join(dir, 'pet.sqlite'));
    this.db.pragma('journal_mode = WAL');
    this.db.exec('CREATE TABLE IF NOT EXISTS pet_host (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL)');
    const saved = this.db.prepare('SELECT json FROM pet_host WHERE id=1').get() as { json: string } | undefined;
    this.host = saved ? JSON.parse(saved.json) : { enabled: false, character: 'cat', panelOpen: false, motion: true,
      conversationId: '', workers: {}, messages: [], notices: [] };
    // Interrupted streamed replies stay visible and can be retried rather than masquerading as complete.
    for (const message of this.host.messages) if (message.pending) { message.pending = false; message.role = 'error'; message.text += '\n上次回复被中断，请重新发送。'; }
    if (this.host.enabled || this.host.conversationId) this.ensureMain();
    this.repository = new SqliteRepository(this.db);
    this.agent = new PetAgent({ repository: this.repository, concurrency: 2,
      policy: {
        accept: async request => {
          const original = this.host.messages.find(m => m.id === request.message.id && m.role === 'user');
          if (!original || original.text !== request.message.text) throw new Error('只能从真实用户消息承接工作');
          if (request.tools.some(name => ![...BASE_TOOLS, ...REQUESTABLE_TOOLS].includes(name))) throw new Error('请求了未注册的执行能力');
          return { scope: request.scope, tools: [...new Set([...BASE_TOOLS, ...request.tools])], reference: original.id };
        },
        followUp: async (work, message) => {
          // A user-selected work link explicitly continues that mandate; model-routed additions
          // remain subject to the worker scope instructions and the existing tool approval layer.
          return work.conversationId === message.conversationId && this.host.messages.some(m => m.id === message.id && m.role === 'user' && m.text === message.text);
        },
      },
      conversation: {
        respond: message => this.respond(message),
        notify: notice => this.notify(notice),
        close: async () => { if (this.runtime) await (await this.runtime).cancel(this.host.conversationId); },
      },
      executor: {
        run: execution => this.execute(execution),
        close: async () => { if (this.runtime) for (const id of Object.values(this.host.workers)) await (await this.runtime).cancel(id); },
      },
    });
    this.agent.subscribe(() => this.changed()); this.persist(); this.register();
    if (this.host.enabled) this.show();
    if (this.configured()) {
      this.agent.start();
      // Recover a renderer message committed just before its coordinator intake.
      const received = this.repository.read().messages;
      for (const message of this.host.messages) if (message.role === 'user' && !received[message.id]) {
        void this.agent.receive({ id: message.id, text: message.text, conversationId: this.host.conversationId, workId: message.workId })
          .catch(error => logger.warn(`Pet input recovery: ${(error as Error).message}`));
      }
    }
  }
  private ensureMain(): void {
    if (!this.host.conversationId || !this.deps.conversations.get(this.host.conversationId)) {
      this.host.conversationId = this.deps.conversations.create({ title: '桌宠 · 连续对话' }).id;
    }
  }
  private persist(): void { this.db.prepare('INSERT INTO pet_host(id,json) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json').run(JSON.stringify(this.host)); }
  private configured(): boolean {
    const endpoint = this.deps.getEndpoint();
    return !!endpoint && (!!endpoint.apiKey || this.deps.settings.get().provider === 'ollama');
  }
  private changed(): void {
    if (this.closed || this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = undefined;
      for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send('pet:changed', {});
    }, 60);
  }
  private getRuntime(): Promise<AIRuntime> {
    if (!this.runtime) {
      this.runtime = import('../ai/sdk-runtime').then(({ createSdkRuntime }) => createSdkRuntime(this.deps, {
        toolFilter: (id, name) => id === this.host.conversationId
          ? !['pwsh', 'bash', 'job_output'].includes(name)
          : name === 'pet_report' || (this.executions.get(id)?.work.authorization.tools.includes(name) ?? false),
        tools: id => id === this.host.conversationId ? createMainTools(this.agent, id) : this.executions.has(id) ? createWorkerTools({ ...this.executions.get(id)!, report: report => {
          // Resolve the live assignment at call time: cached SDK tools must not capture an old attempt.
          this.executions.get(id)?.report(report);
        } }) : [],
        systemPrompt: id => id === this.host.conversationId ? MAIN_PROMPT : WORKER_PROMPT,
      }));
      this.runtime.catch(() => { this.runtime = undefined; });
    }
    return this.runtime;
  }
  private snapshot(): PetSnapshot {
    return { enabled: this.host.enabled, character: this.host.character, panelOpen: this.host.panelOpen, motion: this.host.motion,
      conversationId: this.host.conversationId, messages: this.host.messages.slice(-250), busy: this.busy > 0,
      configured: this.configured(), sessionIds: [this.host.conversationId, ...Object.values(this.host.workers)],
      works: this.agent.list(this.host.conversationId).map(w => ({ id: w.id, title: w.title, status: w.status, question: w.question,
        summary: w.attempts.at(-1)?.reports.at(-1)?.text, attempts: w.attempts.length, updatedAt: w.updatedAt, conversationId: this.host.workers[w.id] ?? '' })),
    };
  }
  private async respond(message: Message): Promise<void> {
    const reply: PetChatMessage = { id: randomUUID(), role: 'assistant', text: '', createdAt: Date.now(), pending: true };
    this.host.messages.push(reply); this.busy++; this.persist(); this.changed();
    try {
      const runtime = await this.getRuntime();
      const result = await runtime.runTurn({ conversationId: message.conversationId, invocationId: reply.id,
        prompt: `[pet-agent:user-message:v1] ${JSON.stringify({ messageId: message.id, text: message.text })}`,
        onEvent: event => {
          const data = event.data as { chunk?: { type?: string; text?: string } } | undefined;
          if (event.type === 'assistant/chunk' && data?.chunk?.type === 'text-delta') { reply.text += data.chunk.text ?? ''; this.changed(); }
        },
      });
      reply.text = result.content || reply.text || '已处理。'; reply.tokensIn = result.tokensIn; reply.tokensOut = result.tokensOut;
    } catch (error) { reply.role = 'error'; reply.text = `回复未完成：${(error as Error).message}`; }
    finally { reply.pending = false; this.busy--; this.persist(); this.changed(); }
  }
  private async notify(notice: Notice): Promise<void> {
    if (this.host.notices.includes(notice.id)) return;
    // Deliver durable result directly. It remains readable even if the model is unavailable.
    this.host.messages.push({ id: notice.id, role: notice.kind === 'failure' ? 'error' : 'assistant', text: notice.text,
      createdAt: Date.now(), workId: notice.workId });
    this.host.notices.push(notice.id); this.persist(); this.changed();
    // Keep the main model informed without spending another model turn just to repeat a result.
    try { await (await this.getRuntime()).appendContext?.(this.host.conversationId, notice.id, JSON.stringify(notice)); }
    catch (error) { logger.warn(`Pet result context deferred: ${(error as Error).message}`); }
  }
  private async execute(execution: Execution): Promise<void> {
    let id = this.host.workers[execution.work.id];
    if (!id || !this.deps.conversations.get(id)) {
      id = this.deps.conversations.create({ title: `桌宠工作 · ${execution.work.title}` }).id;
      this.host.workers[execution.work.id] = id; this.persist();
    }
    this.executions.set(id, execution); this.changed();
    const runtime = await this.getRuntime();
    let outcome: Report | undefined;
    let handoff = false;
    const originalReport = execution.report;
    this.executions.set(id, { ...execution, report: report => {
      if (report.kind === 'progress') originalReport(report);
      else if (report.question || ['blocked','failed'].includes(report.kind)) { handoff = true; originalReport(report); }
      else outcome = report;
    } });
    try {
      let result = await runtime.runTurn({ conversationId: id, invocationId: execution.attemptId, signal: execution.signal,
        prompt: JSON.stringify({ workId: execution.work.id, authorization: execution.work.authorization,
          request: execution.work.inputs[0]?.text, previousReports: execution.work.attempts.flatMap(a => a.reports).slice(-10), inputs: execution.inputs }), onEvent: () => {},
      });
      // Keep shell background work in the same logical slot, with bounded host waits rather than model polling.
      const deadline = Date.now() + 30 * 60_000;
      while (!handoff && !execution.signal.aborted && runtime.backgroundJobs?.(id).some(j => ['running','stopping'].includes(j.status))) {
        do {
          if (Date.now() > deadline) { await runtime.cancel(id); throw new Error('后台工作超过 30 分钟，请检查后重试'); }
          await new Promise<void>(resolve => { const timer = setTimeout(done, 250); function done() { clearTimeout(timer); execution.signal.removeEventListener('abort', done); resolve(); } execution.signal.addEventListener('abort', done, { once: true }); });
        } while (!execution.signal.aborted && runtime.backgroundJobs?.(id).some(j => ['running','stopping'].includes(j.status)));
        if (!execution.signal.aborted) result = await runtime.runTurn({ conversationId: id, invocationId: execution.attemptId, signal: execution.signal,
          prompt: '后台工作已结束。读取 job_output 核对真实结果，继续当前工作并通过 pet_report 报告；不要把先前等待文字当作最终结果。', onEvent: () => {} });
      }
      if (handoff) await runtime.cancel(id);
      if (!execution.signal.aborted) {
        execution.acknowledge(execution.inputs.map(i => i.id));
        if (!handoff) {
          const report = outcome ?? { kind: 'ready' as const, text: result.content || '执行回合结束，未返回文本结果。' };
          const pending = this.agent.get(execution.work.id)?.inputs.some(input => !input.delivered);
          execution.report(pending && report.kind === 'ready' ? { kind: 'progress', text: report.text } : report);
        }
      }
    } finally { this.executions.delete(id); this.changed(); }
  }
  private register(): void {
    registerInteractionHandlers();
    register('pet.snapshot', () => { if (this.configured()) this.agent.start(); return okResult(this.snapshot()); });
    register('pet.configure', (_event, request) => {
      if (!request || typeof request !== 'object') throw new Error('无效设置');
      if (request.character !== undefined) { if (!['cat','dog'].includes(request.character)) throw new Error('未知角色'); this.host.character = request.character; }
      for (const key of ['enabled','panelOpen','motion'] as const) if (request[key] !== undefined) { if (typeof request[key] !== 'boolean') throw new Error('无效设置'); this.host[key] = request[key]!; }
      this.persist(); if (this.host.enabled) this.show(); else this.win?.hide(); this.fit(); this.changed(); return okResult(undefined);
    });
    register('pet.send', async (_event, request) => {
      if (!request || typeof request.text !== 'string' || !request.text.trim() || request.text.length > 100000 || typeof request.id !== 'string' || !request.id || request.id.length > 128) throw new Error('消息无效');
      if (!this.configured()) throw new Error('请先在 AI待办设置中配置模型');
      this.ensureMain();
      this.agent.start();
      if (this.host.messages.some(m => m.id === request.id)) return okResult(undefined);
      const message: Message = { id: request.id, conversationId: this.host.conversationId, text: request.text.trim(), workId: request.workId };
      this.host.messages.push({ id: message.id, role: 'user', text: message.text, createdAt: Date.now(), workId: request.workId }); this.persist(); this.changed();
      try { await this.agent.receive(message); }
      catch (error) { this.host.messages = this.host.messages.filter(m => m.id !== message.id); this.persist(); this.changed(); throw error; }
      return okResult(undefined);
    });
    register('pet.work', (_event, request) => {
      if (!request || !this.agent.get(request.id) || !['retry','cancel'].includes(request.action)) throw new Error('未知工作');
      this.agent.start(); if (request.action === 'cancel') this.agent.cancel(request.id); else this.agent.retry(request.id); return okResult(undefined);
    });
    register('pet.stop', async () => { if (this.runtime) await (await this.runtime).cancel(this.host.conversationId); return okResult(undefined); });
    register('pet.hit', (event, request) => { if (event.sender === this.win?.webContents) this.win.setIgnoreMouseEvents(!this.host.panelOpen && !request.hit, { forward: true }); return okResult(undefined); });
    register('pet.desktop.drag', (event, request) => {
      if (event.sender === this.win?.webContents) this.drag(request.active); return okResult(undefined);
    });
    register('pet.desktop.animation', () => okResult(undefined));
  }
  private show(): void {
    this.ensureMain(); this.persist();
    if (!this.win || this.win.isDestroyed()) {
      this.win = new BrowserWindow({ width: 300, height: 290, transparent: true, frame: false, resizable: false, alwaysOnTop: true,
        skipTaskbar: true, show: false, title: '桌宠', webPreferences: { preload: join(__dirname, '../preload/index.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
      this.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      this.win.webContents.on('will-navigate', event => event.preventDefault());
      this.win.once('ready-to-show', () => this.win?.show());
      const dev = process.env.ELECTRON_RENDERER_URL;
      void (dev ? this.win.loadURL(`${dev}/pet.html`) : this.win.loadURL('app://todo-list/pet.html'));
      const area = screen.getPrimaryDisplay().workArea;
      this.win.setPosition(this.host.bounds?.x ?? area.x + area.width - 330, this.host.bounds?.y ?? area.y + area.height - 320);
    }
    this.fit(); this.win.show();
  }
  private fit(): void {
    if (!this.win || this.win.isDestroyed()) return;
    const old = this.win.getBounds(), area = screen.getDisplayMatching(old).workArea;
    const width = this.host.panelOpen ? Math.min(460, area.width) : 300;
    const height = this.host.panelOpen ? Math.min(810, area.height) : 290;
    this.win.setBounds({ x: Math.max(area.x, Math.min(old.x + old.width - width, area.x + area.width - width)),
      y: Math.max(area.y, Math.min(old.y + old.height - height, area.y + area.height - height)), width, height });
    this.win.setIgnoreMouseEvents(false);
  }
  private drag(active: boolean): void {
    clearInterval(this.dragTimer); this.dragTimer = undefined;
    if (!active || !this.win) { if (this.win) { const { x, y } = this.win.getBounds(); this.host.bounds = { x, y }; this.persist(); } return; }
    const origin = screen.getCursorScreenPoint(), bounds = this.win.getBounds();
    this.dragTimer = setInterval(() => {
      if (!this.win || this.win.isDestroyed()) return;
      const cursor = screen.getCursorScreenPoint(), area = screen.getDisplayNearestPoint(cursor).workArea;
      this.win.setPosition(Math.max(area.x, Math.min(bounds.x + cursor.x - origin.x, area.x + area.width - bounds.width)),
        Math.max(area.y, Math.min(bounds.y + cursor.y - origin.y, area.y + area.height - bounds.height)));
    }, 16);
  }
  async close(): Promise<void> {
    clearInterval(this.dragTimer); clearTimeout(this.broadcastTimer);
    this.closed = true;
    try { await this.agent.close(); if (this.runtime) await (await this.runtime).dispose(); }
    catch (error) { logger.warn(`Pet shutdown: ${(error as Error).message}`); }
    finally { this.persist(); this.win?.destroy(); this.db.close(); }
  }
}
