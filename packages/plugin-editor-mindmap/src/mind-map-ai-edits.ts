import type { MindMapNode } from 'simple-mind-map';
import type { MindMapEdit } from '@ai-todo/contracts';

export function canReorderMindMapChildren(node: MindMapNode) {
  return !node.data.generalization?.length && node.children.every(child => !child.data.outerFrame && !child.data.floating);
}

export function findMindMapTopic(node: MindMapNode, uid: string): MindMapNode | undefined {
  if (node.data.uid === uid) return node;
  for (const child of node.children) {
    const match = findMindMapTopic(child, uid);
    if (match) return match;
  }
  return undefined;
}

function findMindMapParent(node: MindMapNode, topic: MindMapNode): MindMapNode | undefined {
  for (const child of node.children) {
    if (child === topic) return node;
    const parent = findMindMapParent(child, topic);
    if (parent) return parent;
  }
  return undefined;
}

export function applyMindMapEdits(target: MindMapNode, edits: MindMapEdit[]): string[] {
  const changes: string[] = [];
  for (const edit of edits) {
    const node = findMindMapTopic(target, edit.id);
    if (!node) throw new Error('AI 建议涉及所选分支之外的主题，请重新生成。');
    const title = node.data.text;
    if (edit.kind === 'rename') {
      if (title === edit.title) continue;
      changes.push(`标题｜${title} → ${edit.title}`);
      node.data.text = edit.title;
    } else if (edit.kind === 'style') {
      const labels: string[] = [];
      if (edit.fillColor && edit.fillColor !== node.data.fillColor) {
        labels.push(`填充 ${edit.fillColor}`);
        node.data.fillColor = edit.fillColor;
      }
      if (edit.color && edit.color !== node.data.color) {
        labels.push(`文字 ${edit.color}`);
        node.data.color = edit.color;
      }
      if (labels.length) changes.push(`配色｜${title} · ${labels.join('、')}`);
    } else if (edit.kind === 'move') {
      const parent = findMindMapParent(target, node);
      const destination = findMindMapTopic(target, edit.parentId);
      if (!parent || !destination || findMindMapTopic(node, edit.parentId)) {
        throw new Error('AI 建议的移动超出所选分支，或会形成循环。');
      }
      if (parent === destination) continue;
      if (!canReorderMindMapChildren(parent) || !canReorderMindMapChildren(destination)) {
        throw new Error('AI 建议的移动涉及含边界、概要或浮动主题的分支。');
      }
      changes.push(`移动｜${title} · ${parent.data.text} → ${destination.data.text}`);
      parent.children.splice(parent.children.indexOf(node), 1);
      destination.children.push(node);
      destination.data.expand = true;
    } else {
      const children = new Map(node.children.map(child => [child.data.uid, child]));
      if (!canReorderMindMapChildren(node) || edit.childIds.length !== node.children.length ||
          new Set(edit.childIds).size !== node.children.length || edit.childIds.some(id => !children.has(id))) {
        throw new Error('AI 建议的顺序无效，或该分支含有边界、概要或浮动主题。');
      }
      const reordered = edit.childIds.map(id => children.get(id)!);
      if (reordered.every((child, index) => child === node.children[index])) continue;
      changes.push(`顺序｜${title} · ${reordered.map(child => child.data.text).join(' → ')}`);
      node.children = reordered;
    }
  }
  if (!changes.length) throw new Error('AI 未提出实际修改，请调整要求后重新生成。');
  return changes;
}
