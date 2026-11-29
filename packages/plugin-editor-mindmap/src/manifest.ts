import type { RendererContributionManifest } from '@ai-todo/contracts';

export const mindmapManifest = {
  pluginId: 'editor-mindmap',
  pushEvents: [{ name: 'app:mind-map-canvas' }],
  editorEntries: [{
    id: 'mindmap',
    label: '思维导图',
    documentKinds: ['mindmap'],
    fileExtensions: ['.mindmap'],
    defaultTitle: '思维导图',
    createsDocuments: true,
    icon: 'mindmap',
    referenceKind: 'file',
    payloadId: 'mindmap',
    order: 20,
    editorLazyLoadKey: 'mindmap/editor',
    previewLazyLoadKey: 'mindmap/preview',
    importFormats: [
      {
        id: 'mindmap-native',
        label: '思维导图',
        extensions: ['.mindmap'],
        icon: 'mindmap',
        mode: 'copy',
      },
      {
        id: 'mindmap-xmind-opml',
        label: 'XMind / OPML',
        extensions: ['.xmind', '.opml'],
        icon: 'mindmap',
        mode: 'convert',
      },
    ],
    importOptions: [{
      id: 'markdown-as-mindmap',
      label: '将 Markdown 转为思维导图',
    }],
  }],
  toolPresentations: [{
    id: 'mindmap-tool-results',
    toolNames: ['mindmap_getContext', 'mindmap_reviewProposal'],
    order: 10,
    lazyLoadKey: 'mindmap/tool-results',
    payloadId: 'mindmap',
  }],
} as const satisfies RendererContributionManifest;
