import type MindMap from 'simple-mind-map';
import type { MindMapNode } from 'simple-mind-map';
import type { MindMapOutlineAction } from './MindMapOutliner.js';
import { mindMapSiblingStyle } from './mind-map-sibling.js';

const nativeMoves = { up: 'UP_NODE', down: 'DOWN_NODE', outdent: 'MOVE_UP_ONE_LEVEL' } as const;

export function performMindMapOutlineAction(map: MindMap, uid: string, action: MindMapOutlineAction) {
  const newId = action === 'child' || action === 'sibling' ? crypto.randomUUID() : undefined;
  map.renderer.expandToNodeUid(uid, () => {
    const node = map.renderer.findNodeByUid(uid);
    if (!node) return;
    if (action === 'child' || action === 'sibling') {
      map.execCommand(
        action === 'child' ? 'INSERT_CHILD_NODE' : 'INSERT_NODE',
        false,
        [node],
        {
          uid: newId,
          text: '新主题',
          ...(action === 'sibling' ? mindMapSiblingStyle(node) : {}),
        },
      );
    } else if (action === 'remove') {
      if (node.parent) map.execCommand('REMOVE_NODE', [node]);
    } else if (action === 'indent') {
      const siblings = node.parent?.children;
      const previous = siblings?.[(siblings.indexOf(node)) - 1];
      if (previous) map.execCommand('MOVE_NODE_TO', node, previous);
    } else {
      map.execCommand(nativeMoves[action], node);
    }
  });
  return newId;
}

export function renameMindMapOutlineTopic(map: MindMap, uid: string, text: string) {
  const tree = map.getData();
  const selected = new Set(map.renderer.activeNodeList.map(node => node.getData().uid));
  let changed = false;
  function visit(node: MindMapNode) {
    if (selected.has(node.data.uid)) node.data.isActive = true;
    if (node.data.uid === uid && node.data.text !== text) {
      node.data.text = text;
      changed = true;
    }
    node.children.forEach(visit);
  }
  visit(tree);
  if (changed) map.updateData(tree);
}
