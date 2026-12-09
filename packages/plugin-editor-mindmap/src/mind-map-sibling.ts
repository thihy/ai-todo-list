import type MindMap from 'simple-mind-map';
import type { MindMapCanvasNode } from 'simple-mind-map';
import {
  mindMapNodeStyleFields,
  type MindMapNodeStyle,
} from './mind-map-node.js';

/**
 * New sibling topics should look like the branch they join. The library's
 * default INSERT_NODE command only applies theme defaults; custom colours,
 * shapes and typography otherwise disappear as soon as the user presses Enter.
 */
export function mindMapSiblingStyle(node: MindMapCanvasNode): MindMapNodeStyle {
  const siblings = node.parent?.children.filter(
    sibling => sibling !== node && !sibling.isGeneralization,
  ) ?? [];
  const source = siblings.at(-1) ?? node;
  return Object.fromEntries(
    mindMapNodeStyleFields.map(field => [field, source.style.getStyle(field)]),
  ) as MindMapNodeStyle;
}

export function addMindMapSibling(
  map: MindMap,
  node: MindMapCanvasNode,
): void {
  map.execCommand('INSERT_NODE', true, [node], mindMapSiblingStyle(node));
}

export function installMindMapSiblingShortcut(map: MindMap): void {
  map.keyCommand.removeShortcut('Enter');
  map.keyCommand.addShortcut('Enter', () => {
    const node = map.renderer.activeNodeList[0];
    if (!node || node.isRoot || node.isGeneralization) return;
    addMindMapSibling(map, node);
  });
}
