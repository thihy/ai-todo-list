import { createReadStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, extname } from 'node:path';
import { Readable } from 'node:stream';
import { DOMParser } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { fromMarkdown } from 'mdast-util-from-markdown';
import {
  floatingMindMapPosition,
  mindMapTopicLink,
  normalizeWebLink,
  readMindMapNumberingSettings,
  readMindMapThemePalette,
  readXMindLayout,
  readXMindLineStyle,
  readXMindNodeStyle,
  xmindNumberingFormats,
  type DocumentImportConverter,
  type MindMapFloatingPosition,
  type MindMapNumberingSettings,
  type MindMapThemePalette,
  type XMindLineStyle,
  type XMindNodeStyle,
} from '@ai-todo/contracts';
import { noteFileName } from '@ai-todo/documents';

const textLimit = 8 * 1024 * 1024;
const archiveLimit = 64 * 1024 * 1024;

interface Topic {
  data: {
    uid: string;
    text: string;
    expand?: boolean;
    hyperlink?: string;
    note?: string;
    tag?: string[];
    icon?: string[];
    outerFrame?: { groupId: string; text?: string };
    generalization?: { uid: string; text: string; range: [number, number] }[];
    associativeLineTargets?: string[];
    associativeLineText?: Record<string, string>;
    associativeLineStyle?: Record<string, {
      associativeLineColor?: string;
      associativeLineWidth?: number;
      associativeLineDasharray?: string;
    }>;
  } & MindMapFloatingPosition & MindMapNumberingSettings & XMindNodeStyle;
  children: Topic[];
}

interface ImportedMap {
  title: string;
  root: Topic;
  layout?: ReturnType<typeof readXMindLayout>;
  branchLine?: XMindLineStyle;
  palette?: MindMapThemePalette;
}

const relationshipDash = { solid: 'none', dashed: '6,4', dotted: '2,3' } as const;
export interface ConvertedMindMap {
  fileName: string;
  content: string;
}

function topicFactory() {
  let count = 0;
  return (text: string, depth: number): Topic => {
    if (++count > 10_000 || depth > 128) throw new Error('导图层级或主题数量超过导入上限');
    return { data: { uid: randomUUID(), text: text.trim().slice(0, 4000) || '未命名主题' }, children: [] };
  };
}

function appendNote(topic: Topic, text: string) {
  if (!text.trim()) return;
  topic.data.note = [topic.data.note, text.trim()].filter(Boolean).join('\n').slice(0, 4000);
}

function appendTags(topic: Topic, tags: string[]) {
  const labels = [...new Set([...(topic.data.tag ?? []), ...tags.map(tag => tag.trim().slice(0, 24)).filter(Boolean)])];
  if (labels.length) topic.data.tag = labels.slice(0, 5);
}

async function readBounded(stream: NodeJS.ReadableStream, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > maxBytes) throw new Error('导入文件过大');
    chunks.push(bytes);
  }
  return Buffer.concat(chunks, size);
}

interface MarkdownNode {
  type: string;
  children?: MarkdownNode[];
  depth?: number;
  value?: string;
  alt?: string | null;
}

function markdownText(node: MarkdownNode): string {
  if (node.type === 'break') return '\n';
  if (node.type === 'html') return '';
  if (node.children) return node.children.map(markdownText).join(node.type === 'blockquote' ? '\n' : '');
  return node.value ?? node.alt ?? '';
}

function importMarkdown(text: string, fallback: string): ImportedMap {
  const { children } = fromMarkdown(text);
  const create = topicFactory();
  const first = children[0];
  const rootHeading = first?.type === 'heading' && first.depth === 1 ? first : undefined;
  const root = create(rootHeading ? markdownText(rootHeading) : fallback, 0);
  const headings = [{ rank: 0, topic: root }];
  function visit(node: MarkdownNode, owner: Topic, depth: number) {
    if (node.type === 'list') {
      for (const entry of node.children ?? []) {
        const blocks = entry.children ?? [];
        const title = blocks[0]?.type === 'paragraph' ? blocks[0] : undefined;
        const item = create(title ? markdownText(title) : '未命名主题', depth);
        owner.children.push(item);
        blocks.slice(title ? 1 : 0).forEach(block => visit(block, item, depth + 1));
      }
    } else if (node.type === 'blockquote') {
      for (const line of markdownText(node).split('\n')) {
        if (line.startsWith('标签：')) appendTags(owner, line.slice(3).split('、'));
        else appendNote(owner, line);
      }
    } else {
      appendNote(owner, markdownText(node));
    }
  }
  for (const block of children) {
    if (block === rootHeading) continue;
    if (block.type === 'heading') {
      while (headings.length > 1 && headings.at(-1)!.rank >= block.depth) headings.pop();
      const entry = create(markdownText(block), headings.length);
      headings.at(-1)!.topic.children.push(entry);
      headings.push({ rank: block.depth, topic: entry });
    } else visit(block, headings.at(-1)!.topic, headings.length);
  }
  return { root, title: fallback };
}

