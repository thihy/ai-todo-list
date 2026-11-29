// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { composeRendererContributions } from '@ai-todo/app-ui';
import { SettingsModal } from '../../packages/desktop/app/renderer/components/SettingsModal';

vi.mock('../../packages/desktop/app/renderer/hooks/useTodoListApi', () => ({
  useSettings: () => ({
    data: null,
    patch: vi.fn(),
    chooseDataDir: vi.fn(async () => null),
  }),
  useSettingsPatchWithToast: () => vi.fn(),
  useStartupAiState: () => ({ state: 'idle' }),
}));

vi.mock('../../packages/desktop/app/renderer/hooks/useDimTitleBar', () => ({
  useDimTitleBar: () => undefined,
}));

describe('settings contribution adapters', () => {
  it('renders navigation from the supplied settings manifest and preserves Escape', () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const onClose = vi.fn();
    const contributions = composeRendererContributions([{
      pluginId: 'test-settings',
      settingsSections: [
        {
          id: 'settings-first',
          title: '第一页',
          group: 'test',
          order: 10,
          lazyLoadKey: 'test/first',
        },
        {
          id: 'settings-second',
          title: '第二页',
          group: 'test',
          order: 20,
          lazyLoadKey: 'test/second',
        },
      ],
    }]);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    try {
      act(() => root.render(
        <SettingsModal open onClose={onClose} contributions={contributions} />,
      ));

      const tabs = [...host.querySelectorAll<HTMLButtonElement>('.settings-modal__nav-item')];
      expect(tabs.map(tab => tab.textContent)).toEqual(['第一页', '第二页']);
      expect(tabs[0]?.getAttribute('aria-current')).toBe('true');

      act(() => tabs[1]!.click());
      expect(tabs[1]?.getAttribute('aria-current')).toBe('true');

      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }));
      });
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it('shows an explicit unavailable state when settings contributions are absent', () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    try {
      act(() => root.render(
        <SettingsModal
          open
          onClose={() => undefined}
          contributions={composeRendererContributions([])}
        />,
      ));
      expect(host.querySelector('[role="status"]')?.textContent).toContain('设置界面当前不可用');
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
