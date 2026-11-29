import type { MindMapNode } from 'simple-mind-map';
import { mindMapTopicLinkId, normalizeMindMapLink } from '@ai-todo/contracts';
import { xmindNumberingFormats } from '@ai-todo/contracts';
import { mindMapNumberingForExport } from './numbering.js';
import { xmindLineProperties, xmindNodeStyleProperties, xmindStructures } from '@ai-todo/contracts';
import { readRelationshipStyle } from './mind-map-elements.js';
import { mindMapRainbowLines, mindMapThemeConfig, type MindMapAppearance } from './mind-map-node.js';

interface XMindTopic {
  id: string;
  title: string;
  structureClass?: string;
  style?: { id: string; type: 'topic'; properties: ReturnType<typeof xmindNodeStyleProperties> };
  branch?: 'folded';
  href?: string;
  position?: { x: number; y: number };
  notes?: { plain: { content: string } };
  labels?: string[];
  markers?: { markerId: string }[];
  numbering?: { numberFormat: string; prefix: string; suffix: string; numberSeparator?: string; prependingNumbers?: 'none' };
  children?: { attached?: XMindTopic[]; detached?: XMindTopic[]; summary?: XMindTopic[] };
  boundaries?: { id: string; title: string; range: string }[];
  summaries?: { id: string; topicId: string; range: string }[];
}

const progressMarkers = ['task-eighth', 'task-quarter', 'task-3oct', 'task-half',
  'task-5oct', 'task-3quar', 'task-7oct', 'task-done'];

