import { BrowserWindow } from 'electron';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Type } from './pi-schema-compat';
import { type AgentSession, type Skill, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import type {
  AIContextSession,
  AIContextTurn,
  AIPermissionTier,
} from '@ai-todo/contracts';
import type { AIRuntime, AIRuntimeDeps, HistoryTurn } from '../ai/runtime';
import { foldHistory, handlePreExecute } from './runtime';
import { createSdkSession } from './sdk-session';
import { createSdkTools } from './sdk-tools';
import {
  createSdkDomainTools,
  type SdkDomainTools,
} from './sdk-domain-tools';
import { createPiModel } from './pi-model';
import { piHistoryEvents } from './pi-events';
import { sessionEvents } from './session-events';
import { compactSdkHistory, runSdkPrompt } from './sdk-prompt';
import { SdkContextStatus } from './sdk-context-status';
import { piToolContent } from './pi-content';
import { encodeTaskCreationEnvelope } from '../../shared/task-creation';
import { tierFor } from '../../shared/permission-tiers';
import { globalSkillRoots } from '../ai/file-access';
import { isWithinWorkspace } from '../ai/path-guard';
import { handleUserQuestionRequest, handleUserApprovalRequest, drainPendingForConversation } from './interactions';
import { CanvasImageStore } from './image-store';
import { configuredShell } from './configured-sandbox';
import { BackgroundJobRegistry } from './background-jobs';
import { createBackgroundTools, withBackgroundShell } from './sdk-background-tools';
import { logger } from '../logger';
import { recordLocalCommand } from './sdk-command-history';
import { SdkSessionStorage } from './sdk-session-storage';
import { reviewAutoTool } from './auto-review';
import { connectMcpTools } from './sdk-mcp-tools';
import { approvalFailureMessage } from './approval-outcome';
import {
  buildSkillItems,
  contributedFileSkills,
  filterContributedSkills,
  loadSkillFilesFromRoots,
  mergeSkillCatalog,
} from './skill-catalog';
import { routeSlashCommand } from './slash-command-router';
import { bundledAIResourcePath, readBundledSystemPrompt } from './bundled-ai-resources';
import { replacePiAgentSystemPrompt, resolvePiAgentSystemPrompt } from './pi-system-prompt';

export interface SdkRuntimeOptions {
  toolFilter?: (conversationId: string, toolName: string) => boolean;
  tools?: (conversationId: string) => ToolDefinition[];
  systemPrompt?: (conversationId: string) => string;
}
export async function createSdkRuntime(deps: AIRuntimeDeps, options: SdkRuntimeOptions = {}): Promise<AIRuntime> {
  const dataDir = deps.dataDir;
  const workspace = deps.settings.getAIWorkspaceDir();
  await mkdir(workspace, { recursive: true });
  // SDK 自身的 agent 目录（内部状态）也放进工作区 —— 数据目录里只留
  // todos/ 与 ai-workspace/ 两样。
  const root = join(workspace, '.agent');
  const persona = await readBundledSystemPrompt();
  const automationInstructions = await readFile(bundledAIResourcePath('automation-execution.md'), 'utf8');
  const builtinSkillsDir = bundledAIResourcePath('skills');
  const images = new CanvasImageStore(join(workspace, 'images'));
  const storage = new SdkSessionStorage(workspace);
  const sessions = new Map<string, Promise<AgentSession>>();
  const sessionDomainTools = new Map<string, SdkDomainTools>();
  const sessionContexts = new Map<
    string,
    Array<{ contributionId: string; session: AIContextSession }>
  >();
  const turnContexts = new Map<string, AIContextTurn>();
  const sessionCapabilityVersions = new Map<string, number>();
  const contextStatuses = new Map<string, SdkContextStatus>();
  const active = new Map<string, { invocationId: string; controller: AbortController; done: Promise<void>; prompt: string; automation: boolean; automationFailure?: string; extraInput: number; extraOutput: number; denied: Set<string>; policyDenied: Map<string, string> }>();
  const rejectUnattendedInteraction = (id: string, reason: string) => {
    const run = active.get(id);
    if (!run?.automation) return;
    run.automationFailure = `自动化未执行完成：${reason}。请补充执行指令或调整该自动化的执行权限后重试。`;
    const error = new Error(run.automationFailure);
    run.controller.abort(error);
    throw error;
  };
  const presets = new Map<string, string>();
  let capabilityVersion = 0;
  let mcpConnections: Array<Awaited<ReturnType<typeof connectMcpTools>>> = [];
  let mcpConnectionVersion = -1;
  let mcpToolsPromise: Promise<
    Array<Awaited<ReturnType<typeof connectMcpTools>>>
  > | undefined;
  const closeMcpTools = async () => {
    const connections = mcpConnections.splice(0);
    await Promise.allSettled(connections.map(connection => connection.dispose()));
  };
  const disposeSessionContexts = async (id: string) => {
    turnContexts.delete(id);
    const contexts = sessionContexts.get(id) ?? [];
    sessionContexts.delete(id);
    for (const context of contexts) {
      try {
        context.session.bind?.(undefined);
        await context.session.dispose?.();
      } catch (error) {
        logger.warn(
          `AI context "${context.contributionId}" disposal failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  };
  const ensureMcpTools = () => {
    if (mcpConnectionVersion === capabilityVersion && mcpToolsPromise) {
      return mcpToolsPromise;
    }
    const version = capabilityVersion;
    mcpConnectionVersion = version;
    mcpToolsPromise = (async () => {
      await closeMcpTools();
      const servers = deps.aiTools.activeMcpServers();
      const results = await Promise.allSettled(
        servers.map(server => connectMcpTools(server)),
      );
      if (version !== capabilityVersion) {
        await Promise.allSettled(
          results.flatMap(result => (
            result.status === 'fulfilled' ? [result.value.dispose()] : []
          )),
        );
        return [];
      }
      for (const result of results) {
        if (result.status === 'rejected') {
          logger.warn(
            `AI MCP server failed to connect: ${
              result.reason instanceof Error
                ? result.reason.message
                : String(result.reason)
            }`,
          );
        }
      }
      mcpConnections = results.flatMap(result => (
        result.status === 'fulfilled' ? [result.value] : []
      ));
      return mcpConnections;
    })();
    return mcpToolsPromise;
  };
  const unsubscribeCapabilities = deps.aiTools.subscribe(() => {
    capabilityVersion++;
    mcpConnectionVersion = -1;
    mcpToolsPromise = undefined;
    void closeMcpTools();
  });
  const jobs = new BackgroundJobRegistry(async job => {
    const pending = sessions.get(job.ownerSession);
    if (job.status === 'killed' || !pending) return;
    try {
      const session = await pending;
      if (sessions.get(job.ownerSession) !== pending) return;
      await session.sendCustomMessage({ customType: 'background-job', content: `Background job ${job.id} ${job.status}. Read job_output for its result.`, display: true, details: job }, { triggerTurn: session.isStreaming, deliverAs: 'steer' });
    } catch (error) { logger.warn(`Background job notification failed: ${(error as Error).message}`); }
  });
  const currentPreset = (id: string) => presets.get(id) ?? deps.conversations.get(id)?.permissionPreset ?? 'auto';
  const applicationSkills = (): Skill[] => {
    const roots = [
      { dir: builtinSkillsDir, source: 'application' },
      ...globalSkillRoots().map(dir => ({ dir, source: 'application' })),
      { dir: join(workspace, '.agents', 'skills'), source: 'application' },
      { dir: join(workspace, '.pi', 'skills'), source: 'application' },
      ...deps.settings.get().skillDirs.map(dir => ({ dir, source: 'application' })),
    ];
    return loadSkillFilesFromRoots(roots);
  };
  const skills = (): Skill[] => mergeSkillCatalog(
    applicationSkills(),
    contributedFileSkills(deps.aiTools.activeSkills()),
  );
  const contributedSkills = () =>
    filterContributedSkills(
      skills(),
      deps.aiTools.activeSkills().filter(skill => !skill.filePath),
    );
  const contributedPrompt = () => {
    const prompts = deps.aiTools.activePrompts()
      .map(prompt => prompt.content.trim())
      .filter(Boolean);
    const skillInstructions = deps.aiTools.activeSkills()
      .map(skill => skill.instructions?.trim())
      .filter((value): value is string => !!value);
    return [...prompts, ...skillInstructions].join('\n');
  };
  const registrationServices = {
    get(name: string): unknown {
      if (name === 'attachments') return images;
      if (name === 'skills') {
        return {
          list: async () => buildSkillItems(
            skills(),
            contributedSkills(),
          ).map(skill => ({
            ...skill,
            invocation: { userInvocable: skill.userInvocable },
          })),
        };
      }
      if (name === 'llm') {
        return {
          resolveModel: async () => ({
            inputModalities: createPiModel(deps.getEndpoint()!, '').model.input,
          }),
          resolveModelInfo: async () => ({
            inputModalities: createPiModel(deps.getEndpoint()!, '').model.input,
          }),
        };
      }
      if (name === 'automation') return deps.getAutomationScheduler?.();
      return undefined;
    },
    async waterfall(_name: string, request: unknown) {
      return handleUserApprovalRequest(
        request as Parameters<typeof handleUserApprovalRequest>[0],
      );
    },
  };
  const domainTools = createSdkDomainTools(
    deps,
    registrationServices,
    deps.aiTools,
  );
  async function ensureSession(id: string): Promise<AgentSession> {
    let pending = sessions.get(id);
    if (!pending || sessionCapabilityVersions.get(id) !== capabilityVersion) {
      const previous = pending;
      sessionCapabilityVersions.set(id, capabilityVersion);
      pending = (async () => {
        if (previous) {
          // Publish the replacement promise before disposing the previous session.
          // Context reads and turn startup can arrive together.
          const session = await previous.catch(() => undefined);
          contextStatuses.get(id)?.dispose();
          contextStatuses.delete(id);
          session?.dispose();
          await disposeSessionContexts(id);
          const tools = sessionDomainTools.get(id);
          sessionDomainTools.delete(id);
          await tools?.dispose();
        }
        const endpoint = deps.getEndpoint(); if (!endpoint) throw new Error('请先配置模型');
        const sessionManager = await storage.get(id);
        const agent = { id, options: { provider: 'todo-list', model: endpoint.model }, session: { requestHeader: () => ({ config: { provider: 'todo-list', model: deps.getEndpoint()?.model } }) } };
        const approve = async (
          name: string,
          args: unknown,
          signal: AbortSignal,
          declaredTier?: AIPermissionTier,
        ): Promise<boolean> => {
          const approvalTier = declaredTier ?? tierFor(name);
          const settings = deps.settings.get();
          const signature = `${name}:${JSON.stringify(args)}`;
          if (active.get(id)?.denied.has(signature)) throw new Error('APPROVAL_NOT_GRANTED: 相同请求此前未获允许。停止该写入意图，不要重试或换工具试探。');
          const deniedByPolicy = active.get(id)?.policyDenied.get(signature);
          if (deniedByPolicy) throw new Error(deniedByPolicy);
          const shell = ['pwsh', 'powershell', 'bash'].includes(name);
          const ask = async (reason: string) => {
            rejectUnattendedInteraction(id, `${name} 需要额外确认（${reason}），后台运行无法等待确认`);
            const preview = JSON.stringify(shell ? { ...args as Record<string, unknown>, workingDirectory: workspace } : args, null, 2);
            const outcome = await handleUserApprovalRequest({ agent, toolName: name, reason, preview, signal });
            if (outcome === 'allowed-once') return true;
            active.get(id)?.denied.add(signature);
            throw new Error(approvalFailureMessage(outcome));
          };
          const policy = await handlePreExecute({ name, arguments: args }, async () => ({ kind: 'allow' }), { settings: deps.settings, currentPreset: () => currentPreset(id), workspace });
          if (policy.kind === 'deny') throw new Error(policy.reason);
          if (policy.kind === 'ask' && active.get(id)?.automation) return ask(policy.reason ?? '当前操作需要额外确认');
          const input = args as Record<string, unknown> | undefined;
          const path = input?.path ?? input?.file_path;
          const full = currentPreset(id) === 'danger-full-access';
          if (currentPreset(id) === 'read-only' && (['write', 'edit'].includes(name) || (name.startsWith('appLink_') && approvalTier === 'block'))) throw new Error('当前会话为只读模式，请先切换权限预设。');
          if (typeof path === 'string' && !isWithinWorkspace(workspace, path) && !full) {
            const readOnly = ['read', 'read_image', 'grep', 'find', 'glob', 'ls'].includes(name);
            if (!readOnly) throw new Error('PATH_OUTSIDE_WORKSPACE: 写入目标不在工作区内');
          }
          if (full || (!shell && approvalTier !== 'block') || ['skill', 'skill_list', 'find', 'glob', 'ls', 'ask_user_question', 'ask_user_approval'].includes(name)) return true;
          if (currentPreset(id) === 'auto') {
            if (active.get(id)?.denied.size || active.get(id)?.policyDenied.size) return ask('本轮已有操作被拒绝，请人工核对本次调用参数后决定。');
            const endpoint = deps.getEndpoint();
            if (!endpoint) throw new Error('模型未配置');
            const review = await reviewAutoTool({ endpoint, userAgent: settings.userAgent, intent: active.get(id)?.prompt ?? '', workspace, name, args, signal });
            const run = active.get(id); if (run) { run.extraInput += review.tokensIn; run.extraOutput += review.tokensOut; }
            if (review.decision === 'allow') return true;
            if (review.decision === 'deny') {
              const reason = `Auto 拒绝本次操作：${review.reason}`;
              active.get(id)?.policyDenied.set(signature, reason);
              throw new Error(reason);
            }
            return ask(review.reason);
          }
          return ask(policy.kind === 'ask' && policy.reason ? policy.reason : '当前权限预设要求你确认本次操作。');
        };
        const services = {
          ...registrationServices,
          async waterfall(_name: string, request: unknown) {
            rejectUnattendedInteraction(id, '当前操作需要额外授权');
            return handleUserApprovalRequest(request as Parameters<typeof handleUserApprovalRequest>[0]);
          },
        };
        const tools = await domainTools.createForSession(
          { agent },
          approve,
          async (blocks, signal) => piToolContent(blocks as never, images as never, signal),
          services,
        );
        const contextSessions = deps.aiTools.activeContexts().map(
          contribution => ({
            contribution,
            session: contribution.createSession(),
          }),
        );
        let createdSession: AgentSession | undefined;
        try {
          for (const mcp of await ensureMcpTools()) {
            tools.push(...mcp.tools(
              approve,
              () => !!deps.getEndpoint()?.supportsImageInput,
            ));
          }
          tools.push(...createBackgroundTools(jobs, id));
          tools.push({ name: 'todo_write', label: '更新执行计划', description: 'Maintain the assistant internal execution checklist. This does not create or modify user tasks.', parameters: Type.Object({ todos: Type.Array(Type.Object({ content: Type.String(), status: Type.Union([Type.Literal('pending'), Type.Literal('in_progress'), Type.Literal('completed')]) })) }), execute: async (_callId, args) => {
            sessionManager.appendCustomEntry('assistant-plan', args);
            return { content: [{ type: 'text', text: JSON.stringify(args) }], details: args };
          } });
          const builtins = createSdkTools(workspace, { powershell: process.platform === 'win32'
            ? configuredShell(deps.settings, dataDir, workspace, () => currentPreset(id) !== 'read-only')
            : undefined });
          for (const builtin of builtins) {
            const original = ['powershell', 'bash'].includes(builtin.name) ? withBackgroundShell(builtin, jobs, id, () => active.get(id)?.invocationId) : builtin;
            const name = original.name === 'powershell' ? 'pwsh' : original.name;
            tools.push({ ...original, name, execute: async (callId, args, signal, update, context) => {
              const cancellation = signal ?? new AbortController().signal;
              if (!await approve(name, args, cancellation)) throw new Error('User rejected tool execution');
              const result = await original.execute(callId, args, cancellation, update, context);
              if (result.content.some(block => block.type === 'image') && !deps.getEndpoint()?.supportsImageInput) throw new Error('当前模型不支持图片输入，请切换支持视觉的模型。');
              return result;
            } } as ToolDefinition);
          }
          const read = builtins.find(tool => tool.name === 'read')!;
          tools.push({ name: 'read_image', label: '读取图片', description: 'Read a real image file using Pi native image support.', parameters: Type.Object({ file_path: Type.String() }), execute: async (callId, args, signal, update, context) => {
            if (!deps.getEndpoint()?.supportsImageInput) throw new Error('当前模型不支持图片输入，请切换支持视觉的模型。');
            const cancellation = signal ?? new AbortController().signal;
            const input = { path: (args as { file_path: string }).file_path };
            if (!await approve('read_image', input, cancellation)) throw new Error('User rejected tool execution');
            return read.execute(callId, input, cancellation, update, context);
          } });
          const find = builtins.find(tool => tool.name === 'find')!;
          tools.push({ name: 'glob', label: '查找文件', description: 'Find files by glob pattern.', parameters: Type.Object({ pattern: Type.String(), path: Type.Optional(Type.String()) }), execute: async (callId, args, signal, update, context) => {
            const cancellation = signal ?? new AbortController().signal;
            if (!await approve('glob', args, cancellation)) throw new Error('User rejected tool execution');
            return find.execute(callId, args, cancellation, update, context);
          } });
          tools.push({ name: 'ask_user_question', label: '提问', description: 'Ask the user to clarify intent or confirm a drafted task. Never invent task ids.', parameters: Type.Object({ questions: Type.Array(Type.Object({ id: Type.String(), question: Type.String(), header: Type.Optional(Type.String()), options: Type.Optional(Type.Array(Type.Object({ label: Type.String(), description: Type.Optional(Type.String()) }))) })) }), execute: async (_callId, args, signal) => {
            rejectUnattendedInteraction(id, '执行所需信息不完整，模型请求用户补充信息');
            const result = await handleUserQuestionRequest({ ...args as { questions: Parameters<typeof handleUserQuestionRequest>[0]['questions'] }, agent, signal });
            return { content: [{ type: 'text', text: JSON.stringify(result) }], details: result };
          } });
          tools.push({ name: 'skill', label: '技能', description: 'Load instructions of a real skill listed by skill_list.', parameters: Type.Object({ name: Type.String() }), execute: async (_callId, args) => {
            const name = (args as { name: string }).name;
            const skill = skills().find(value => value.name === name);
            if (skill) {
              return {
                content: [{
                  type: 'text',
                  text: `Skill directory: ${dirname(skill.filePath)}\n\n${await readFile(skill.filePath, 'utf8')}`,
                }],
                details: { name: skill.name, path: skill.filePath },
              };
            }
            const contributed = contributedSkills().find(value => value.name === name);
            const contributedInstructions = contributed?.filePath
              ? `Skill directory: ${dirname(contributed.filePath)}\n\n${await readFile(contributed.filePath, 'utf8')}`
              : contributed?.instructions;
            if (!contributed || !contributedInstructions) {
              throw new Error('未知技能，请先调用 skill_list');
            }
            return {
              content: [{ type: 'text', text: contributedInstructions }],
              details: {
                name: contributed.name,
                source: contributed.source ?? 'plugin',
                ...(contributed.filePath ? { path: contributed.filePath } : {}),
              },
            };
          } });
          tools.push(...(options.tools?.(id) ?? []));
          if (options.toolFilter) for (let index = tools.length - 1; index >= 0; index--) if (!options.toolFilter(id, tools[index].name)) tools.splice(index, 1);
          const sessionPersona = resolvePiAgentSystemPrompt(persona, deps.settings.get().systemPrompt);
          const created = await createSdkSession({ cwd: workspace, agentDir: root, endpoint, userAgent: deps.settings.get().userAgent, systemPrompt: [sessionPersona, contributedPrompt(), options.systemPrompt?.(id) ?? ''].filter(Boolean).join('\n'), tools, sessionManager, skillCatalog: skills,
            extensions: [pi => {
              pi.on('before_agent_start', event => {
                const { shellExecutionMode, sandboxNetworkMode } = deps.settings.get();
                const shellPolicy = shellExecutionMode === 'direct'
                  ? '直接执行（子进程使用 Windows 用户的文件系统与网络权限）'
                  : sandboxNetworkMode === 'outbound'
                    ? '沙箱执行（MXC 隔离，网络策略为允许出站联网）'
                    : '沙箱执行（MXC 隔离，网络策略为离线隔离）';
                const turnPersona = resolvePiAgentSystemPrompt(
                  persona,
                  deps.settings.get().systemPrompt,
                );
                const turnPrompt = replacePiAgentSystemPrompt(
                  event.systemPrompt,
                  sessionPersona,
                  turnPersona,
                );
                return { systemPrompt: `${turnPrompt}\n当前 PowerShell 执行方式：${shellPolicy}。${active.get(id)?.automation ? `\n${automationInstructions}` : ''}` };
              });
              pi.on('context', async event => {
                const turn = turnContexts.get(id);
                if (!turn || turn.signal.aborted) return undefined;
                const messages = [...event.messages];
                for (const context of contextSessions) {
                  let content: string | undefined;
                  try {
                    content = await context.session.read(turn);
                  } catch (error) {
                    logger.warn(
                      `AI context "${context.contribution.id}" read failed: ${
                        error instanceof Error ? error.message : String(error)
                      }`,
                    );
                  }
                  if (!content || turn.signal.aborted) continue;
                  messages.push({
                    role: 'custom' as const,
                    customType: context.contribution.customType,
                    content,
                    display: false,
                    timestamp: Date.now(),
                  });
                }
                return messages.length === event.messages.length
                  ? undefined
                  : { messages };
              });
            }],
          });
          createdSession = created.session;
          sessionContexts.set(
            id,
            contextSessions.map(context => ({
              contributionId: context.contribution.id,
              session: context.session,
            })),
          );
          contextStatuses.set(id, new SdkContextStatus(created.session, context => {
            for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send('ai:context', { conversationId: id, context });
          }));
          sessionDomainTools.set(id, tools);
          return created.session;
        } catch (error) {
          createdSession?.dispose();
          for (const context of contextSessions) {
            context.session.bind?.(undefined);
            await context.session.dispose?.();
          }
          await tools.dispose();
          throw error;
        }
      })();
      sessions.set(id, pending);
      pending.catch(() => { if (sessions.get(id) === pending) sessions.delete(id); });
    }
    return pending;
  }
  const runtime: AIRuntime = {
    async appendContext(id, noticeId, text) {
      const session = await (sessions.get(id) ?? ensureSession(id));
      const exists = session.sessionManager.getEntries().some(entry => entry.type === 'custom_message' && entry.customType === 'pet-agent-report' && (entry.details as { noticeId?: string } | undefined)?.noticeId === noticeId);
      if (!exists) await session.sendCustomMessage({ customType: 'pet-agent-report', content: text, display: false, details: { noticeId } }, { triggerTurn: false });
    },
    isConversationRunning: id => active.has(id), backgroundJobs: id => jobs.list(id),
    async contextUsage(id) { if (!deps.conversations.get(id)) return undefined; await (sessions.get(id) ?? ensureSession(id)); return contextStatuses.get(id)?.snapshot(); },
    skillCatalog: async () => buildSkillItems(
      skills(),
      contributedSkills(),
    ),
    commandCatalog: async () => [{ name: 'help', description: '查看命令' }, { name: 'skills', description: '查看技能' }, { name: 'compact', description: '压缩模型上下文' }, { name: 'automations', description: '查看自动化' }],
    async runTurn(options) {
      const { conversationId: id, signal, onEvent, invocationId } = options;
      while (active.has(id)) await active.get(id)!.done;
      const controller = new AbortController(); let release!: () => void;
      active.set(id, { invocationId, controller, done: new Promise<void>(resolve => { release = resolve; }), prompt: options.prompt, automation: options.automation === true, extraInput: 0, extraOutput: 0, denied: new Set(), policyDenied: new Map() });
      const abort = () => controller.abort(signal?.reason);
      signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
      let session: AgentSession | undefined;
      const abortSession = () => { session?.abortCompaction(); void session?.abort(); };
      controller.signal.addEventListener('abort', abortSession, { once: true });
      try {
        session = await ensureSession(id); controller.signal.throwIfAborted();
        const turnContext: AIContextTurn = {
          conversationId: id,
          automation: options.automation === true,
          signal: controller.signal,
        };
        turnContexts.set(id, turnContext);
        for (const context of sessionContexts.get(id) ?? []) {
          context.session.bind?.(turnContext);
        }
        const endpoint = deps.getEndpoint(); if (!endpoint) throw new Error('模型未配置');
        const configuration = createPiModel(endpoint, deps.settings.get().userAgent);
        session.settingsManager.applyOverrides({ compaction: { reserveTokens: Math.ceil(configuration.model.contextWindow * 0.2) } });
        session.modelRuntime.registerProvider('todo-list', { baseUrl: endpoint.baseUrl, apiKey: endpoint.apiKey || 'local', api: configuration.model.api, models: [configuration.model], streamSimple: configuration.streamFn });
        await session.setModel(configuration.model);
        const command = options.intent === 'create-task' || !options.prompt.trim().startsWith('/')
          ? { kind: 'text' as const }
          : routeSlashCommand(options.prompt, {
              isSkill: name =>
                skills().some(skill => skill.name === name) ||
                contributedSkills().some(skill => skill.name === name),
            });
        if (command.kind === 'builtin') {
          let content: string;
          const builtin = command.command;
          if (builtin === '/compact') {
            const hasModelHistory = session.agent.state.messages.some(message => message.role === 'assistant' && message.model !== 'app-command');
            if (!hasModelHistory) content = 'No compactable history';
            else {
              await compactSdkHistory(session, options.prompt.trim().slice(builtin.length).trim() || undefined, onEvent);
              content = 'Pi 已完成上下文压缩，摘要已生效，原始历史记录保留。';
            }
          }
          else if (builtin === '/skills') content = buildSkillItems(
            skills(),
            contributedSkills(),
          ).map(skill => `${skill.name} — ${skill.description}`).join('\n')
            || '暂无可用技能。';
          else if (builtin === '/automations') {
            const automation = deps.getAutomationScheduler?.();
            content = automation
              ? JSON.stringify(automation.snapshot())
              : '自动化服务不可用。';
          }
          else content = (await runtime.commandCatalog()).map(item => `/${item.name} — ${item.description}`).join('\n');
          controller.signal.throwIfAborted();
          recordLocalCommand(session, options.prompt, content, configuration.model.api);
          onEvent({ type: 'assistant/chunk', data: { chunk: { type: 'text-delta', text: content } } });
          onEvent({ type: 'step/end' });
          return { content, tokensIn: 0, tokensOut: 0 };
        }
        if (command.kind === 'skill') {
          await session.reload();
          controller.signal.throwIfAborted();
        }
        const { content, tokensIn, tokensOut } = await runSdkPrompt(session,
          options.intent === 'create-task' ? encodeTaskCreationEnvelope(options.prompt) : options.prompt,
          controller.signal, onEvent, options.automation === true);
        const conversation = deps.conversations.get(id);
        if (conversation && /^新对话(?:\s|$)/.test(conversation.title)) {
          const title = options.prompt.trim().split('\n')[0]?.slice(0, 36);
          if (title) deps.conversations.rename(id, title);
        }
        const extra = active.get(id)!;
        if (extra.automationFailure) throw new Error(extra.automationFailure);
        return { content, tokensIn: tokensIn + extra.extraInput, tokensOut: tokensOut + extra.extraOutput };
      } finally {
        turnContexts.delete(id);
        for (const context of sessionContexts.get(id) ?? []) {
          try {
            context.session.bind?.(undefined);
          } catch (error) {
            logger.warn(
              `AI context "${context.contributionId}" unbind failed: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
          }
        }
        signal?.removeEventListener('abort', abort);
        controller.signal.removeEventListener('abort', abortSession);
        drainPendingForConversation(id);
        active.delete(id);
        release();
      }
    },
    async cancel(id, invocationId) {
      const running = active.get(id);
      const stopAgent = !invocationId || running?.invocationId === invocationId;
      if (stopAgent) { running?.controller.abort(); drainPendingForConversation(id); }
      const stopJobs = jobs.stopConversation(id, invocationId);
      const current = sessions.get(id); if (stopAgent && current) { const session = await current; session.abortCompaction(); await session.abort(); }
      await Promise.all([stopJobs, stopAgent ? running?.done : undefined]);
    },
    async steer(id, invocationId, text) { const run = active.get(id); const pending = sessions.get(id); if (run?.invocationId !== invocationId || !pending) return false; await (await pending).steer(text); run.prompt += `\nLatest user steering: ${text}`; return true; },
    async loadHistory({ conversationId: id }): Promise<HistoryTurn[]> {
      if (!deps.conversations.get(id)) throw new Error('会话不存在');
      const current = sessions.get(id);
      const session = current ? await current : undefined;
      const entries = session ? session.sessionManager.getEntries() : (await storage.get(id)).getEntries();
      return foldHistory(sessionEvents(
        entries,
        piHistoryEvents,
        session ? name => session.getToolDefinition(name)?.label : undefined,
      ));
    },
    async disposeConversation(id) {
      await runtime.cancel(id);
      contextStatuses.get(id)?.dispose();
      contextStatuses.delete(id);
      const current = sessions.get(id);
      try {
        if (current) (await current).dispose();
      } finally {
        sessions.delete(id);
        sessionCapabilityVersions.delete(id);
        const domainTools = sessionDomainTools.get(id);
        sessionDomainTools.delete(id);
        await domainTools?.dispose();
      }
      await disposeSessionContexts(id);
      await storage.forget(id);
      await jobs.removeConversation(id);
      presets.delete(id);
    },
    async removeSession(id) { await runtime.disposeConversation(id); await storage.remove(id); return { removed: true }; },
    permissionPresetCatalog: () => ({ defaultPreset: 'auto', options: [{ value: 'auto', name: 'Auto' }, { value: 'read-only', name: '只读' }, { value: 'workspace-write', name: '工作区读写' }, { value: 'danger-full-access', name: '完全访问' }] }),
    currentPermissionPreset: id => currentPreset(id),
    applyPermissionPreset(id, preset) { presets.set(id, preset); return true; },
    pinPermissionPreset() { return true; },
    async dispose() {
      try { await Promise.all([...sessions.keys()].map(id => runtime.disposeConversation(id))); }
      finally {
        for (const id of sessions.keys()) drainPendingForConversation(id);
        unsubscribeCapabilities();
        await Promise.all([...sessionDomainTools.values()].map(tools => tools.dispose()));
        sessionDomainTools.clear();
        await Promise.all([...sessionContexts.keys()].map(disposeSessionContexts));
        await domainTools.dispose();
        mcpToolsPromise = undefined;
        await closeMcpTools();
      }
    },
  };
  return runtime;
}
