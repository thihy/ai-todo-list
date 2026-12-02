import { contextBridge } from 'electron';
import type { OfficeAnnotationTarget } from './renderer/office-annotations.js';

const MAX_SELECTION_CHARS = 1_200;

function selectedText(): string {
  const text = document.getSelection()?.toString().trim() ?? '';
  return text.length <= MAX_SELECTION_CHARS ? text : `${text.slice(0, MAX_SELECTION_CHARS)}...`;
}

function elementFromNode(node: Node | null): Element | null {
  if (!node) return null;
  if (node.nodeType === Node.TEXT_NODE) return node.parentElement;
  if (node.nodeType === Node.ELEMENT_NODE) return node as Element;
  return null;
}

function blockIndexesFromSelection(): number[] {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0) return [];
  const range = selection.getRangeAt(0);
  if (selection.isCollapsed) {
    const index = elementFromNode(range.startContainer)
      ?.closest('[data-idx]')
      ?.getAttribute('data-idx');
    return index && /^\d+$/.test(index) ? [Number(index)] : [];
  }
  const editor = elementFromNode(range.commonAncestorContainer)?.closest('.ProseMirror');
  if (!editor) return [];
  return [...editor.querySelectorAll<HTMLElement>('[data-idx]')]
    .filter(element => range.intersectsNode(element))
    .map(element => element.getAttribute('data-idx'))
    .filter((index): index is string => index !== null && /^\d+$/.test(index))
    .map(Number)
    .filter((index, position, values) => values.indexOf(index) === position)
    .sort((left, right) => left - right)
    .slice(0, 100);
}

contextBridge.exposeInMainWorld('openDeskOfficeAnnotation', {
  format: 'word',
  readTarget: (): OfficeAnnotationTarget => {
    const selection = document.getSelection();
    const inEditor = !!elementFromNode(selection?.anchorNode ?? null)
      ?.closest('.ProseMirror, td[contenteditable], .doc-textbox');
    return {
      format: 'word',
      selectedText: inEditor ? selectedText() : '',
      blockIndexes: inEditor ? blockIndexesFromSelection() : [],
      reference: '',
      slideIndex: null,
    };
  },
});
