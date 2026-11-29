import { useEffect, useRef } from 'react';
import {
  useSettings as usePackageSettings,
  useSettingsPatchWithToast as usePackageSettingsPatchWithToast,
  useTagList as usePackageTagList,
} from '@ai-todo/app-ui';
import type { SettingsGetRes, TagCatalogEntry } from '../../shared/ipc-schema';
import type {
  AppEvent,
  AppEventMap,
  SettingsPatchArgs,
} from '../../shared/todo-list-api';

export * from '@ai-todo/app-ui';

export function useSettings(): {
  data: SettingsGetRes | null;
  syncing: boolean;
  patch: (patch: SettingsPatchArgs) => Promise<void>;
  chooseDataDir: () => Promise<string | null>;
} {
  return usePackageSettings() as unknown as {
    data: SettingsGetRes | null;
    syncing: boolean;
    patch: (patch: SettingsPatchArgs) => Promise<void>;
    chooseDataDir: () => Promise<string | null>;
  };
}

export function useSettingsPatchWithToast(): (patch: SettingsPatchArgs) => Promise<void> {
  return usePackageSettingsPatchWithToast() as unknown as (
    patch: SettingsPatchArgs,
  ) => Promise<void>;
}

export function useTagList(opts?: { activeOnly?: boolean }): {
  data: TagCatalogEntry[];
  loading: boolean;
  refresh: () => Promise<void>;
} {
  return usePackageTagList(opts) as unknown as {
    data: TagCatalogEntry[];
    loading: boolean;
    refresh: () => Promise<void>;
  };
}

/**
 * The moved feature hooks expose the narrow host event set. Legacy renderer
 * surfaces still include editor-only events, so keep that compatibility map
 * at the application boundary.
 */
export function useAppEvent<E extends AppEvent>(
  event: E,
  cb: (payload: AppEventMap[E]) => void,
): void {
  const callback = useRef(cb);
  callback.current = cb;
  useEffect(() => window.todoList.on(event, (payload) => callback.current(payload)), [event]);
}
