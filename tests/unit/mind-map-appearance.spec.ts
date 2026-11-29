import { describe, expect, it } from 'vitest';
import { decodeMindMap, encodeMindMap } from '@ai-todo/plugin-editor-mindmap';

describe('mind map document appearance', () => {
  it('retains supported styles and excludes file-controlled engine options', () => {
    const doc = decodeMindMap(JSON.stringify({
      data: {
        text: '方案', shape: 'ellipse', fillColor: '#6e36a8', borderWidth: 2, fontWeight: 'bold',
        color: 'url(https://example.invalid/fill)', fontSize: 999, richText: true, image: 'https://example.invalid/node',
      },
      children: [{ data: { text: '工作项', fontSize: 20 }, children: [] }],
      appearance: { theme: 'dusk', layout: 'constructor', branchColors: true, backgroundImage: 'https://example.invalid/theme' },
    }));
    expect(JSON.parse(encodeMindMap(doc.root, doc.appearance))).toEqual({
      data: { text: '方案', shape: 'ellipse', fillColor: '#6e36a8', borderWidth: 2, fontWeight: 'bold' },
      children: [{ data: { text: '工作项', fontSize: 20 }, children: [] }],
      appearance: { theme: 'dusk', layout: 'logicalStructure', branchColors: true },
    });
  });

  it('does not add appearance fields to older documents using the defaults', () => {
    const body = JSON.stringify({ data: { text: '方案' }, children: [] });
    const doc = decodeMindMap(body);
    expect(doc.appearance).toEqual({ theme: 'classic', layout: 'logicalStructure', branchColors: false });
    expect(encodeMindMap(doc.root, doc.appearance)).toBe(body);
  });

  it('treats the renderer’s implicit expansion as equivalent to a missing field', () => {
    const read = (expand?: boolean) => decodeMindMap(JSON.stringify({
      data: { text: '方案' },
      children: [{ data: { text: '阶段', expand }, children: [] }],
    }));
    const before = read();
    const after = read(true);
    const collapsed = read(false);
    expect(encodeMindMap(after.root, after.appearance)).toBe(encodeMindMap(before.root, before.appearance));
    expect(encodeMindMap(collapsed.root, collapsed.appearance)).toContain('"expand":false');
  });

  it('validates annotation geometry and keeps annotation labels as plain text', () => {
    const doc = decodeMindMap(JSON.stringify({
      data: {
        text: '方案', uid: 'root',
        associativeLineTargets: ['root', 'constructor', 'topic', 'topic'],
        associativeLineText: { topic: '关系 <确认>' },
        associativeLineTargetControlOffsets: [null, null, [{ x: 'bad', y: 0 }, { x: 1, y: 2 }]],
        generalization: [
          { text: '概要', range: [0, 0], richText: true },
          { text: '范围无效', range: [2, 3] },
        ],
      },
      children: [{ data: {
        text: '主题', uid: 'topic',
        outerFrame: { groupId: 'frame', text: '边界 <确认>', fill: 'url(https://example.invalid/background)' },
      }, children: [] }],
    }));
    expect(doc.root.data).toEqual({
      text: '方案', uid: 'root',
      associativeLineTargets: ['topic'], associativeLineText: { topic: '关系 <确认>' },
      generalization: [{ text: '概要', range: [0, 0] }],
    });
    expect(doc.root.children[0]?.data.outerFrame).toEqual({ groupId: 'frame', text: '边界 <确认>' });
  });

  it('normalizes topic details and only keeps supported built-in markers', () => {
    const doc = decodeMindMap(JSON.stringify({
      data: {
        text: '方案',
        note: '备注 <内容>  ',
        tag: [' 标签 ', '标签', 3, '示例'],
        icon: ['https://example.invalid/a.svg', 'priority_2', 'priority_3', 'progress_4', 'unknown_1'],
      },
      children: [],
    }));
    expect(doc.root.data).toEqual({
      text: '方案', note: '备注 <内容>', tag: ['标签', '示例'], icon: ['priority_2', 'progress_4'],
    });
  });
});
