import type { RendererContributionManifest } from '@ai-todo/contracts';

export const automationRendererManifests = [
  {
    pluginId: 'optional-automation',
    assistantCapabilities: [
      {
        id: 'assistant-automation',
        label: '自动化',
        description: '查看和管理周期任务',
        icon: 'automation',
        command: 'automations',
        placement: 'both',
        presentation: 'popover',
        order: 10,
        lazyLoadKey: 'optional-automation/assistant-panel',
      },
    ],
  },
] as const satisfies readonly RendererContributionManifest[];
