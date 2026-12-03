// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { composeRendererContributions } from '@ai-todo/app-ui';
import { SettingsModal } from '../../packages/desktop/app/renderer/components/SettingsModal';
import type { SettingsGetRes } from '../../packages/desktop/app/shared/ipc-schema';

const state = vi.hoisted(() => ({
  data: null as SettingsGetRes | null,
}));

vi.mock('../../packages/desktop/app/renderer/hooks/useTodoListApi', () => ({
  useSettings: () => ({
    data: state.data,
    patch: vi.fn(),
    chooseDataDir: vi.fn(async () => null),
  }),
  useSettingsPatchWithToast: () => vi.fn(),
  useStartupAiState: () => ({ state: 'idle' }),
}));

vi.mock('../../packages/desktop/app/renderer/hooks/useDimTitleBar', () => ({
  useDimTitleBar: () => undefined,
}));

describe('PowerPoint template settings pane', () => {
  it('shows the selected template and invokes the native picker', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    state.data = {
      pptTemplatePath: 'C:\\Templates\\品牌模板.pptx',
      pptTemplateName: '品牌模板.pptx',
    } as SettingsGetRes;
    const choosePptTemplate = vi.fn(async () => ({
      ok: true as const,
      data: { path: 'C:\\Templates\\新模板.pptx', fileName: '新模板.pptx' },
    }));
    Object.assign(window, {
      todoList: {
        settings: {
          choosePptTemplate,
          clearPptTemplate: vi.fn(),
        },
      },
    });

    const contributions = composeRendererContributions([{
      pluginId: 'test-ppt-template',
      settingsSections: [{
        id: 'settings-ppt-template',
        title: 'PPT 模板',
        group: 'application',
        order: 10,
        lazyLoadKey: 'current/settings-ppt-template',
      }],
    }]);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    try {
      act(() => root.render(
        <SettingsModal open onClose={() => undefined} contributions={contributions} />,
      ));
      const input = host.querySelector<HTMLInputElement>('input[aria-label="当前 PowerPoint 模板"]');
      expect(input?.value).toBe('C:\\Templates\\品牌模板.pptx');

      const choose = [...host.querySelectorAll<HTMLButtonElement>('button')]
        .find(button => button.textContent?.includes('选择模板'));
      expect(choose).toBeTruthy();
      await act(async () => {
        choose!.click();
        await Promise.resolve();
      });
      expect(choosePptTemplate).toHaveBeenCalledOnce();
      expect(host.querySelector('[role="status"]')?.textContent).toContain('新模板.pptx');
    } finally {
      act(() => root.unmount());
      host.remove();
      delete (window as unknown as { todoList?: unknown }).todoList;
      state.data = null;
    }
  });
});
