import { describe, expect, it } from 'vitest';
import { businessParameterSchema } from '../../packages/desktop/app/main/ai/sdk-domain-tools';
import { Value } from 'typebox/value';
import { createDrawingAICapabilityPack } from '@ai-todo/plugin-editor-drawing/main';

describe('drawing_draw tool registration', () => {
  it('accepts the actual nested parameter schema during AI startup', () => {
    const pack = createDrawingAICapabilityPack({
      drawings: {} as never,
      host: {} as never,
    });
    const parameters = pack.tools?.find(tool => tool.name === 'drawing_draw')
      ?.parameters as Record<string, Parameters<typeof businessParameterSchema>[0][string]>;
    expect(parameters).toBeDefined();
    const converted = businessParameterSchema(parameters);
    expect(Value.Check(converted, { todoId: 'fixture', nodes: [{ key: 'start', kind: 'ellipse', text: 'Start', column: 0, row: 0 }] })).toBe(true);
    expect(Value.Check(converted, { todoId: 'fixture', nodes: 'invalid' })).toBe(false);
  });
});
