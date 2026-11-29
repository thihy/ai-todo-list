import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { convertMindMapFile } from '@ai-todo/plugin-editor-mindmap/main';

describe('portable mind map import', () => {
  it.each([
    ['content.json', JSON.stringify([{ title: '画布', rootTopic: {
      title: '中心',
      children: { detached: [{ title: '浮动', position: { x: 0, y: -120 }, children: { attached: [{ title: '子主题' }] } }] },
    } }])],
    ['content.xml', '<xmap-content xmlns:svg="http://www.w3.org/2000/svg"><sheet><title>画布</title><topic><title>中心</title><children><topics type="detached"><topic><title>浮动</title><position svg:x="0" svg:y="-120"/><children><topics type="attached"><topic><title>子主题</title></topic></topics></children></topic></topics></children></topic></sheet></xmap-content>'],
  ])('preserves detached topic coordinates and children from %s', async (entry, body) => {
    const dir = mkdtempSync(join(tmpdir(), 'mindmap-import-'));
    try {
      const zip = new JSZip();
      zip.file(entry, body);
      const file = join(dir, '浮动.xmind');
      writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer' }));
      const [map] = await convertMindMapFile(file);
      expect(JSON.parse(map!.content).children).toMatchObject([{
        data: { text: '浮动', floating: true, customLeft: 0, customTop: -120 },
        children: [{ data: { text: '子主题' } }],
      }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('converts XML XMind notes and numbering settings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mindmap-import-'));
    try {
      const zip = new JSZip();
      zip.file('content.xml', `<?xml version="1.0"?>
        <xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0">
          <sheet><title>旧画布</title><topic><title>中心</title>
            <numbering number-format="org.xmind.numbering.uppercase" number-separator="/" number-depth="2" prepending-numbers="none">
              <prefix>[</prefix><suffix>]</suffix>
            </numbering>
            <children><topics type="attached"><topic><title>分支</title>
              <notes><plain>记录 &amp; 决定</plain></notes>
            </topic></topics></children>
          </topic></sheet>
        </xmap-content>`);
      const file = join(dir, '旧版.xmind');
      writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer' }));
      const [map] = await convertMindMapFile(file);
      expect(map?.fileName).toBe('旧版.mindmap');
      expect(JSON.parse(map!.content)).toMatchObject({
        data: { text: '中心', numbering: 'alphabetic', numberingOptions: { prefix: '[', suffix: ']', separator: '/', depth: 2, legacy: true } },
        children: [{ data: { text: '分支', note: '记录 & 决定' }, children: [] }],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects XML declarations for external entities', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mindmap-import-'));
    try {
      const file = join(dir, 'bad.opml');
      writeFileSync(file, '<!DOCTYPE opml [<!ENTITY a SYSTEM "file:///fixture.txt">]><opml><body><outline text="&a;"/></body></opml>');
      await expect(convertMindMapFile(file)).rejects.toThrow('不支持外部 XML 声明');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
