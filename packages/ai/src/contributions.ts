import type { Context, Plugin } from '@ai-todo/kernel';
import {
  createRequestHandlerRegistry,
  type ContributionDisposer,
  type ContributionRegistry,
} from '@ai-todo/kernel';
import type {
  AICapabilityPack,
  AIContextContribution,
  AIMcpServerContribution,
  AIPermissionTier,
  AIPresentationContribution,
  AIPresentationResult,
  AIPromptFragmentContribution,
  AISkillContribution,
  AIToolContribution,
  AIToolDescriptor,
  AIToolExecutionContext,
  AIToolExecutionOutcome,
  AIToolPermissionPolicy,
  AIToolPermissionRequest,
  AITurnCapabilitySnapshot,
} from '@ai-todo/contracts';
import { APP_SERVICE_KEYS } from '@ai-todo/contracts';

type ContributionsById<T> = Record<string, T>;

const PERMISSION_TIERS: ReadonlySet<AIPermissionTier> = new Set([
  'auto',
  'notify-undo',
  'block',
]);

const TOOL_NAME = /^[a-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*$/;
const CONTRIBUTION_ID = /^[a-z][a-z0-9]*(?:[-._][a-z0-9]+)*$/;
const TOOL_PREFIX = /^(?:[a-z][A-Za-z0-9]*(?:_{1,2}[A-Za-z0-9]+)*_{0,2})?$/;

export class InvalidAIContributionError extends Error {
  readonly code = 'INVALID_AI_CONTRIBUTION';

  constructor(readonly detail: string) {
    super(`Invalid AI contribution: ${detail}`);
    this.name = 'InvalidAIContributionError';
  }
}

export interface AIContributionHostOptions {
  readonly authorizeTool?: AIToolPermissionPolicy;
}

export class AIContributionHost {
  private readonly tools = createRequestHandlerRegistry<
    ContributionsById<AIToolContribution>
  >();
  private readonly prompts = createRequestHandlerRegistry<
    ContributionsById<AIPromptFragmentContribution>
  >();
  private readonly skills = createRequestHandlerRegistry<
    ContributionsById<AISkillContribution>
  >();
  private readonly contexts = createRequestHandlerRegistry<
    ContributionsById<AIContextContribution>
  >();
  private readonly presentations = createRequestHandlerRegistry<
    ContributionsById<AIPresentationContribution>
  >();
  private readonly mcpServers = createRequestHandlerRegistry<
    ContributionsById<AIMcpServerContribution>
  >();
  private readonly listeners = new Set<() => void>();
  private readonly authorizeTool: AIToolPermissionPolicy;

  constructor(options: AIContributionHostOptions = {}) {
    this.authorizeTool =
      options.authorizeTool ??
      (async request => (
        request.tool.permissionTier === 'auto' ||
        await request.context.authorizeTool?.(
          request.tool.name,
          request.args,
          request.signal,
        ) === true
      ));
  }

  register(
    ctx: Context,
    pack: AICapabilityPack,
    label = 'AI capability pack',
  ): ContributionDisposer {
    const disposeEffect = ctx.effect(() => this.registerPack(pack), label);
    let active = true;
    return async () => {
      if (!active) return;
      active = false;
      await disposeEffect();
    };
  }

  registerPack(pack: AICapabilityPack): ContributionDisposer {
    this.validatePack(pack);
    const disposers: ContributionDisposer[] = [];

    try {
      this.registerGroup(
        disposers,
        this.tools,
        pack.tools?.map(tool => ({ id: tool.name, value: tool })) ?? [],
      );
      this.registerGroup(
        disposers,
        this.prompts,
        pack.prompts?.map(prompt => ({ id: prompt.id, value: prompt })) ?? [],
      );
      this.registerGroup(
        disposers,
        this.skills,
        pack.skills?.map(skill => ({ id: skill.id, value: skill })) ?? [],
      );
      this.registerGroup(
        disposers,
        this.contexts,
        pack.contexts?.map(context => ({ id: context.id, value: context })) ?? [],
      );
      this.registerGroup(
        disposers,
        this.presentations,
        pack.presentations?.map(presentation => ({
          id: presentation.id,
          value: presentation,
        })) ?? [],
      );
      this.registerGroup(
        disposers,
        this.mcpServers,
        pack.mcpServers?.map(server => ({ id: server.id, value: server })) ?? [],
      );
    } catch (error) {
      for (const dispose of disposers) void dispose();
      throw error;
    }
    this.emitChange();

    let active = true;
    return async () => {
      if (!active) return;
      active = false;
      for (const dispose of [...disposers].reverse()) {
        await dispose();
      }
      this.emitChange();
    };
  }

  activeTools(): readonly AIToolDescriptor[] {
    return this.tools.activeEntries()
      .map(({ value }) => this.describeTool(value))
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  activePrompts(): readonly AIPromptFragmentContribution[] {
    return this.prompts.activeEntries()
      .map(({ value }) => value)
      .sort((left, right) => (
        (left.order ?? 0) - (right.order ?? 0) ||
        left.id.localeCompare(right.id)
      ));
  }

  activeSkills(): readonly AISkillContribution[] {
    return this.skills.activeEntries()
      .map(({ value }) => value)
      .sort((left, right) => (
        left.name.localeCompare(right.name) ||
        left.id.localeCompare(right.id)
      ));
  }

  activeContexts(): readonly AIContextContribution[] {
    return this.contexts.activeEntries()
      .map(({ value }) => value)
      .sort((left, right) => (
        (left.order ?? 0) - (right.order ?? 0) ||
        left.id.localeCompare(right.id)
      ));
  }

  activeMcpServers(): readonly AIMcpServerContribution[] {
    return this.mcpServers.activeEntries()
      .map(({ value }) => value)
      .sort((left, right) => left.id.localeCompare(right.id));
  }

  turnSnapshot(): AITurnCapabilitySnapshot {
    return {
      tools: this.activeTools(),
      prompts: this.activePrompts(),
      skills: this.activeSkills(),
      contexts: this.activeContexts(),
      mcpServers: this.activeMcpServers(),
    };
  }

  snapshotPack(): AICapabilityPack {
    return {
      tools: this.tools.activeEntries().map(({ value }) => value),
      prompts: this.activePrompts(),
      skills: this.activeSkills(),
      contexts: this.activeContexts(),
      presentations: this.presentations.activeEntries().map(({ value }) => value),
      mcpServers: this.activeMcpServers(),
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async executeTool(
    toolName: string,
    args: unknown,
    context: AIToolExecutionContext,
  ): Promise<AIToolExecutionOutcome> {
    const tool = this.tools.get(toolName);
    if (!tool) {
      return {
        ok: false,
        toolName,
        code: 'ai_tool_unavailable',
        message: `Tool "${toolName}" is not active.`,
      };
    }

    const presentation = this.presentationFor(toolName);
    const call = presentation?.presentCall?.(args) ?? { toolName, args };
    const descriptor = this.describeTool(tool);
    const permissionRequest: AIToolPermissionRequest = {
      tool: descriptor,
      args,
      signal: context.signal,
      context,
    };

    let allowed: boolean;
    try {
      allowed = PERMISSION_TIERS.has(tool.permissionTier) &&
        await this.authorizeTool(permissionRequest);
    } catch {
      allowed = false;
    }

    if (!allowed) {
      return {
        ok: false,
        toolName,
        code: 'ai_tool_permission_denied',
        message: `Tool "${toolName}" was denied by the host permission policy.`,
        history: {
          toolName,
          call,
          result: presentation?.presentResult?.(args, {
            isError: true,
            error: 'permission_denied',
          }) ?? { ok: false, error: 'permission_denied' },
        },
      };
    }

    try {
      const value = await tool.execute(args, context);
      const content = tool.renderModelResult
        ? await tool.renderModelResult(value, context)
        : undefined;
      return {
        ok: true,
        toolName,
        value,
        ...(content === undefined ? {} : { content }),
        presentationMeta: presentation?.presentResult?.(args, {
          isError: false,
          value,
        }) ?? value,
        history: {
          toolName,
          call,
          result: presentation?.presentResult?.(args, {
            isError: false,
            value,
          }) ?? value,
        },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        toolName,
        code: 'ai_tool_execution_failed',
        message,
        history: {
          toolName,
          call,
          result: presentation?.presentResult?.(args, {
            isError: true,
            error: message,
          }) ?? { ok: false, error: message },
        },
      };
    }
  }

  private describeTool(tool: AIToolContribution): AIToolDescriptor {
    return {
      ...(tool.label === undefined ? {} : { label: tool.label }),
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      permissionTier: tool.permissionTier,
      ...(tool.prepareArguments === undefined
        ? {}
        : { prepareArguments: tool.prepareArguments }),
    };
  }

  private presentationFor(toolName: string): AIPresentationContribution | undefined {
    return this.presentations.activeEntries()
      .find(({ value }) => value.toolName === toolName)
      ?.value;
  }

  private registerGroup<T extends object>(
    disposers: ContributionDisposer[],
    registry: ContributionRegistry<ContributionsById<T>>,
    entries: readonly { id: string; value: T }[],
  ): void {
    if (!entries.length) return;
    disposers.push(registry.registerMany(entries));
  }

  private validatePack(pack: AICapabilityPack): void {
    for (const tool of pack.tools ?? []) {
      if (!TOOL_NAME.test(tool.name)) {
        throw new InvalidAIContributionError(`tool name "${tool.name}" is not stable`);
      }
      if (!tool.description.trim()) {
        throw new InvalidAIContributionError(`tool "${tool.name}" requires a description`);
      }
      if (!PERMISSION_TIERS.has(tool.permissionTier)) {
        throw new InvalidAIContributionError(
          `tool "${tool.name}" has no valid permission tier`,
        );
      }
      if (typeof tool.execute !== 'function') {
        throw new InvalidAIContributionError(`tool "${tool.name}" is not executable`);
      }
      if (
        tool.prepareArguments !== undefined &&
        typeof tool.prepareArguments !== 'function'
      ) {
        throw new InvalidAIContributionError(
          `tool "${tool.name}" has an invalid argument normalizer`,
        );
      }
      if (
        tool.renderModelResult !== undefined &&
        typeof tool.renderModelResult !== 'function'
      ) {
        throw new InvalidAIContributionError(
          `tool "${tool.name}" has an invalid result renderer`,
        );
      }
    }

    for (const prompt of pack.prompts ?? []) {
      if (!CONTRIBUTION_ID.test(prompt.id)) {
        throw new InvalidAIContributionError(`prompt id "${prompt.id}" is not stable`);
      }
      if (!prompt.content.trim()) {
        throw new InvalidAIContributionError(`prompt "${prompt.id}" is empty`);
      }
    }

    for (const skill of pack.skills ?? []) {
      if (!CONTRIBUTION_ID.test(skill.id) || !skill.name.trim()) {
        throw new InvalidAIContributionError(`skill "${skill.id}" is invalid`);
      }
      if (!skill.description.trim()) {
        throw new InvalidAIContributionError(`skill "${skill.id}" requires a description`);
      }
    }

    const contextCustomTypes = new Set(
      this.contexts.activeEntries().map(({ value }) => value.customType),
    );
    for (const context of pack.contexts ?? []) {
      if (!CONTRIBUTION_ID.test(context.id)) {
        throw new InvalidAIContributionError(
          `context id "${context.id}" is not stable`,
        );
      }
      if (!CONTRIBUTION_ID.test(context.customType)) {
        throw new InvalidAIContributionError(
          `context "${context.id}" has an invalid transcript type`,
        );
      }
      if (contextCustomTypes.has(context.customType)) {
        throw new InvalidAIContributionError(
          `context transcript type "${context.customType}" is already active`,
        );
      }
      if (typeof context.createSession !== 'function') {
        throw new InvalidAIContributionError(
          `context "${context.id}" cannot create a session`,
        );
      }
      contextCustomTypes.add(context.customType);
    }

    const presentationTargets = new Set(
      this.presentations.activeEntries().map(({ value }) => value.toolName),
    );
    for (const presentation of pack.presentations ?? []) {
      if (!CONTRIBUTION_ID.test(presentation.id)) {
        throw new InvalidAIContributionError(
          `presentation id "${presentation.id}" is not stable`,
        );
      }
      if (!TOOL_NAME.test(presentation.toolName)) {
        throw new InvalidAIContributionError(
          `presentation "${presentation.id}" targets an invalid tool name`,
        );
      }
      if (presentationTargets.has(presentation.toolName)) {
        throw new InvalidAIContributionError(
          `tool "${presentation.toolName}" already has an active presentation`,
        );
      }
      presentationTargets.add(presentation.toolName);
    }

    const serverIds = new Set(
      this.mcpServers.activeEntries().map(({ value }) => value.id),
    );
    for (const server of pack.mcpServers ?? []) {
      if (!CONTRIBUTION_ID.test(server.id)) {
        throw new InvalidAIContributionError(
          `MCP server id "${server.id}" is not stable`,
        );
      }
      if (serverIds.has(server.id)) {
        throw new InvalidAIContributionError(
          `MCP server "${server.id}" is already active`,
        );
      }
      if (!server.name.trim() || !server.version.trim()) {
        throw new InvalidAIContributionError(
          `MCP server "${server.id}" requires a name and version`,
        );
      }
      if (
        server.toolPrefix !== undefined &&
        !TOOL_PREFIX.test(server.toolPrefix)
      ) {
        throw new InvalidAIContributionError(
          `MCP server "${server.id}" has an invalid tool prefix`,
        );
      }
      if (
        server.timeoutMs !== undefined &&
        (
          !Number.isInteger(server.timeoutMs)
          || server.timeoutMs < 1_000
          || server.timeoutMs > 120_000
        )
      ) {
        throw new InvalidAIContributionError(
          `MCP server "${server.id}" has an invalid timeout`,
        );
      }
      if (
        server.prepareArguments !== undefined &&
        typeof server.prepareArguments !== 'function'
      ) {
        throw new InvalidAIContributionError(
          `MCP server "${server.id}" has an invalid argument normalizer`,
        );
      }
      if (
        server.permissionTier !== undefined &&
        typeof server.permissionTier !== 'function'
      ) {
        throw new InvalidAIContributionError(
          `MCP server "${server.id}" has an invalid permission classifier`,
        );
      }
      if (typeof server.start !== 'function') {
        throw new InvalidAIContributionError(
          `MCP server "${server.id}" is not startable`,
        );
      }
      serverIds.add(server.id);
    }
  }

  private emitChange(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // A stale observer must not roll back an atomic contribution change.
      }
    }
  }
}

export function createAICapabilityCatalogPlugin(): Plugin<unknown> {
  return {
    name: 'ai-capability-catalog',
    apply(ctx) {
      const host = new AIContributionHost();
      ctx.provide(APP_SERVICE_KEYS.aiTools, host);
      return () => undefined;
    },
  };
}

export type {
  AIPresentationResult,
};
