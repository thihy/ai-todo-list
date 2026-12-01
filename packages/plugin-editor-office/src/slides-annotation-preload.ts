import { contextBridge } from 'electron';
import type { OfficeAnnotationTarget } from './renderer/office-annotations.js';

const MAX_SELECTION_CHARS = 1_200;

function selectedText(): string {
  const text = document.getSelection()?.toString().trim() ?? '';
  return text.length <= MAX_SELECTION_CHARS ? text : `${text.slice(0, MAX_SELECTION_CHARS)}...`;
}

function activeSlideIndex(): number | null {
  const all = [...document.querySelectorAll('.thumb')];
  const active = all.find(element =>
    element.classList.contains('active') || element.getAttribute('aria-selected') === 'true');
  const index = active ? all.indexOf(active) : -1;
  return index >= 0 ? index : null;
}

contextBridge.exposeInMainWorld('openDeskOfficeAnnotation', {
  format: 'slides',
  readTarget: (): OfficeAnnotationTarget => ({
    format: 'slides',
    selectedText: selectedText(),
    blockIndexes: [],
    reference: '',
    slideIndex: activeSlideIndex(),
  }),
});
