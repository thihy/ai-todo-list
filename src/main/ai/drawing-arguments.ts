import { z } from 'zod';
import { drawingApplyFields } from '../../shared/drawing-engine-schema';

const numericFields = new Set(['x', 'y', 'width', 'height', 'fontSize', 'strokeWidth', 'opacity', 'roughness']);
const applySchema = z.object(drawingApplyFields).strict();

export function parseDrawingApplyArguments(input: unknown) {
  const result = applySchema.safeParse(input);
  const converted: string[] = [];
  if (!result.success) {
    const issues = result.error.issues.map(issue => `${issue.path.join('.') || 'request'}: ${issue.message}${numericFields.has(String(issue.path.at(-1))) ? '；数值示例：262.92，不接受表达式、单位或非有限值' : ''}`);
    throw new Error(`绘图参数错误，本批次未执行：\n${issues.join('\n')}`);
  }
  const raw = input as { operations: Array<{ kind: string; element?: Record<string, unknown>; changes?: Record<string, unknown> }> };
  raw.operations.forEach((operation, index) => {
    const field = operation.kind === 'add' ? 'element' : operation.kind === 'update' ? 'changes' : undefined;
    if (field) for (const key of numericFields) if (typeof operation[field]?.[key] === 'string') converted.push(`operations.${index}.${field}.${key}`);
  });
  return { arguments: result.data, converted };
}
