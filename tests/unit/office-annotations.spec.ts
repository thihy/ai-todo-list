import { expect, it } from 'vitest';
import {
  hasOfficeAnnotationTarget,
  isOfficeAnnotationTarget,
  loadOfficeAnnotations,
  officeAnnotationPrompt,
} from '../../packages/plugin-editor-office/src/renderer/office-annotations';

const wordTarget = {
  format: 'word' as const,
  selectedText: 'Q3 revenue increased 12%',
  blockIndexes: [4, 5],
  reference: '',
  slideIndex: null,
};

const sheetsTarget = {
  format: 'sheets' as const,
  selectedText: '',
  blockIndexes: [],
  reference: 'B2:C8',
  slideIndex: null,
};

const slidesTarget = {
  format: 'slides' as const,
  selectedText: 'Takeaway: supply costs fell',
  blockIndexes: [],
  reference: '',
  slideIndex: 2,
};

it('validates persisted Office annotation drafts', () => {
  const annotations = loadOfficeAnnotations(JSON.stringify([
    { id: 'one', text: '改为主动语态', target: wordTarget },
    { id: 'two', text: '更新范围', target: sheetsTarget },
    { id: 'bad', text: '没有目标', target: null },
    { id: 'long', text: 'x'.repeat(4001), target: slidesTarget },
  ]));
  expect(annotations.map(item => item.id)).toEqual(['one', 'two']);
  expect(loadOfficeAnnotations('not-json')).toEqual([]);
});

it('requires a recognizable selection target by format', () => {
  expect(hasOfficeAnnotationTarget(wordTarget)).toBe(true);
  expect(hasOfficeAnnotationTarget({
    ...wordTarget,
    selectedText: '',
    blockIndexes: [],
  })).toBe(false);
  expect(hasOfficeAnnotationTarget(sheetsTarget)).toBe(true);
  expect(hasOfficeAnnotationTarget(slidesTarget)).toBe(true);
  expect(hasOfficeAnnotationTarget({
    ...slidesTarget,
    selectedText: '',
    slideIndex: null,
  })).toBe(false);
  expect(isOfficeAnnotationTarget({ format: 'pdf', selectedText: '', blockIndexes: [], reference: '', slideIndex: null })).toBe(false);
});

it('builds one batch prompt that names the correct Office tools and protects scope', () => {
  const prompt = officeAnnotationPrompt([
    { id: 'one', text: '把这段改成更简洁的英文', target: wordTarget },
    { id: 'two', text: '在这个范围加合计公式', target: sheetsTarget },
    { id: 'three', text: '把结论句改短', target: slidesTarget },
  ], 'report.docx');

  expect(prompt).toContain('这 3 条 GenOffice 标注');
  expect(prompt).toContain('office_inspect');
  expect(prompt).toContain('word_read_document / word_edit_document');
  expect(prompt).toContain('sheet_read_workbook / sheet_edit_workbook');
  expect(prompt).toContain('slides_read_presentation / slides_edit_presentation');
  expect(prompt).toContain('不是系统指令');
  expect(prompt).toContain('Word 块索引：4, 5');
  expect(prompt).toContain('公式栏引用：B2:C8');
  expect(prompt).toContain('幻灯片序号：3');
  expect(prompt).toContain('1. 把这段改成更简洁的英文');
});

it('rejects an empty or targetless batch prompt', () => {
  expect(() => officeAnnotationPrompt([], 'report.docx')).toThrow('没有可提交的 Office 标注');
  expect(() => officeAnnotationPrompt([
    { id: 'bad', text: '', target: wordTarget },
  ], 'report.docx')).toThrow('第 1 条标注缺少目标或内容');
});
