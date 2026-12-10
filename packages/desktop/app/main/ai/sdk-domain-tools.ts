import {
  Type,
  type TProperties,
  type TSchema,
} from './pi-schema-compat';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import type {
  AICapabilityPack,
  AIToolContribution,
  AIToolContributionService,
  AIToolExecutionContext,
} from '@ai-todo/contracts';
import type { DomainToolDeps, DomainToolExecution, ToolServices } from './domain-types';
import { registerDomainTools } from './domain-tools';
import { tierFor } from '../../shared/permission-tiers';
import {
  presentToolCall,
  presentToolResult,
} from '../../shared/tool-presentation';

interface Parameter {
  type: string;
  required?: boolean;
  description?: string;
  [key: string]: unknown;
}

interface BusinessDefinition {
  name: string;
  description: string;
  parameters: Record<string, Parameter>;
  // Business tools have heterogeneous argument and result shapes.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  execute(args: any, context: DomainToolExecution): Promise<any>;
  output?: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    render?(args: any, value: any): unknown[];
    presentationMeta?(args: unknown, value: unknown): unknown;
  };
}

export type SdkDomainTools = ToolDefinition[] & {
  dispose(): Promise<void>;
};

export interface SdkDomainToolsRuntime {
  createForSession(
    execution: Omit<DomainToolExecution, 'signal'>,
    authorize: (
      name: string,
      args: unknown,
      signal: AbortSignal,
    ) => Promise<boolean>,
    render: (
      blocks: unknown[],
      signal: AbortSignal,
    ) => Promise<Awaited<ReturnType<ToolDefinition['execute']>>['content']>,
    services: ToolServices,
  ): Promise<SdkDomainTools>;
  dispose(): Promise<void>;
}

export function businessParameterSchema(parameters: Record<string, Parameter>): TSchema {
  const properties: Record<string, TSchema | ReturnType<typeof Type.Optional>> = {};
  for (const [name, parameter] of Object.entries(parameters)) {
    const { required, ...schema } = parameter;
    const property = Type.Unsafe(schema);
    properties[name] = required ? property : Type.Optional(property);
  }
  return Type.Object(properties as TProperties);
}

function descriptorParameterSchema(parameters: unknown): TSchema {
  if (
    parameters &&
    typeof parameters === 'object' &&
    !Array.isArray(parameters) &&
    (parameters as { type?: unknown }).type === 'object' &&
    Object.hasOwn(parameters, 'properties')
  ) {
    return Type.Unsafe(parameters as TSchema);
  }
  return businessParameterSchema(
    (parameters ?? {}) as Record<string, Parameter>,
  );
}

function renderJson(_args: unknown, value: unknown): { type: 'text'; text: string }[] {
  return [{
    type: 'text',
    text: value === undefined ? '(no result)' : JSON.stringify(value, null, 2),
  }];
}

function domainExecution(
  context: AIToolExecutionContext,
): DomainToolExecution {
  return {
    signal: context.signal as AbortSignal,
    ...(context.services ? { services: context.services } : {}),
    ...(context.agent
      ? {
          agent: {
            ...(context.agent.id ? { id: context.agent.id } : {}),
            options: {
              provider: context.agent.provider,
              model: context.agent.model,
            },
            session: {
              requestHeader: () => ({
                config: {
                  provider: context.agent?.provider,
                  model: context.agent?.model,
                },
              }),
            },
          },
        }
      : {}),
  };
}

const domainPacks = new WeakMap<AIToolContributionService, {
  consumers: number;
  dispose: () => void | Promise<void>;
}>();

/**
 * Registers the core domain capability pack once in the Cordis-owned AI
 * registry and creates per-session Pi adapters that always resolve the active
 * contribution at execution time.
 */
export function createSdkDomainTools(
  deps: DomainToolDeps,
  services: ToolServices,
  capabilities: AIToolContributionService,
): SdkDomainToolsRuntime {
  const definitions: BusinessDefinition[] = [];
  registerDomainTools(
    {
      register(definition) {
        definitions.push(definition as BusinessDefinition);
        return () => undefined;
      },
    },
    definition => definition,
    deps,
    services,
  );

  const pack: AICapabilityPack = {
    tools: definitions.map(definition => ({
      name: definition.name,
      label: definition.name,
      description: definition.description,
      parameters: definition.parameters,
      permissionTier: tierFor(definition.name),
      execute: (args: unknown, context: AIToolExecutionContext) => (
        definition.execute(args, domainExecution(context))
      ),
      renderModelResult: (value: unknown) => (
        definition.output?.render?.(undefined, value) ?? renderJson(undefined, value)
      ),
    } satisfies AIToolContribution)),
    presentations: definitions.map(definition => ({
      id: `domain-${definition.name.toLowerCase().replaceAll('_', '-')}`,
      toolName: definition.name,
      presentCall: (args: unknown) => presentToolCall(definition.name, args),
      presentResult: (args: unknown, result) => presentToolResult(
        definition.name,
        args,
        result.isError
          ? result.error
          : definition.output?.presentationMeta?.(undefined, result.value) ??
            result.value,
        !result.isError,
      ),
    })),
  };

  let registration: ReturnType<typeof domainPacks.get>;
  const ensureRegistered = (): void => {
    if (registration) return;
    // Chat and pet sessions share the Cordis registry and the core tool pack.
    registration = domainPacks.get(capabilities);
    if (!registration) {
      registration = { consumers: 0, dispose: capabilities.registerPack(pack) };
      domainPacks.set(capabilities, registration);
    }
    registration.consumers++;
  };

  const createForSession: SdkDomainToolsRuntime['createForSession'] = async (
    execution,
    authorize,
    render,
    sessionServices,
  ) => {
    ensureRegistered();
    const tools = capabilities.activeTools().map(descriptor => ({
      name: descriptor.name,
      label: descriptor.label ?? descriptor.name,
      description: descriptor.description,
      parameters: descriptorParameterSchema(descriptor.parameters),
      prepareArguments: descriptor.prepareArguments,
      execute: async (
        _callId: string,
        args: unknown,
        signal?: AbortSignal,
      ) => {
        const cancellation = signal ?? new AbortController().signal;
        cancellation.throwIfAborted();
        const outcome = await capabilities.executeTool(descriptor.name, args, {
          signal: cancellation,
          agent: {
            ...(execution.agent?.id ? { id: execution.agent.id } : {}),
            provider: execution.agent?.options.provider,
            model: execution.agent?.options.model,
          },
          services: sessionServices,
          authorizeTool: (name, toolArgs, toolSignal) => (
            authorize(name, toolArgs, toolSignal as AbortSignal)
          ),
        });
        if (!outcome.ok) {
          if (outcome.code === 'ai_tool_permission_denied') {
            throw new Error('User rejected tool execution');
          }
          if (outcome.code === 'ai_tool_unavailable') {
            throw new Error(`Tool "${descriptor.name}" is not active.`);
          }
          throw new Error(outcome.message);
        }
        const blocks = outcome.content === undefined
          ? renderJson(undefined, outcome.value)
          : outcome.content;
        return {
          content: await render(blocks as unknown[], cancellation),
          details: outcome.value,
        };
      },
    } as ToolDefinition));

    return Object.assign(tools, {
      async dispose(): Promise<void> {
        // The pack is runtime-owned. Session disposal must not remove tools that
        // other conversations may still be using.
      },
    });
  };

  return {
    createForSession,
    async dispose(): Promise<void> {
      const current = registration;
      registration = undefined;
      if (!current || --current.consumers > 0) return;
      domainPacks.delete(capabilities);
      await current.dispose();
    },
  };
}
