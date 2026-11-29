import { describe, expect, it } from 'vitest';
import type { RendererContributionManifest } from '@ai-todo/contracts';
import { composeRendererContributions } from '../../src/index.js';

describe('renderer contribution manifests', () => {
  it('composes every contribution point in stable order', () => {
    const manifest: RendererContributionManifest = {
      pluginId: 'feature-demo',
      navigation: [
        { id: 'nav-secondary', label: 'Secondary', route: '/secondary', order: 20 },
        { id: 'nav-primary', label: 'Primary', route: '/primary', order: 10 },
      ],
      panes: [
        {
          id: 'pane-main',
          route: '/primary',
          title: 'Primary pane',
          slot: 'primary',
          order: 10,
          lazyLoadKey: 'features/primary',
        },
      ],
      settingsSections: [
        {
          id: 'settings-primary',
          title: 'Primary settings',
          group: 'features',
          order: 10,
          lazyLoadKey: 'features/primary-settings',
        },
      ],
      editorEntries: [
        {
          id: 'editor-demo',
          label: 'Demo editor',
          documentKinds: ['demo'],
          fileExtensions: ['.demo'],
          defaultTitle: 'Demo',
          icon: 'document',
          order: 10,
          editorLazyLoadKey: 'editors/demo',
          previewLazyLoadKey: 'editors/demo-preview',
          createLazyLoadKey: 'editors/demo-create',
        },
      ],
    };

    const result = composeRendererContributions([manifest]);

    expect(result.errors).toEqual([]);
    expect(result.navigation.map(item => item.id)).toEqual([
      'nav-primary',
      'nav-secondary',
    ]);
    expect(result.panes).toMatchObject([{ id: 'pane-main', lazyLoadKey: 'features/primary' }]);
    expect(result.settingsSections).toMatchObject([{ id: 'settings-primary' }]);
    expect(result.editorEntries).toMatchObject([{
      id: 'editor-demo',
      documentKinds: ['demo'],
    }]);
  });

  it('omits disabled plugins without producing an error', () => {
    const result = composeRendererContributions([{
      pluginId: 'feature-disabled',
      enabled: false,
      panes: [{
        id: 'pane-disabled',
        route: '/disabled',
        title: 'Disabled',
        slot: 'primary',
        order: 1,
        lazyLoadKey: 'features/disabled',
      }],
    }]);

    expect(result.panes).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  it('rejects a colliding plugin as one unit and keeps the first plugin intact', () => {
    const result = composeRendererContributions([
      {
        pluginId: 'feature-first',
        panes: [{
          id: 'pane-shared',
          route: '/first',
          title: 'First',
          slot: 'primary',
          order: 1,
          lazyLoadKey: 'features/first',
        }],
      },
      {
        pluginId: 'feature-second',
        navigation: [{
          id: 'nav-second',
          label: 'Second',
          route: '/second',
          order: 2,
        }],
        panes: [{
          id: 'pane-shared',
          route: '/second',
          title: 'Second',
          slot: 'primary',
          order: 2,
          lazyLoadKey: 'features/second',
        }],
        settingsSections: [{
          id: 'settings-second',
          title: 'Second settings',
          group: 'features',
          order: 2,
          lazyLoadKey: 'features/second-settings',
        }],
      },
    ]);

    expect(result.panes).toMatchObject([{ id: 'pane-shared', title: 'First' }]);
    expect(result.navigation).toEqual([]);
    expect(result.settingsSections).toEqual([]);
    expect(result.errors).toMatchObject([{
      pluginId: 'feature-second',
      kind: 'pane',
      code: 'duplicate_id',
      contributionId: 'pane-shared',
    }]);
  });

  it('uses one contribution id namespace across every contribution point', () => {
    const result = composeRendererContributions([
      {
        pluginId: 'feature-navigation',
        navigation: [{
          id: 'shared-entry',
          label: 'Navigation',
          route: '/navigation',
          order: 1,
        }],
      },
      {
        pluginId: 'feature-settings',
        settingsSections: [{
          id: 'shared-entry',
          title: 'Settings',
          group: 'features',
          order: 1,
          lazyLoadKey: 'features/settings',
        }],
      },
    ]);

    expect(result.navigation).toMatchObject([{ id: 'shared-entry' }]);
    expect(result.settingsSections).toEqual([]);
    expect(result.errors).toMatchObject([{
      pluginId: 'feature-settings',
      kind: 'settings',
      code: 'duplicate_id',
      contributionId: 'shared-entry',
    }]);
  });

  it('lets several active plugins consume the same host push event', () => {
    const result = composeRendererContributions([
      {
        pluginId: 'feature-first',
        pushEvents: [{ name: 'app:data-changed' }],
        panes: [{
          id: 'pane-first',
          route: '/first',
          title: 'First',
          slot: 'primary',
          order: 1,
          lazyLoadKey: 'features/first',
        }],
      },
      {
        pluginId: 'feature-second',
        pushEvents: [{ name: 'app:data-changed' }],
        panes: [{
          id: 'pane-second',
          route: '/second',
          title: 'Second',
          slot: 'primary',
          order: 2,
          lazyLoadKey: 'features/second',
        }],
      },
    ]);

    expect(result.errors).toEqual([]);
    expect(result.pushEvents.map(event => event.name)).toEqual([
      'app:data-changed',
    ]);
    expect(result.panes.map(pane => pane.id)).toEqual([
      'pane-first',
      'pane-second',
    ]);
  });

  it('reports invalid lazy-load keys without breaking the rest of the manifest', () => {
    const result = composeRendererContributions([
      {
        pluginId: 'feature-broken',
        settingsSections: [{
          id: 'settings-broken',
          title: 'Broken',
          group: 'features',
          order: 1,
          lazyLoadKey: '../node:fs',
        }],
      },
      {
        pluginId: 'feature-healthy',
        settingsSections: [{
          id: 'settings-healthy',
          title: 'Healthy',
          group: 'features',
          order: 2,
          lazyLoadKey: 'features/healthy',
        }],
      },
    ]);

    expect(result.settingsSections).toMatchObject([{ id: 'settings-healthy' }]);
    expect(result.errors).toMatchObject([{
      pluginId: 'feature-broken',
      kind: 'settings',
      code: 'invalid_contribution',
    }]);
  });

  it('reports invalid manifest ids and duplicate plugin manifests', () => {
    const result = composeRendererContributions([
      {
        pluginId: 'Not Stable',
        navigation: [{
          id: 'nav-invalid-plugin',
          label: 'Invalid',
          route: '/invalid',
          order: 1,
        }],
      },
      {
        pluginId: 'feature-duplicate',
        panes: [{
          id: 'pane-first',
          route: '/first',
          title: 'First',
          slot: 'primary',
          order: 1,
          lazyLoadKey: 'features/first',
        }],
      },
      {
        pluginId: 'feature-duplicate',
        panes: [{
          id: 'pane-second',
          route: '/second',
          title: 'Second',
          slot: 'primary',
          order: 2,
          lazyLoadKey: 'features/second',
        }],
      },
    ]);

    expect(result.navigation).toEqual([]);
    expect(result.panes).toMatchObject([{ id: 'pane-first' }]);
    expect(result.errors).toMatchObject([
      {
        pluginId: 'Not Stable',
        kind: 'manifest',
        code: 'invalid_contribution',
      },
      {
        pluginId: 'feature-duplicate',
        kind: 'manifest',
        code: 'duplicate_id',
        contributionId: 'feature-duplicate',
      },
    ]);
  });
});
