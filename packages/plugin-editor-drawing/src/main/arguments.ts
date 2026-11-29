import { z } from 'zod';
import {
  DRAWING_OPERATION_EXAMPLES,
  drawingApplyFields,
} from '@ai-todo/contracts';

const numericFields = new Set([
  'x',
  'y',
  'width',
  'height',
  'fontSize',
  'strokeWidth',
  'opacity',
  'roughness',
]);
const applySchema = z.object(drawingApplyFields).strict();

/**
 * Normalize and validate drawing MCP arguments before the AI host invokes the
 * plugin. Product-specific validation stays with the editor that owns the
 * canvas protocol.
 */
export function parseDrawingApplyArguments(input: unknown) {
  const result = applySchema.safeParse(input);
  const converted: string[] = [];
  if (!result.success) {
    const issues = result.error.issues.map(issue => {
      const field = String(issue.path.at(-1));
      return `${issue.path.join('.') || 'request'}: ${issue.message}${
        numericFields.has(field)
          ? '；数值示例：262.92，不接受表达式、单位或非有限值'
          : ''
      }`;
    });
    const operations = (input as { operations?: unknown[] } | null)?.operations;
    const kinds = new Set(result.error.issues.flatMap(issue => {
      if (issue.path[0] !== 'operations' || typeof issue.path[1] !== 'number') {
        return [];
      }
      const kind = (
        operations?.[issue.path[1]] as { kind?: string } | undefined
      )?.kind;
      return kind && Object.hasOwn(DRAWING_OPERATION_EXAMPLES, kind)
        ? [kind as keyof typeof DRAWING_OPERATION_EXAMPLES]
        : [];
    }));
    const examples = [...kinds].map(kind => (
      `${kind} 格式：${JSON.stringify(DRAWING_OPERATION_EXAMPLES[kind])}`
    ));
    throw new Error(
      `绘图参数错误，本批次未执行：\n${issues.join('\n')}\n${
        examples.join('\n')
      }\n仅修正上述字段后重试；完整字段见 drawing-mcp/references/operations.md。不要添加其他 kind 的字段，也不要重建画布。`,
    );
  }

  const raw = input as {
    operations: Array<{
      kind: string;
      element?: Record<string, unknown>;
      changes?: Record<string, unknown>;
    }>;
  };
  raw.operations.forEach((operation, index) => {
    const field = operation.kind === 'add'
      ? 'element'
      : operation.kind === 'update'
        ? 'changes'
        : undefined;
    if (!field) return;
    for (const key of numericFields) {
      if (typeof operation[field]?.[key] === 'string') {
        converted.push(`operations.${index}.${field}.${key}`);
      }
    }
  });
  return { arguments: result.data, converted };
}
