import { describe, expect, it, vi } from 'vitest';
import type MindMap from 'simple-mind-map';
import type { MindMapCanvasNode } from 'simple-mind-map';
import {
  addMindMapSibling,
  installMindMapSiblingShortcut,
  mindMapSiblingStyle,
} from '../../packages/plugin-editor-mindmap/src/mind-map-sibling';

const style = {
  shape: 'ellipse',
  fillColor: '#eaf3ff',
  borderColor: '#1d57a0',
  borderWidth: 2,
  color: '#173d71',
  fontSize: 18,
  fontWeight: 'bold',
} as const;

function node(
  text: string,
  parent: MindMapCanvasNode | null,
  data = style,
): MindMapCanvasNode {
  return {
    parent,
    isGeneralization: false,
    style: { getStyle: field => data[field as keyof typeof data] },
    getData: () => ({ text }),
    children: [],
  } as unknown as MindMapCanvasNode;
}

describe('mind map sibling creation', () => {
  it('copies the last sibling style', () => {
    const root = node('root', null);
    const first = node('first', root, { ...style, fillColor: '#ffffff' });
    const second = node('second', root, { ...style, fillColor: '#d3f9d8' });
    root.children = [first, second];

    expect(mindMapSiblingStyle(first)).toMatchObject({
      shape: 'ellipse',
      fillColor: '#d3f9d8',
      fontSize: 18,
      fontWeight: 'bold',
    });
  });

  it('inserts a sibling with the inherited style', () => {
    const root = node('root', null);
    const active = node('active', root, { ...style, fillColor: '#ffffff' });
    const last = node('last', root, { ...style, fillColor: '#d3f9d8' });
    root.children = [active, last];
    const execCommand = vi.fn();
    addMindMapSibling({ execCommand } as unknown as MindMap, active);

    expect(execCommand).toHaveBeenCalledWith(
      'INSERT_NODE',
      true,
      [active],
      expect.objectContaining({ fillColor: '#d3f9d8', shape: 'ellipse' }),
    );
  });

  it('replaces the default Enter shortcut with sibling creation', () => {
    const root = node('root', null);
    const active = node('active', root);
    root.children = [active];
    const removeShortcut = vi.fn();
    let enter: (() => void) | undefined;
    const addShortcut = vi.fn((_key: string, fn: () => void) => { enter = fn; });
    const execCommand = vi.fn();
    const map = {
      keyCommand: { removeShortcut, addShortcut },
      renderer: { activeNodeList: [active] },
      execCommand,
    } as unknown as MindMap;

    installMindMapSiblingShortcut(map);
    enter?.();

    expect(removeShortcut).toHaveBeenCalledWith('Enter');
    expect(execCommand).toHaveBeenCalledWith(
      'INSERT_NODE',
      true,
      [active],
      expect.objectContaining({ fillColor: '#eaf3ff' }),
    );
  });
});
