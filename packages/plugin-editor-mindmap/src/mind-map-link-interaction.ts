import type MindMap from 'simple-mind-map';
import { mindMapTopicLinkId, normalizeMindMapLink } from '@ai-todo/contracts';
import { indexMindMapTopics } from './mind-map-topics.js';

function openExternalWebLink(url: string) {
  void window.todoList.link.openWeb(url).then(result => {
    if (!result.ok) window.alert(result.message ?? '打开网页链接失败');
  }).catch(() => window.alert('打开网页链接失败'));
}

export function installMindMapLinkInteraction(map: MindMap, host: HTMLElement) {
  const hrefFor = (anchor: Element) => anchor.getAttribute('href') ?? anchor.getAttribute('xlink:href');
  function labelLinks() {
    const anchors = host.querySelectorAll('svg a');
    if (!anchors.length) return;
    const topics = new Map(indexMindMapTopics(map.getData()).map(topic => [topic.uid, topic.text]));
    anchors.forEach(anchor => {
      const href = hrefFor(anchor);
      const target = mindMapTopicLinkId(href);
      const label = target ? `跳转到主题 ${topics.get(target) ?? '目标已删除'}` : `打开网页 ${href}`;
      anchor.setAttribute('aria-label', label);
    });
  }

  function activate(event: MouseEvent) {
    if (event.type === 'auxclick' && event.button !== 1) return;
    const anchor = event.target instanceof Element ? event.target.closest('svg a') : null;
    if (!anchor) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.isTrusted) return;
    const href = normalizeMindMapLink(hrefFor(anchor));
    if (!href) return;
    const target = mindMapTopicLinkId(href);
    if (!target) openExternalWebLink(href);
    else if (indexMindMapTopics(map.getData()).some(topic => topic.uid === target)) map.execCommand('GO_TARGET_NODE', target);
    else window.alert('此链接指向的主题已删除');
  }

  map.on('node_tree_render_end', labelLinks);
  labelLinks();
  host.addEventListener('click', activate, true);
  host.addEventListener('auxclick', activate, true);
  return () => {
    host.removeEventListener('click', activate, true);
    host.removeEventListener('auxclick', activate, true);
  };
}
