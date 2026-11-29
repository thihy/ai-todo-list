import type { RendererContributionManifest } from '@ai-todo/contracts';

export const aiPaneIds = {
  ai: 'renderer-ai-panel',
} as const;

export const aiRendererManifests = [
  {
    pluginId: 'core-ai-panel',
    pushEvents: [
      { name: 'ai:stream' },
      { name: 'ai:context' },
      { name: 'ai:permission-request' },
      { name: 'ai:user-question-request' },
      { name: 'ai:user-question-timeout' },
      { name: 'ai:user-question-cancelled' },
      { name: 'ai:user-approval-timeout' },
      { name: 'ai:user-approval-request' },
      { name: 'ai:user-approval-cancelled' },
    ],
    panes: [
      {
        id: aiPaneIds.ai,
        route: '/ai',
        title: 'AI 助手',
        slot: 'auxiliary',
        order: 10,
        lazyLoadKey: 'current/ai-panel',
      },
    ],
  },
] as const satisfies readonly RendererContributionManifest[];
