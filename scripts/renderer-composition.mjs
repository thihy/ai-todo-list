/**
 * The reviewed renderer package set. Adding an optional feature package to a
 * release means adding its public manifest export here; runtime enablement is
 * still controlled by the installed capability state.
 */
export const rendererManifestSources = [
  {
    module: '@ai-todo/app-ui/manifest',
    exportName: 'shellRendererManifests',
  },
  {
    module: '@ai-todo/tasks/manifest',
    exportName: 'taskRendererManifests',
  },
  {
    module: '@ai-todo/ai/manifest',
    exportName: 'aiRendererManifests',
  },
  {
    module: '@ai-todo/plugin-editor-drawing/manifest',
    exportName: 'drawingManifest',
    pushEventsOnly: true,
  },
  {
    module: '@ai-todo/plugin-editor-mindmap/manifest',
    exportName: 'mindmapManifest',
    pushEventsOnly: true,
  },
  {
    module: '@ai-todo/plugin-github/manifest',
    exportName: 'githubManifest',
    pushEventsOnly: true,
  },
  {
    module: '@ai-todo/plugin-pet/manifest',
    exportName: 'petManifest',
  },
  {
    module: '@ai-todo/plugin-automation/manifest',
    exportName: 'automationRendererManifests',
    assistantCapabilities: [{
      lazyLoadKey: 'optional-automation/assistant-panel',
      module: '@ai-todo/plugin-automation/renderer',
      exportName: 'AutomationsPane',
    }],
  },
];
