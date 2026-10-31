import { Type, type TSchema } from '@earendil-works/pi-ai';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { DomainToolDeps, DomainToolExecution, ToolServices } from './domain-types';
import { registerDomainTools } from './domain-tools';

interface Parameter { type: string; required?: boolean; description?: string; [key: string]: unknown }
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

export function businessParameterSchema(parameters: Record<string, Parameter>): TSchema {
  const properties: Record<string, TSchema> = {};
  for (const [name, parameter] of Object.entries(parameters)) {
    const { required, ...schema } = parameter;
    const property = Type.Unsafe(schema);
    properties[name] = required ? property : Type.Optional(property);
  }
  return Type.Object(properties);
}

/** Same business operations, registered directly as SDK custom tools. */
export function createSdkDomainTools(deps: DomainToolDeps, services: ToolServices, execution: Omit<DomainToolExecution, 'signal'>,
  authorize: (name: string, args: unknown, signal: AbortSignal) => Promise<boolean>,
  render: (blocks: unknown[], signal: AbortSignal) => Promise<Awaited<ReturnType<ToolDefinition['execute']>>['content']>,
): ToolDefinition[] {
  const definitions: BusinessDefinition[] = [];
  registerDomainTools({ register: definition => {
    definitions.push(definition as BusinessDefinition);
    return () => {};
  } }, definition => definition, deps, services);
  return definitions.map(definition => ({
    name: definition.name, label: definition.name, description: definition.description,
    parameters: businessParameterSchema(definition.parameters),
    execute: async (_callId, args, signal) => {
      const cancellation = signal ?? new AbortController().signal;
      cancellation.throwIfAborted();
      if (!await authorize(definition.name, args, cancellation)) throw new Error('User rejected tool execution');
      cancellation.throwIfAborted();
      const value = await definition.execute(args, { ...execution, signal: cancellation });
      const blocks = definition.output?.render?.(args, value) ?? [{ type: 'text', text: JSON.stringify(value) ?? '(no result)' }];
      return { content: await render(blocks, cancellation), details: definition.output?.presentationMeta?.(args, value) ?? value };
    },
  }));
}
