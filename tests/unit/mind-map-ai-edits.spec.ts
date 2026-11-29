import { expect, it } from 'vitest';
import type { MindMapNode } from 'simple-mind-map';
import { applyMindMapEdits } from '@ai-todo/plugin-editor-mindmap/editor';
import {
  readMindMapAppearanceProposal,
  readMindMapEdits,
} from '@ai-todo/plugin-editor-mindmap/protocol';

it('accepts supported layout presets and rejects arbitrary model style values', () => {
  expect(readMindMapAppearanceProposal('{"layout":"timeline","branchColors":false,"reason":"按时间展示"}'))
    .toMatchObject({ layout: 'timeline', branchColors: false });
  expect(() => readMindMapAppearanceProposal('{"theme":"constructor","reason":"未知配色"}')).toThrow('有效');
});

it('rejects moving a theme under one of its descendants', () => {
  const parent = { data: { uid: 'parent', text: '上级' }, children: [{ data: { uid: 'child', text: '下级' }, children: [] }] };
  const branch = { data: { uid: 'root', text: '中心' }, children: [parent] };
  expect(() => applyMindMapEdits(branch, [{ kind: 'move', id: 'parent', parentId: 'child' }])).toThrow('循环');
  expect(branch.children[0]).toBe(parent);
});

it('rejects model edits to topics outside the chosen branch', () => {
  const branch = { data: { uid: 'branch', text: '当前分支' }, children: [] };
  const edits = readMindMapEdits('[{"kind":"rename","id":"outside","title":"不应写入"}]');
  expect(() => applyMindMapEdits(branch, edits)).toThrow('所选分支之外');
  expect(branch.data.text).toBe('当前分支');
});

it('rejects reorder suggestions that could change a summary range', () => {
  const branch: MindMapNode = {
    data: { uid: 'branch', text: '当前分支', generalization: [{ uid: 'summary', text: '概要', range: [0, 1] }] },
    children: ['a', 'b', 'c'].map(uid => ({ data: { uid, text: uid }, children: [] })),
  };
  expect(() => applyMindMapEdits(branch, [{ kind: 'reorder', id: 'branch', childIds: ['c', 'b', 'a'] }]))
    .toThrow('概要');
  expect(branch.children.map(child => child.data.uid)).toEqual(['a', 'b', 'c']);
});
