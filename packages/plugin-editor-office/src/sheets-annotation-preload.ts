import { contextBridge } from 'electron';
import type { OfficeAnnotationTarget } from './renderer/office-annotations.js';

const MAX_SELECTION_CHARS = 1_200;

function selectedText(): string {
  const text = document.getSelection()?.toString().trim() ?? '';
  return text.length <= MAX_SELECTION_CHARS ? text : `${text.slice(0, MAX_SELECTION_CHARS)}...`;
}

contextBridge.exposeInMainWorld('openDeskOfficeAnnotation', {
  format: 'sheets',
  readTarget: (): OfficeAnnotationTarget => {
    const input = document.querySelector<HTMLElement>(
      '[data-u-comp="formula-bar"] input, [data-u-comp="formula-bar"] [contenteditable="true"]',
    );
    const value = input instanceof HTMLInputElement ? input.value : input?.textContent ?? '';
    return {
      format: 'sheets',
      selectedText: selectedText(),
      blockIndexes: [],
      reference: value.trim().slice(0, 200),
      slideIndex: null,
    };
  },
});
