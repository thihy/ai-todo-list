import type { MindMapNode } from 'simple-mind-map';
import { loadMindMapEngine } from './engine.js';
import { decodeMindMap, mindMapRainbowLines, mindMapThemeConfig } from './mind-map-node.js';
import { mindMapNumberLabels } from './numbering.js';
import { normalizeWebLink } from '@ai-todo/contracts';
import { exportXMindWorkbook } from './mind-map-xmind-export.js';

export type MindMapExportFormat = 'png' | 'svg' | 'pdf' | 'md' | 'opml' | 'xmind';

const svgNamespace = 'http://www.w3.org/2000/svg';

function markdownPlain(text: string): string {
  return text.replace(/[\\`*_{}\[\]<>()#+.!|~&-]/g, '\\$&');
}

export function mindMapMarkdown(tree: MindMapNode): string {
  const numbers = mindMapNumberLabels(tree);
  const [title, ...afterTitle] = tree.data.text.split(/\r?\n/);
  const lines = [`# ${markdownPlain(title || '思维导图')}`, ''];

  function addDetails(node: MindMapNode, indent: string) {
    if (node.data.note) {
      for (const line of node.data.note.split(/\r?\n/)) lines.push(`${indent}> ${markdownPlain(line)}`);
    }
    if (node.data.tag?.length) lines.push(`${indent}> 标签：${node.data.tag.map(markdownPlain).join('、')}`);
    if (node.data.note || node.data.tag?.length) lines.push('');
  }

  function appendTopic(node: MindMapNode, depth: number) {
    const indent = '  '.repeat(depth);
    const [first, ...continuation] = node.data.text.split(/\r?\n/);
    const number = numbers.get(node);
    const heading = number ? `${number} ${first || '未命名主题'}` : first || '未命名主题';
    lines.push(`${indent}- ${markdownPlain(heading)}`);
    for (const part of continuation) lines.push(`${indent}  ${markdownPlain(part)}`);
    if (node.data.note || node.data.tag?.length) {
      lines.push('');
      addDetails(node, indent + '  ');
    }
    node.children.forEach(child => appendTopic(child, depth + 1));
  }

  if (afterTitle.length) lines.push(afterTitle.map(markdownPlain).join('\n'), '');
  addDetails(tree, '');
  tree.children.forEach(child => appendTopic(child, 0));
  return lines.join('\n').trimEnd() + '\n';
}

function xmlText(text: string): string {
  return text.replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
}

export function mindMapOpml(tree: MindMapNode): string {
  const xml = document.implementation.createDocument(null, 'opml');
  xml.documentElement.setAttribute('version', '2.0');
  const head = xml.documentElement.appendChild(xml.createElement('head'));
  head.appendChild(xml.createElement('title')).textContent = xmlText(tree.data.text);
  const body = xml.documentElement.appendChild(xml.createElement('body'));

  function appendTopic(parent: Element, topic: MindMapNode) {
    const outline = parent.appendChild(xml.createElement('outline'));
    outline.setAttribute('text', xmlText(topic.data.text));
    if (topic.data.note) outline.setAttribute('_note', xmlText(topic.data.note));
    const url = normalizeWebLink(topic.data.hyperlink);
    if (url) {
      outline.setAttribute('type', 'link');
      outline.setAttribute('url', url);
    }
    topic.children.forEach(child => appendTopic(outline, child));
  }

  appendTopic(body, tree);
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(xml) + '\n';
}

async function renderMindMapSvg(content: string, title: string) {
  const { root, appearance } = decodeMindMap(content);
  const Engine = await loadMindMapEngine(false);
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  Object.assign(host.style, {
    position: 'fixed', left: '-200vw', top: '0', width: '1280px', height: '800px',
    visibility: 'hidden', pointerEvents: 'none',
  });
  document.body.append(host);
  let map: InstanceType<typeof Engine> | undefined;
  try {
    map = new Engine({
      el: host, data: root, readonly: true, disabledClipboard: true,
      layout: appearance.layout, themeConfig: mindMapThemeConfig(appearance),
      rainbowLinesConfig: mindMapRainbowLines(appearance),
      associativeLineIsAlwaysAboveNode: false, notShowExpandBtn: true,
      customInnerElsAppendTo: host, customCheckEnableShortcut: () => false,
    });
    const renderer = map;
    await new Promise<void>(resolve => renderer.render(resolve));
    const { svg, rect } = map.getSvgData({ paddingX: 24, paddingY: 24 });
    const width = Math.ceil(rect.width);
    const height = Math.ceil(rect.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
      throw new Error('无法取得导图尺寸');
    }
    const element = svg.node;
    element.querySelectorAll('.smm-hover-node').forEach(outline => outline.remove());
    element.setAttribute('xmlns', svgNamespace);
    element.setAttribute('width', String(width));
    element.setAttribute('height', String(height));
    element.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const heading = document.createElementNS(svgNamespace, 'title');
    heading.textContent = title;
    const background = document.createElementNS(svgNamespace, 'rect');
    background.setAttribute('width', '100%');
    background.setAttribute('height', '100%');
    background.setAttribute('fill', host.style.backgroundColor || '#ffffff');
    element.prepend(heading, background);
    return { svg: new Blob([new XMLSerializer().serializeToString(element)], { type: 'image/svg+xml' }), width, height };
  } finally {
    map?.destroy();
    host.remove();
  }
}

async function rasterizeMindMap(svg: Blob, width: number, height: number): Promise<Blob> {
  const url = URL.createObjectURL(svg);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    const scale = Math.min(2, 16_000 / width, 16_000 / height, Math.sqrt(32_000_000 / (width * height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(width * scale));
    canvas.height = Math.max(1, Math.floor(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法创建 PNG 画布');
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('无法生成 PNG'));
    }, 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function makeMindMapPdf(png: Blob, width: number, height: number, title: string): Promise<Blob> {
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const pointsPerPixel = Math.min(72 / 96, 14_400 / width, 14_400 / height);
  const pageWidth = width * pointsPerPixel;
  const pageHeight = height * pointsPerPixel;
  const page = pdf.addPage([pageWidth, pageHeight]);
  const image = await pdf.embedPng(await png.arrayBuffer());
  page.drawImage(image, { x: 0, y: 0, width: pageWidth, height: pageHeight });
  return new Blob([new Uint8Array(await pdf.save())], { type: 'application/pdf' });
}

export async function exportMindMap(content: string, fileName: string, format: MindMapExportFormat) {
  const title = fileName.replace(/\.mindmap$/i, '');
  let result: Blob;
  if (format === 'md') {
    result = new Blob([mindMapMarkdown(decodeMindMap(content).root)], { type: 'text/markdown;charset=utf-8' });
  } else if (format === 'opml') {
    result = new Blob([mindMapOpml(decodeMindMap(content).root)], { type: 'text/x-opml;charset=utf-8' });
  } else if (format === 'xmind') {
    const { root, appearance } = decodeMindMap(content);
    result = await exportXMindWorkbook(root, title, appearance);
  } else {
    const { svg, width, height } = await renderMindMapSvg(content, title);
    if (format === 'svg') result = svg;
    else {
      const png = await rasterizeMindMap(svg, width, height);
      result = format === 'pdf' ? await makeMindMapPdf(png, width, height, title) : png;
    }
  }

  const url = URL.createObjectURL(result);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${title}.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
