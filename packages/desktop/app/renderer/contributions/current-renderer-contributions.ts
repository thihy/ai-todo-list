import { taskPaneIds } from '@ai-todo/tasks/manifest';
import { aiPaneIds } from '@ai-todo/ai/manifest';
import {
  composeRendererContributions,
} from '@ai-todo/app-ui';
import type {
  ComposedRendererContributions,
  RendererContributionManifest,
  RendererPaneContribution,
} from '@ai-todo/contracts';
import { WORKSPACE_RENDERER_MANIFESTS } from '../../shared/renderer-manifests';

export const CURRENT_PANE_IDS = { ...taskPaneIds, ...aiPaneIds } as const;

export type CurrentPaneId = (typeof CURRENT_PANE_IDS)[keyof typeof CURRENT_PANE_IDS];

export const CURRENT_RENDERER_MANIFESTS:
readonly RendererContributionManifest[] = WORKSPACE_RENDERER_MANIFESTS;

export const CURRENT_RENDERER_CONTRIBUTIONS = composeRendererContributions(
  CURRENT_RENDERER_MANIFESTS,
);

export function findPaneContribution(
  contributions: ComposedRendererContributions,
  id: CurrentPaneId,
): RendererPaneContribution | null {
  return contributions.panes.find(pane => pane.id === id) ?? null;
}

export function initialSettingsSectionId(
  contributions: ComposedRendererContributions,
): string | null {
  return contributions.settingsSections.find(section => section.id === 'renderer-settings-model')?.id
    ?? contributions.settingsSections[0]?.id
    ?? null;
}
