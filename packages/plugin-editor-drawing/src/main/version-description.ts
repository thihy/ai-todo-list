import { createHash } from 'node:crypto';
import type {
  DocumentVersionDescriptionAdapter,
  DocumentVersionDescriptionContext,
} from '@ai-todo/contracts';
import { canonicalize } from 'diff';

const DRAWING_INSTRUCTIONS =
  '描述实际元素、文字、布局或样式变化，忽略内部 ID、时间戳等噪音。';

function readableBody(body: string): string {
  try {
    const scene = canonicalize(
      JSON.parse(body),
      null,
      null,
      (_key, value: unknown) => {
        if (typeof value !== 'string' || !value.startsWith('data:')) return value;
        return `[内嵌数据 SHA-256 ${createHash('sha256')
          .update(value)
          .digest('hex')}]`;
      },
    );
    return JSON.stringify(scene, null, 2);
  } catch {
    return body;
  }
}

export const drawingVersionDescription: DocumentVersionDescriptionAdapter = (
  input,
): DocumentVersionDescriptionContext => ({
  fileName: input.fileName,
  base: input.base === null ? null : readableBody(input.base),
  current: readableBody(input.current),
  firstVersion: input.firstVersion,
  format: 'Excalidraw',
  instructions: DRAWING_INSTRUCTIONS,
});
