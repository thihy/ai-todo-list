import { describe, expect, it } from 'vitest';
import { composeRendererContributions, parseHash, routeToHash } from '@ai-todo/app-ui';
import {
  CURRENT_PANE_IDS,
  CURRENT_RENDERER_CONTRIBUTIONS,
  CURRENT_RENDERER_MANIFESTS,
  findPaneContribution,
  initialSettingsSectionId,
} from '../../packages/desktop/app/renderer/contributions/current-renderer-contributions';

describe('current renderer contribution composition', () => {
  it('registers the current panes and settings sections without manifest errors', () => {
    expect(CURRENT_RENDERER_CONTRIBUTIONS.errors).toEqual([]);
    expect(CURRENT_RENDERER_CONTRIBUTIONS.panes.map(pane => pane.id)).toEqual([
      CURRENT_PANE_IDS.ai,
      CURRENT_PANE_IDS.stats,
      CURRENT_PANE_IDS.taskList,
      CURRENT_PANE_IDS.taskDetail,
    ]);
    expect(CURRENT_RENDERER_CONTRIBUTIONS.panes.map(pane => pane.route)).toEqual([
      '/ai',
      '/stats',
      '/list',
      '/todo',
    ]);
    expect(CURRENT_RENDERER_CONTRIBUTIONS.settingsSections.map(section => section.title)).toEqual([
      '通用',
      '模型',
      '系统提示词',
      '数据',
      '标签',
      '链接',
      '插件管理',
      'PPT 模板',
      '提醒',
      '外部访问',
      'AI 文件与技能',
      '文件访问',
      '安全',
      '健康',
      '关于',
    ]);
    expect(initialSettingsSectionId(CURRENT_RENDERER_CONTRIBUTIONS))
      .toBe('renderer-settings-model');
  });

  it('keeps task, drawing, filter, stats, AI, and settings deep links route-compatible', () => {
    const routes = [
      '#/list/today?sort=due',
      '#/stats',
      '#/ai',
      '#/settings',
    ];
    for (const hash of routes) expect(parseHash(hash).name).not.toBe('home');

    const drawing = {
      name: 'todo' as const,
      id: '01TASK',
      drawingId: 'file:01TASK:%E7%BB%98%E5%9B%BE.excalidraw',
    };
    expect(parseHash(routeToHash(drawing))).toEqual(drawing);
    expect(CURRENT_RENDERER_CONTRIBUTIONS.panes.some(pane => pane.route === '/todo'))
      .toBe(true);
  });

  it('supports a reduced composition without forcing core settings or AI', () => {
    const statsOnly = CURRENT_RENDERER_MANIFESTS.filter(
      manifest => manifest.pluginId === 'core-stats',
    );
    const reduced = composeRendererContributions(statsOnly);

    expect(reduced.errors).toEqual([]);
    expect(reduced.panes.map(pane => pane.id)).toEqual([CURRENT_PANE_IDS.stats]);
    expect(reduced.settingsSections).toEqual([]);
    expect(findPaneContribution(reduced, CURRENT_PANE_IDS.taskList)).toBeNull();
    expect(findPaneContribution(reduced, CURRENT_PANE_IDS.taskDetail)).toBeNull();
    expect(findPaneContribution(reduced, CURRENT_PANE_IDS.ai)).toBeNull();
  });

  it('selects the first available settings section when the model pane is excluded', () => {
    const settings = CURRENT_RENDERER_MANIFESTS.find(
      manifest => manifest.pluginId === 'core-shell',
    );
    expect(settings).toBeDefined();
    const reduced = composeRendererContributions([{
      pluginId: settings!.pluginId,
      settingsSections: settings!.settingsSections!.filter(
        section => section.id !== 'renderer-settings-model',
      ),
    }]);

    expect(reduced.errors).toEqual([]);
    expect(initialSettingsSectionId(reduced)).toBe('renderer-settings-general');
  });
});
