import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { businessParameterSchema } from '../../src/main/ai/sdk-domain-tools';
import { Value } from 'typebox/value';

describe('drawing_draw tool registration', () => {
  it('accepts the actual nested parameter schema during AI startup', () => {
    const filename = resolve(__dirname, '../../src/main/ai/domain-tools.ts');
    const source = ts.createSourceFile(filename, readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true);
    let parameters: ts.Expression | undefined;
    const visit = (node: ts.Node): void => {
      if (ts.isObjectLiteralExpression(node)) {
        const properties = node.properties.filter(ts.isPropertyAssignment);
        const name = properties.find((p) => p.name.getText(source) === 'name');
        if (name && ts.isStringLiteral(name.initializer) && name.initializer.text === 'drawing_draw') {
          parameters = properties.find((p) => p.name.getText(source) === 'parameters')?.initializer;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(parameters).toBeDefined();
    // Read the production schema rather than maintaining a second schema in the test.
    const schema = runInNewContext(`(${parameters!.getText(source)})`);
    const converted = businessParameterSchema(schema);
    expect(Value.Check(converted, { todoId: 'fixture', nodes: [{ key: 'start', kind: 'ellipse', text: 'Start', column: 0, row: 0 }] })).toBe(true);
    expect(Value.Check(converted, { todoId: 'fixture', nodes: 'invalid' })).toBe(false);
  });
});
