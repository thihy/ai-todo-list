import type { RendererContributionManifest } from '@ai-todo/contracts';

export const petManifest = {
  pluginId: 'plugin-pet',
  pushEvents: [{ name: 'pet:changed' }],
} as const satisfies RendererContributionManifest;
