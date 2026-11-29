import { normalizeWebLink } from './web-links.js';

export function mindMapTopicLink(uid: string): string {
  return '#topic:' + uid;
}

export function mindMapTopicLinkId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const id = /^#topic:([\w-]{1,128})$/.exec(value)?.[1];
  return id && !Object.hasOwn(Object.prototype, id) ? id : undefined;
}

export function normalizeMindMapLink(value: unknown): string | undefined {
  const topic = mindMapTopicLinkId(value);
  return topic ? mindMapTopicLink(topic) : normalizeWebLink(value);
}
