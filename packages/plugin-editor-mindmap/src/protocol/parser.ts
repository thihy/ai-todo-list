import {
  mindMapLayouts,
  mindMapThemes,
  type MindMapAppearanceProposal,
  type MindMapEdit,
  type MindMapSuggestion,
} from '@ai-todo/contracts';

function readJson(response: string): unknown {
  if (response.length > 24_000) throw new Error('AI 返回的内容过长。');
  const json = response.trim().replace(
    /^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i,
    '$1',
  );
  return JSON.parse(json);
}

export function readMindMapSuggestions(response: string): MindMapSuggestion[] {
  let count = 0;
  function read(nodes: unknown, depth: number): MindMapSuggestion[] {
    if (!Array.isArray(nodes) || (depth > 4 && nodes.length)) {
      throw new Error('AI 返回的分支层级无效。');
    }
    return nodes.map(node => {
      const candidate = node as { title?: unknown; children?: unknown };
      if (
        ++count > 40 ||
        !candidate ||
        typeof candidate.title !== 'string' ||
        !candidate.title.trim() ||
        candidate.title.trim().length > 100 ||
        /[\r\n]/.test(candidate.title)
      ) {
        throw new Error('AI 返回的分支无效，请重试。');
      }
      return {
        title: candidate.title.trim(),
        children: read(candidate.children ?? [], depth + 1),
      };
    });
  }
  try {
    const branches = read(readJson(response), 1);
    if (branches.length) return branches;
  } catch {
    throw new Error('AI 未返回有效的主题树，请重试。');
  }
  throw new Error('AI 未生成任何子主题。');
}

export function readMindMapEdits(response: string): MindMapEdit[] {
  const id = (value: unknown): value is string =>
    typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
  const color = (value: unknown): value is string =>
    typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
  try {
    const edits = readJson(response);
    if (!Array.isArray(edits) || !edits.length || edits.length > 30) throw Error();
    return edits.map(raw => {
      const value = raw as Record<string, unknown>;
      if (!value || !id(value['id'])) throw Error();
      if (
        value['kind'] === 'rename' &&
        typeof value['title'] === 'string' &&
        value['title'].trim() &&
        value['title'].trim().length <= 100 &&
        !/[\r\n]/.test(value['title'])
      ) {
        return { kind: 'rename', id: value['id'], title: value['title'].trim() };
      }
      if (
        value['kind'] === 'reorder' &&
        Array.isArray(value['childIds']) &&
        value['childIds'].length <= 80 &&
        value['childIds'].every(id)
      ) {
        return {
          kind: 'reorder',
          id: value['id'],
          childIds: value['childIds'],
        };
      }
      if (value['kind'] === 'move' && id(value['parentId'])) {
        return {
          kind: 'move',
          id: value['id'],
          parentId: value['parentId'],
        };
      }
      if (
        value['kind'] === 'style' &&
        (color(value['fillColor']) || color(value['color'])) &&
        (value['fillColor'] === undefined || color(value['fillColor'])) &&
        (value['color'] === undefined || color(value['color']))
      ) {
        return {
          kind: 'style',
          id: value['id'],
          fillColor: value['fillColor'] as string | undefined,
          color: value['color'] as string | undefined,
        };
      }
      throw Error();
    });
  } catch {
    throw new Error('AI 未返回有效的主题修改，请重试。');
  }
}

export function readMindMapAppearanceProposal(
  response: string,
): MindMapAppearanceProposal {
  try {
    const value = readJson(response);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error();
    }
    const { layout, theme, branchColors, reason } =
      value as Record<string, unknown>;
    if (
      (layout !== undefined &&
        (typeof layout !== 'string' || !Object.hasOwn(mindMapLayouts, layout))) ||
      (theme !== undefined &&
        (typeof theme !== 'string' || !Object.hasOwn(mindMapThemes, theme))) ||
      (branchColors !== undefined && typeof branchColors !== 'boolean') ||
      (layout === undefined &&
        theme === undefined &&
        branchColors === undefined) ||
      typeof reason !== 'string' ||
      !reason.trim() ||
      reason.length > 240
    ) {
      throw new Error();
    }
    return {
      ...(layout === undefined
        ? {}
        : { layout: layout as MindMapAppearanceProposal['layout'] }),
      ...(theme === undefined
        ? {}
        : { theme: theme as MindMapAppearanceProposal['theme'] }),
      ...(branchColors === undefined ? {} : { branchColors }),
      reason: reason.trim(),
    };
  } catch {
    throw new Error('AI 未返回有效的整图样式建议，请重试。');
  }
}