export async function exportXMindWorkbook(root: MindMapNode, title: string, appearance: MindMapAppearance): Promise<Blob> {
  const ids = new Map<string, string>();
  const exported = new Map<MindMapNode, XMindTopic>();
  function allocate(node: MindMapNode) {
    const id = crypto.randomUUID();
    if (node.data.uid) ids.set(node.data.uid, id);
    exported.set(node, { id, title: node.data.text });
    node.children.forEach(allocate);
  }
  allocate(root);
  const rootTopic = exported.get(root)!;
  rootTopic.structureClass = xmindStructures[appearance.layout];

  const numbering = mindMapNumberingForExport(root);
  const numberFormats = new Map(Object.entries(xmindNumberingFormats).map(([name, style]) => [style, 'org.xmind.numbering.' + name]));
  const relationships: {
    id: string;
    end1Id: string;
    end2Id: string;
    title: string;
    style?: { id: string; type: 'relationship'; properties: ReturnType<typeof xmindLineProperties> };
  }[] = [];
  for (const [node, topic] of exported) {
    const { data } = node;
    const properties = xmindNodeStyleProperties(data);
    if (Object.keys(properties).length) topic.style = { id: crypto.randomUUID(), type: 'topic', properties };
    const rule = numbering.get(node);
    const numberFormat = rule && numberFormats.get(rule.style);
    if (rule && numberFormat) topic.numbering = {
      numberFormat, prefix: rule.prefix, suffix: rule.suffix, numberSeparator: rule.separator,
      prependingNumbers: rule.prepend ? undefined : 'none',
    };
    if (data.expand === false) topic.branch = 'folded';
    if (data.note) topic.notes = { plain: { content: data.note } };
    if (data.tag?.length) topic.labels = data.tag;
    if (data.floating && data.customLeft !== undefined && data.customTop !== undefined) {
      topic.position = { x: data.customLeft, y: data.customTop };
    }
    const markers = data.icon?.flatMap(icon => {
      const priority = /^priority_([1-5])$/.exec(icon)?.[1];
      const progress = /^progress_([1-8])$/.exec(icon)?.[1];
      const markerId = priority ? 'priority-' + priority : progress ? progressMarkers[Number(progress) - 1] : undefined;
      return markerId ? [{ markerId }] : [];
    });
    if (markers?.length) topic.markers = markers;
    const target = mindMapTopicLinkId(data.hyperlink);
    const targetId = target ? ids.get(target) : undefined;
    if (targetId) topic.href = 'xmind:#' + targetId;
    else if (!target) topic.href = normalizeMindMapLink(data.hyperlink);
    for (const uid of data.associativeLineTargets ?? []) {
      const end2Id = ids.get(uid);
      const properties = xmindLineProperties(readRelationshipStyle(data.associativeLineStyle?.[uid]));
      if (end2Id && end2Id !== topic.id) relationships.push({
        id: crypto.randomUUID(), end1Id: topic.id, end2Id, title: data.associativeLineText?.[uid] ?? '',
        ...(Object.keys(properties).length ? { style: { id: crypto.randomUUID(), type: 'relationship', properties } } : {}),
      });
    }

    const attached: XMindTopic[] = [];
    const detached: XMindTopic[] = [];
    const attachedIndexes = new Map<number, number>();
    const frames: { group: string; id: string; title: string; start: number; end: number }[] = [];
    node.children.forEach((child, index) => {
      const entry = exported.get(child)!;
      if (child.data.floating) {
        detached.push(entry);
        return;
      }
      const position = attached.length;
      attachedIndexes.set(index, position);
      attached.push(entry);
      const frame = child.data.outerFrame;
      if (!frame) return;
      const previous = frames.at(-1);
      if (previous?.group === frame.groupId && previous.end + 1 === position) previous.end = position;
      else frames.push({ group: frame.groupId, id: crypto.randomUUID(), title: frame.text ?? '', start: position, end: position });
    });
    if (attached.length || detached.length) topic.children = {
      ...(attached.length ? { attached } : {}),
      ...(detached.length ? { detached } : {}),
    };
    if (frames.length) topic.boundaries = frames.map(({ id, title, start, end }) => ({ id, title, range: `(${start},${end})` }));
    for (const summary of data.generalization ?? []) {
      if (!topic.children || !summary.range) continue;
      const [start, end] = summary.range;
      const positions = [...attachedIndexes].filter(([index]) => index >= start && index <= end).map(([, position]) => position);
      if (!positions.length) continue;
      const topicId = crypto.randomUUID();
      (topic.children.summary ??= []).push({ id: topicId, title: summary.text });
      (topic.summaries ??= []).push({ id: crypto.randomUUID(), topicId, range: `(${positions[0]},${positions.at(-1)})` });
    }
  }

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const sheetId = crypto.randomUUID();
  const config = mindMapThemeConfig(appearance);
  const branchProperties = xmindLineProperties({
    ...appearance.branchLine,
    color: appearance.branchLine?.color ?? (typeof config.lineColor === 'string' ? config.lineColor : undefined),
  });
  const palette = mindMapRainbowLines(appearance);
  const theme = {
    id: crypto.randomUUID(),
    map: { styleId: crypto.randomUUID(), type: 'map', properties: {
      'svg:fill': config.backgroundColor,
      'multi-line-colors': palette.open ? palette.colorsList.join(' ') : undefined,
    } },
    ...Object.fromEntries(Object.entries({
      centralTopic: config.root, mainTopic: config.second, subTopic: config.node, floatingTopic: config.second,
    }).map(([level, topicStyle]) =>
      [level, { styleId: crypto.randomUUID(), type: 'topic', properties: {
        ...xmindNodeStyleProperties((topicStyle ?? {}) as Parameters<typeof xmindNodeStyleProperties>[0]), ...branchProperties,
      } }],
    )),
  };
  zip.file('content.json', JSON.stringify([{ id: sheetId, class: 'sheet', title, rootTopic, relationships, theme }]));
  zip.file('metadata.json', JSON.stringify({ activeSheetId: sheetId }));
  zip.file('manifest.json', JSON.stringify({ 'file-entries': { 'content.json': {}, 'metadata.json': {} } }));
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/zip' });
}