function readXml(text: string, name: string): Element {
  if (/<!DOCTYPE\b|<!ENTITY\b/i.test(text)) throw new Error(`${name} 不支持外部 XML 声明`);
  const invalid = () => { throw new Error(`${name} 的 XML 格式无效`); };
  const xml = new DOMParser({ errorHandler: { warning: invalid, error: invalid, fatalError: invalid } }).parseFromString(text, 'application/xml');
  if (!xml.documentElement) return invalid();
  return xml.documentElement;
}

function xmlChildren(parent: Element | undefined, name: string): Element[] {
  const items: Element[] = [];
  for (let child = parent?.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1 && (child as Element).localName === name) items.push(child as Element);
  }
  return items;
}

function importOpml(text: string, fallback: string): ImportedMap {
  const xml = readXml(text, 'OPML');
  const outlines = xmlChildren(xmlChildren(xml, 'body')[0], 'outline');
  if (xml.localName !== 'opml' || !outlines.length) throw new Error('OPML 中没有可导入的主题');
  const create = topicFactory();
  function visit(node: Element, depth: number): Topic {
    const topic = create(node.getAttribute('text') || node.getAttribute('title') || '', depth);
    appendNote(topic, node.getAttribute('_note') || node.getAttribute('description') || '');
    const url = node.getAttribute('type') === 'link' ? normalizeWebLink(node.getAttribute('url')) : undefined;
    if (url) topic.data.hyperlink = url;
    topic.children = xmlChildren(node, 'outline').map(child => visit(child, depth + 1));
    return topic;
  }
  const title = xmlChildren(xmlChildren(xml, 'head')[0], 'title')[0]?.textContent?.trim() || fallback;
  if (outlines.length === 1) return { root: visit(outlines[0]!, 0), title: fallback };
  const root = create(title, 0);
  root.children = outlines.map(outline => visit(outline, 1));
  return { root, title: fallback };
}

type JsonRecord = Record<string, unknown>;
function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
}
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const string = (value: unknown): string => typeof value === 'string' ? value : '';

