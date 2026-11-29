import type { RendererContributionManifest } from '@ai-todo/contracts';

const formats = [
  { kind: 'docx', label: 'Word', defaultTitle: 'Word 文档' },
  { kind: 'xlsx', label: 'Excel', defaultTitle: 'Excel 工作簿' },
  { kind: 'pptx', label: 'PPT', defaultTitle: 'PowerPoint 演示文稿' },
] as const;

export const officeManifest = {
  pluginId: 'editor-office',
  editorEntries: formats.map(({ kind, label, defaultTitle }, index) => ({
    id: 'office-' + kind,
    pluginLabel: ' Office ',
    label,
    defaultTitle,
    documentKinds: [kind],
    fileExtensions: ['.' + kind],
    payloadId: 'office',
    createsDocuments: true,
    editorLazyLoadKey: 'office/editor-' + kind,
    order: 30 + index,
  })),
} satisfies RendererContributionManifest;
