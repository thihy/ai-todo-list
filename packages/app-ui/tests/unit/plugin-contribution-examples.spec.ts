import { describe, expect, it } from 'vitest';
import type { RendererContributionManifest } from '@ai-todo/contracts';
import { composeRendererContributions } from '../../src/index.js';

const manifest = {
  pluginId: 'feature-demo',
  navigation: [{
    id: 'demo-navigation',
    label: 'Demo',
    route: '/demo',
    order: 10,
  }],
  panes: [{
    id: 'demo-pane',
    route: '/demo',
    title: 'Demo',
    slot: 'primary',
    order: 10,
    lazyLoadKey: 'features/demo',
  }],
  settingsSections: [{
    id: 'demo-settings',
    title: 'Demo',
    group: 'features',
    order: 10,
    lazyLoadKey: 'features/demo-settings',
  }],
  editorEntries: [{
    id: 'demo-editor',
    label: 'Demo editor',
    documentKinds: ['demo'],
    fileExtensions: ['.demo'],
    defaultTitle: 'Demo',
    icon: 'document',
    order: 10,
    editorLazyLoadKey: 'editors/demo',
    previewLazyLoadKey: 'editors/demo-preview',
  }],
} satisfies RendererContributionManifest;

describe('documented renderer contribution examples', () => {
  it('composes the type-checked manifest', () => {
    const result = composeRendererContributions([manifest]);

    expect(result.errors).toEqual([]);
    expect(result.navigation).toMatchObject([{ id: 'demo-navigation' }]);
    expect(result.panes).toMatchObject([{ id: 'demo-pane' }]);
    expect(result.settingsSections).toMatchObject([{ id: 'demo-settings' }]);
    expect(result.editorEntries).toMatchObject([{ id: 'demo-editor' }]);
  });
});
