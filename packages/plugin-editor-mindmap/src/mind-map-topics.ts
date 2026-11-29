import type { MindMapNode } from 'simple-mind-map';
import { normalizeMindMapLink } from '@ai-todo/contracts';
import { readMindMapNumberingSettings, type MindMapNumberingSettings } from '@ai-todo/contracts';

export const mindMapTopicTagLimit = 5;
export const mindMapTopicTagLength = 24;
export const mindMapTopicNoteLength = 4000;

export const topicPriorityMarkers: Record<string, string> = {
  priority_1: '优先级 1', priority_2: '优先级 2', priority_3: '优先级 3', priority_4: '优先级 4', priority_5: '优先级 5',
};
export const topicProgressMarkers: Record<string, string> = {
  progress_1: '12.5%', progress_2: '25%', progress_3: '37.5%', progress_4: '50%',
  progress_5: '62.5%', progress_6: '75%', progress_7: '87.5%', progress_8: '100%',
};
export const topicMarkers = { ...topicPriorityMarkers, ...topicProgressMarkers };

export interface MindMapTopicDetails extends MindMapNumberingSettings {
  note?: string;
  tag?: string[];
  icon?: string[];
  hyperlink?: string;
}

export function normalizeMindMapTags(values: unknown[]): string[] {
  const tags = values.flatMap(value => {
    if (typeof value !== 'string') return [];
    const text = value.trim();
    return text ? [text.slice(0, mindMapTopicTagLength)] : [];
  });
  return [...new Set(tags)];
}

export function readMindMapTopicDetails(input: MindMapTopicDetails): MindMapTopicDetails {
  const { note, tag, icon, hyperlink } = input;
  const safeNote = typeof note === 'string' ? note.slice(0, mindMapTopicNoteLength).trimEnd() : '';
  const tags = Array.isArray(tag) ? normalizeMindMapTags(tag).slice(0, mindMapTopicTagLimit) : [];
  const available = Array.isArray(icon) ? icon : [];
  const markers = [topicPriorityMarkers, topicProgressMarkers].flatMap(group => {
    const choice = available.find(value => typeof value === 'string' && Object.hasOwn(group, value));
    return choice ? [choice] : [];
  });
  const href = normalizeMindMapLink(hyperlink);
  return {
    ...(safeNote.trim() ? { note: safeNote } : {}),
    ...(tags.length ? { tag: tags } : {}),
    ...(markers.length ? { icon: markers } : {}),
    ...(href ? { hyperlink: href } : {}),
    ...readMindMapNumberingSettings(input),
  };
}

export interface SearchableMindMapTopic extends MindMapTopicDetails {
  uid: string;
  text: string;
  path: string;
}

export function indexMindMapTopics(root: MindMapNode): SearchableMindMapTopic[] {
  const topics: SearchableMindMapTopic[] = [];
  function visit(node: MindMapNode, path: string) {
    const { uid, text, note, tag, icon, generalization } = node.data;
    if (uid) topics.push({ uid, text, note, tag, icon, path });
    const childPath = path ? `${path} › ${text}` : text;
    node.children.forEach(child => visit(child, childPath));
    for (const entry of generalization ?? []) {
      if (entry.uid) topics.push({ uid: entry.uid, text: entry.text, path: childPath });
    }
  }
  visit(root, '');
  return topics;
}