function readRange(value: unknown, count: number): [number, number] | undefined {
  const match = /^\(\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(string(value));
  if (!match) return;
  const start = Number(match[1]);
  const end = Number(match[2]);
  return start <= end && end < count ? [start, end] : undefined;
}

function restoreXmindLinks(pending: { topic: Topic; href: string }[], bySourceId: Map<string, Topic>) {
  for (const { topic, href } of pending) {
    const target = href.startsWith('xmind:#') ? bySourceId.get(href.slice('xmind:#'.length)) : undefined;
    if (target && target !== topic) topic.data.hyperlink = mindMapTopicLink(target.data.uid);
    else {
      const web = normalizeWebLink(href);
      if (web) topic.data.hyperlink = web;
    }
  }
}

const xmindMarkerMap: Record<string, string> = {
  'task-eighth': 'progress_1', 'task-quarter': 'progress_2', 'task-3oct': 'progress_3', 'task-half': 'progress_4',
  'task-5oct': 'progress_5', 'task-3quar': 'progress_6', 'task-7oct': 'progress_7', 'task-done': 'progress_8',
};

function readXMindNumbering(source: Record<string, unknown>, legacy = false): MindMapNumberingSettings {
  const format = string(source.numberFormat).replace(/^org\.xmind\.numbering\./, '');
  if ((format || !legacy) && !Object.hasOwn(xmindNumberingFormats, format)) return {};
  const depth = string(source.numberDepth);
  return readMindMapNumberingSettings({
    numbering: xmindNumberingFormats[format],
    numberingOptions: {
      prefix: string(source.prefix),
      suffix: string(source.suffix),
      separator: typeof source.numberSeparator === 'string' ? source.numberSeparator : undefined,
      prepend: source.prependingNumbers !== 'none' ? true : undefined,
      legacy: legacy ? true : undefined,
      depth: /^-?\d+$/.test(depth) ? Number(depth) : undefined,
    },
  });
}

function importJsonWorkbook(value: unknown, fallback: string): ImportedMap[] {
  const create = topicFactory();
  return list(value).map((rawSheet, index) => {
    const sheet = record(rawSheet);
    const bySourceId = new Map<string, Topic>();
    const pendingLinks: { topic: Topic; href: string }[] = [];
    function visit(raw: unknown, depth: number): Topic {
      const source = record(raw);
      const topic = create(string(source.title), depth);
      Object.assign(topic.data, readXMindNodeStyle(record(record(source.style).properties)));
      Object.assign(topic.data, readXMindNumbering(record(source.numbering)));
      const id = string(source.id);
      if (id) bySourceId.set(id, topic);
      if (source.branch === 'folded') topic.data.expand = false;
      if (typeof source.href === 'string') pendingLinks.push({ topic, href: source.href });
      appendNote(topic, string(record(record(source.notes).plain).content));
      appendTags(topic, list(source.labels).map(string));
      const markers = list(source.markers).map(marker => string(record(marker).markerId));
      const priority = markers.find(marker => /^priority-[1-5]$/.test(marker));
      const progress = markers.find(marker => Object.hasOwn(xmindMarkerMap, marker));
      if (priority || progress) topic.data.icon = [
        ...(priority ? [priority.replace('-', '_')] : []),
        ...(progress ? [xmindMarkerMap[progress]!] : []),
      ];
      const children = record(source.children);
      const attached = list(children.attached);
      topic.children = attached.map(child => visit(child, depth + 1));
      for (const child of list(children.detached)) {
        const floating = visit(child, depth + 1);
        const { x, y } = record(record(child).position);
        Object.assign(floating.data, floatingMindMapPosition(x, y));
        topic.children.push(floating);
      }
      const summaryTopics = list(children.summary).map(record);
      for (const rawSummary of list(source.summaries)) {
        const summary = record(rawSummary);
        const range = readRange(summary.range, attached.length);
        const text = string(summaryTopics.find(item => item.id === summary.topicId)?.title || summary.title).trim();
        if (range && text) (topic.data.generalization ??= []).push({ uid: randomUUID(), text, range });
      }
      for (const rawBoundary of list(source.boundaries)) {
        const boundary = record(rawBoundary);
        const range = readRange(boundary.range, attached.length);
        if (!range) continue;
        const groupId = randomUUID();
        const text = string(boundary.title);
        topic.children.slice(range[0], range[1] + 1).forEach(child => { child.data.outerFrame = { groupId, text }; });
      }
      return topic;
    }
    if (!sheet.rootTopic || typeof sheet.rootTopic !== 'object') throw new Error('XMind 画布缺少中心主题');
    const root = visit(sheet.rootTopic, 0);
    restoreXmindLinks(pendingLinks, bySourceId);
    for (const rawLine of list(sheet.relationships)) {
      const line = record(rawLine);
      const source = bySourceId.get(string(line.end1Id));
      const target = bySourceId.get(string(line.end2Id));
      if (!source || !target || source === target) continue;
      const ids = source.data.associativeLineTargets ??= [];
      if (ids.includes(target.data.uid)) continue;
      ids.push(target.data.uid);
      const label = string(line.title);
      if (label) (source.data.associativeLineText ??= {})[target.data.uid] = label;
      const style = readXMindLineStyle(record(record(line.style).properties));
      if (style?.color || style?.width || style?.dash) {
        (source.data.associativeLineStyle ??= {})[target.data.uid] = {
          associativeLineColor: style.color,
          associativeLineWidth: style.width,
          associativeLineDasharray: style.dash ? relationshipDash[style.dash] : undefined,
        };
      }
    }
    const rootTopic = record(sheet.rootTopic);
    const theme = record(sheet.theme);
    const canvasStyle = record(record(theme.map).properties);
    const palette = readMindMapThemePalette({
      backgroundColor: string(canvasStyle['svg:fill']),
      branchColors: string(canvasStyle['multi-line-colors']).split(/\s+/),
      root: readXMindNodeStyle(record(record(theme.centralTopic).properties)),
      second: readXMindNodeStyle(record(record(theme.mainTopic).properties)),
      node: readXMindNodeStyle(record(record(theme.subTopic).properties)),
    });
    const branchLine = readXMindLineStyle({
      ...record(record(theme.subTopic).properties),
      ...record(record(theme.mainTopic).properties),
      ...record(record(theme.centralTopic).properties),
      ...record(record(rootTopic.style).properties),
    });
    return { root, title: string(sheet.title).trim() || `${fallback}_${index + 1}`,
      layout: readXMindLayout(rootTopic.structureClass), branchLine, palette };
  });
}

function importXmlWorkbook(text: string, fallback: string): ImportedMap[] {
  const xml = readXml(text, 'XMind');
  const create = topicFactory();
  return xmlChildren(xml, 'sheet').map((sheet, index) => {
    const bySourceId = new Map<string, Topic>();
    const pendingLinks: { topic: Topic; href: string }[] = [];
    function visit(node: Element, depth: number): Topic {
      const topic = create(xmlChildren(node, 'title')[0]?.textContent ?? '', depth);
      const numbering = xmlChildren(node, 'numbering')[0];
      if (numbering) Object.assign(topic.data, readXMindNumbering({
        numberFormat: numbering.getAttribute('number-format'),
        prefix: xmlChildren(numbering, 'prefix')[0]?.textContent,
        suffix: xmlChildren(numbering, 'suffix')[0]?.textContent,
        numberSeparator: numbering.hasAttribute('number-separator') ? numbering.getAttribute('number-separator') : undefined,
        numberDepth: numbering.getAttribute('number-depth'),
        prependingNumbers: numbering.getAttribute('prepending-numbers'),
      }, true));
      const id = node.getAttribute('id');
      if (id) bySourceId.set(id, topic);
      const href = node.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
      if (href) pendingLinks.push({ topic, href });
      if (node.getAttribute('branch') === 'folded') topic.data.expand = false;
      appendNote(topic, xmlChildren(xmlChildren(node, 'notes')[0], 'plain')[0]?.textContent ?? '');
      appendTags(topic, xmlChildren(xmlChildren(node, 'labels')[0], 'label').map(item => item.textContent ?? ''));
      topic.children = xmlChildren(xmlChildren(node, 'children')[0], 'topics')
        .filter(group => ['attached', 'detached'].includes(group.getAttribute('type') || 'attached'))
        .flatMap(group => xmlChildren(group, 'topic').map(child => {
          const imported = visit(child, depth + 1);
          if (group.getAttribute('type') === 'detached') {
            const position = xmlChildren(child, 'position')[0];
            const x = position?.getAttribute('svg:x') || position?.getAttribute('x');
            const y = position?.getAttribute('svg:y') || position?.getAttribute('y');
            Object.assign(imported.data, floatingMindMapPosition(x ? Number(x) : undefined, y ? Number(y) : undefined));
          }
          return imported;
        }));
      return topic;
    }
    const root = xmlChildren(sheet, 'topic')[0];
    if (!root) throw new Error('XMind 画布缺少中心主题');
    const topic = visit(root, 0);
    restoreXmindLinks(pendingLinks, bySourceId);
    return { root: topic, title: xmlChildren(sheet, 'title')[0]?.textContent || `${fallback}_${index + 1}`,
      layout: readXMindLayout(root.getAttribute('structure-class')) };
  });
}

async function importXmind(file: string, fallback: string): Promise<ImportedMap[]> {
  const zip = await JSZip.loadAsync(await readBounded(createReadStream(file), archiveLimit));
  const current = zip.file('content.json');
  if (current) {
    const json = await readBounded(new Readable().wrap(current.nodeStream()), textLimit);
    return importJsonWorkbook(JSON.parse(json.toString('utf8').replace(/^\uFEFF/, '')), fallback);
  }
  const legacy = zip.file('content.xml');
  if (legacy) {
    const xml = await readBounded(new Readable().wrap(legacy.nodeStream()), textLimit);
    return importXmlWorkbook(xml.toString('utf8'), fallback);
  }
  throw new Error('XMind 文件中找不到导图数据');
}

export async function convertMindMapFile(path: string): Promise<ConvertedMindMap[]> {
  const extension = extname(path);
  const fallback = basename(path, extension);
  const format = extension.toLowerCase();
  const maps = format === '.xmind' ? await importXmind(path, fallback) : [
    (format === '.opml' ? importOpml : importMarkdown)((await readBounded(createReadStream(path), textLimit)).toString('utf8'), fallback),
  ];
  if (!maps.length) throw new Error('文件中没有可导入的画布');
  return maps.map(({ title, root, layout, branchLine, palette }) => ({
    fileName: noteFileName(maps.length === 1 ? fallback : title).replace(/\.md$/, '.mindmap'),
    content: JSON.stringify(layout || branchLine || palette
      ? { ...root, appearance: { layout, branchLine, palette, ...(palette?.branchColors ? { branchColors: true } : {}) } } : root),
  }));
}

export const mindMapImportConverter: DocumentImportConverter = {
  id: 'editor-mindmap',
  extensions: ['.xmind', '.opml', '.md'],
  matches: (path, options) =>
    extname(path).toLowerCase() !== '.md' ||
    options['markdown-as-mindmap'] === true,
  convert: path => convertMindMapFile(path),
};
