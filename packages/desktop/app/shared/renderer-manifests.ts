import type { RendererContributionManifest } from '@ai-todo/contracts';
import { GENERATED_WORKSPACE_RENDERER_MANIFESTS } from './generated/renderer-manifests';

/**
 * The single renderer-side composition input shared by the app shell and the
 * preload event allowlist. The checked-in artifact is generated from the
 * public manifest export of each selected package before the app is bundled.
 */
export const WORKSPACE_RENDERER_MANIFESTS:
readonly RendererContributionManifest[] =
  GENERATED_WORKSPACE_RENDERER_MANIFESTS;
