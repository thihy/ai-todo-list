import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import { basename } from 'node:path';
import { app as electronApp, BrowserWindow, dialog } from 'electron';
import type { SettingsStore } from '../settings/store';
import { validateCalendarDate, validateCalendarMark } from '../settings/calendar';
import { readPptxTemplate } from '../files/office-templates';
import { logger } from '../logger';
import { pickDirectory } from './pick-directory';
import { failResult, okResult, register } from './router';
import { readBundledSystemPrompt } from '../ai/bundled-ai-resources';

export function registerSettingsHandlers(store: SettingsStore, oldRootDir: string): void {
  register('settings.get', async () => okResult({
    ...store.publicView(),
    systemPromptDefault: await readBundledSystemPrompt(),
  }));
  register('settings.choosePptTemplate', async (event) => {
    try {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const options = {
        title: '选择 PowerPoint 模板',
        properties: ['openFile'] as Array<'openFile'>,
        filters: [{ name: 'PowerPoint 演示文稿', extensions: ['pptx'] }],
      };
      const selected = owner
        ? await dialog.showOpenDialog(owner, options)
        : await dialog.showOpenDialog(options);
      if (selected.canceled || !selected.filePaths[0]) {
        return okResult({ path: null, fileName: null });
      }
      const path = selected.filePaths[0];
      if (!path.toLowerCase().endsWith('.pptx')) {
        return failResult('ppt_template_invalid', '请选择 .pptx 文件作为 PowerPoint 模板。');
      }
      await readPptxTemplate(path);
      store.patch({ pptTemplatePath: path });
      emitSettingsChanged();
      return okResult({ path, fileName: basename(path) });
    } catch (error) {
      return failResult(
        'ppt_template_invalid',
        error instanceof Error ? error.message : String(error),
      );
    }
  });
  register('settings.clearPptTemplate', () => {
    store.patch({ pptTemplatePath: null });
    emitSettingsChanged();
    return okResult({ path: null, fileName: null });
  });
  register('settings.pickSandboxDirectories', async (event) => {
    try {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const path = await pickDirectory(owner, { title: '选择要授权的沙箱目录' });
      if (path === null) return okResult([]);
      const { inspectSandboxDirectory } = await import('../ai/sandbox-local-path');
      return okResult([await inspectSandboxDirectory(path)]);
    } catch (error) {
      return failResult(
        'sandbox_directory_pick_failed',
        error instanceof Error ? error.message : String(error),
      );
    }
  });
  register('settings.checkSandbox', async () => {
    try {
      const { checkConfiguredSandbox } = await import('../ai/configured-sandbox');
      return okResult(await checkConfiguredSandbox(store, oldRootDir));
    } catch (error) {
      return failResult(
        'sandbox_check_failed',
        error instanceof Error ? error.message : String(error),
      );
    }
  });
  register('settings.set', async (_e, req) => {
    try {
      const calendarDays = { ...store.get().calendarDays };
      if (req.calendarDay) {
        const { date, mark } = req.calendarDay;
        validateCalendarDate(date);
        if (mark === null) delete calendarDays[date];
        else calendarDays[date] = validateCalendarMark(mark);
      }
      store.patch({
        ...(req.calendarDay ? { calendarDays } : {}),
        ...(req.aiEnterAction !== undefined ? { aiEnterAction: req.aiEnterAction } : {}),
        ...(req.shellExecutionMode !== undefined
          ? { shellExecutionMode: req.shellExecutionMode }
          : {}),
        ...(req.sandboxWriteDirs !== undefined ? { sandboxWriteDirs: req.sandboxWriteDirs } : {}),
        ...(req.sandboxNetworkMode !== undefined
          ? { sandboxNetworkMode: req.sandboxNetworkMode }
          : {}),
        ...(req.skillDirs !== undefined ? { skillDirs: req.skillDirs } : {}),
        ...(req.provider ? { provider: req.provider } : {}),
        ...(req.model ? { model: req.model } : {}),
        ...(req.modelLimits !== undefined ? { modelLimits: req.modelLimits } : {}),
        ...(req.streaming != null ? { streaming: req.streaming } : {}),
        ...(typeof req.apiKey === 'string' ? { apiKey: req.apiKey } : {}),
        ...(typeof req.dataDir === 'string' ? { dataDir: req.dataDir } : {}),
        ...(req.customProviderId !== undefined ? { customProviderId: req.customProviderId } : {}),
        ...(typeof req.systemPrompt === 'string' ? { systemPrompt: req.systemPrompt } : {}),
        ...(typeof req.userAgent === 'string' ? { userAgent: req.userAgent } : {}),
        ...(req.archiveAfterMinutes !== undefined
          ? { archiveAfterMinutes: req.archiveAfterMinutes }
          : {}),
        ...(req.dailyPlanReminderTime !== undefined
          ? { dailyPlanReminderTime: req.dailyPlanReminderTime }
          : {}),
        ...(typeof req.dailyPlanReminderEnabled === 'boolean'
          ? { dailyPlanReminderEnabled: req.dailyPlanReminderEnabled }
          : {}),
        ...(req.lastPlanGuideDate !== undefined
          ? { lastPlanGuideDate: req.lastPlanGuideDate }
          : {}),
        ...(req.snoozePlanGuideUntil !== undefined
          ? { snoozePlanGuideUntil: req.snoozePlanGuideUntil }
          : {}),
        ...(typeof req.autoUpdate === 'boolean' ? { autoUpdate: req.autoUpdate } : {}),
      });
      if (req.customProviders) {
        store.mergeCustomProviders(req.customProviders);
      }
      if (typeof req.autoUpdate === 'boolean') {
        try {
          const { applyAutoUpdatePreference } = await import('../updates/updater');
          applyAutoUpdatePreference(req.autoUpdate);
        } catch (err) {
          logger.warn(`updater: applyAutoUpdatePreference failed: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      const reason =
        err instanceof Error && err.message ? `保存设置失败：${err.message}` : '保存设置失败';
      return Promise.resolve(failResult('settings_set_failed', reason));
    }
    emitSettingsChanged();
    return Promise.resolve(okResult({
      ...store.publicView(),
      systemPromptDefault: await readBundledSystemPrompt(),
    }));
  });

  register('settings.chooseDataDir', async () => {
    try {
      const win = BrowserWindow.getFocusedWindow();
      const chosen = await pickDirectory(
        win,
        {
          title: '选择数据目录',
          defaultPath: store.getDataDir(),
        },
        true,
      );
      if (chosen === null) return okResult({ path: null });

      if (
        chosen === oldRootDir ||
        oldRootDir.startsWith(chosen + '\\') ||
        oldRootDir.startsWith(chosen + '/')
      ) {
        return failResult('invalid_data_dir', '新数据目录不能是当前目录的父目录或其本身');
      }

      mkdirSync(chosen, { recursive: true });

      let doCopy = true;
      let prompted = false;
      const existing = readdirSync(chosen);
      if (existing.length > 0) {
        prompted = true;
        const choice = await dialog.showMessageBox(win as never, {
          type: 'warning',
          title: '目标目录已有数据',
          message: `所选目录「${chosen}」中已存在数据。`,
          detail:
            '替换：用当前数据覆盖目标目录中的现有数据。\n' +
            '不替换：保留目标目录中的现有数据，直接切换到该目录（不复制当前数据）。',
          buttons: ['替换', '不替换', '取消'],
          defaultId: 2,
          cancelId: 2,
          noLink: true,
        });
        if (choice.response === 2) {
          return okResult({ path: null });
        }
        doCopy = choice.response === 0;
      }

      if (doCopy) {
        cpSync(oldRootDir, chosen, {
          recursive: true,
          force: true,
          errorOnExist: false,
          dereference: true,
        });
      }

      store.patch({ dataDir: chosen });
      logger.info(
        `dataDir migrated ${oldRootDir} → ${chosen} (copy=${doCopy}, prompted=${prompted}); relaunching`,
      );
      setImmediate(() => {
        electronApp.relaunch();
        electronApp.exit(0);
      });
      return okResult({ path: chosen });
    } catch (err) {
      return failResult('choose_data_dir_failed', (err as Error).message);
    }
  });

  register('app.sdkBridge.setEnabled', (_e, req) => {
    try {
      const token = store.setSdkBridgeEnabled(Boolean(req?.enabled));
      emitSettingsChanged();
      return okResult({ enabled: Boolean(req?.enabled), token });
    } catch (err) {
      return failResult('sdk_bridge_set_enabled_failed', (err as Error).message);
    }
  });

  register('app.sdkBridge.rotateToken', () => {
    try {
      const token = store.rotateSdkBridgeToken();
      emitSettingsChanged();
      return okResult({ token });
    } catch (err) {
      return failResult('sdk_bridge_rotate_failed', (err as Error).message);
    }
  });
}

export function emitSettingsChanged(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send('app:settings-changed', {});
    }
  }
}
