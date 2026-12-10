// Settings store round-trip with redaction of API key.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from '../../packages/desktop/app/main/settings/store';

let dir: string;
let store: SettingsStore;

const configPath = () => join(dir, 'config', 'config.json');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'todo-list-settings-'));
  mkdirSync(join(dir, 'config'), { recursive: true });
  store = new SettingsStore(dir);
});

describe('SettingsStore', () => {
  it('disables legacy update preferences and refuses to re-enable them', () => {
    writeFileSync(configPath(), JSON.stringify({ autoUpdate: true }));
    const migrated = new SettingsStore(dir);
    expect(migrated.get().autoUpdate).toBe(false);
    expect(migrated.publicView().autoUpdate).toBe(false);
    expect(migrated.patch({ autoUpdate: true }).autoUpdate).toBe(false);
    expect(JSON.parse(readFileSync(configPath(), 'utf8')).autoUpdate).toBe(false);
  });
  it('ignores the retired workspace key and drops it from the saved config', () => {
    const workspace = join(dir, 'existing-work');
    writeFileSync(configPath(), JSON.stringify({ dshWorkspaceDir: workspace }));
    const reloaded = new SettingsStore(dir);
    // 2.0 不再沿用旧的工作区配置键 —— 工作区固定叫 ai-workspace。
    expect(reloaded.getAIWorkspaceDir()).not.toBe(workspace);
    reloaded.patch({ streaming: false });
    const saved = JSON.parse(readFileSync(configPath(), 'utf8'));
    expect(saved).not.toHaveProperty('dshWorkspaceDir');
  });
  it('drops retired outside-read controls while keeping writable sandbox directories', () => {
    const writable = join(dir, 'writable');
    writeFileSync(configPath(), JSON.stringify({
      externalFileAccess: 'deny',
      externalReadDirs: [dir],
      sandboxReadDirs: [dir],
      sandboxWriteDirs: [writable],
    }));
    const reloaded = new SettingsStore(dir);
    expect(reloaded.get()).not.toHaveProperty('externalFileAccess');
    expect(reloaded.get()).not.toHaveProperty('externalReadDirs');
    expect(reloaded.get()).not.toHaveProperty('sandboxReadDirs');
    expect(reloaded.get().sandboxWriteDirs).toEqual([writable]);
    reloaded.patch({ streaming: false });
    const saved = JSON.parse(readFileSync(configPath(), 'utf8'));
    expect(saved).not.toHaveProperty('externalFileAccess');
    expect(saved).not.toHaveProperty('externalReadDirs');
    expect(saved).not.toHaveProperty('sandboxReadDirs');
    expect(saved.sandboxWriteDirs).toEqual([writable]);
  });
  it('defaults auto-archive to 60 minutes', () => {
    const fresh = new SettingsStore(dir);
    expect(fresh.get().archiveAfterMinutes).toBe(60);
  });
  it('accepts a minute-granularity auto-archive threshold', () => {
    store.patch({ archiveAfterMinutes: 5 });
    expect(store.get().archiveAfterMinutes).toBe(5);
    expect(store.publicView().archiveAfterMinutes).toBe(5);
  });
  it('treats 0 minutes as "never auto-archive"', () => {
    store.patch({ archiveAfterMinutes: 0 });
    expect(store.get().archiveAfterMinutes).toBe(0);
  });
  it('converts a legacy archiveAfterDays value into minutes and drops the old key', () => {
    writeFileSync(configPath(), JSON.stringify({ archiveAfterDays: 2 }));
    const reloaded = new SettingsStore(dir);
    // 旧配置按天计 —— 2 天 = 2880 分钟，别让用户的原意在升级后丢掉。
    expect(reloaded.get().archiveAfterMinutes).toBe(2880);
    reloaded.patch({ streaming: false });
    const saved = JSON.parse(readFileSync(configPath(), 'utf8'));
    expect(saved).not.toHaveProperty('archiveAfterDays');
  });
  it('prefers an explicit archiveAfterMinutes over the legacy day key', () => {
    writeFileSync(configPath(), JSON.stringify({ archiveAfterMinutes: 15, archiveAfterDays: 2 }));
    expect(new SettingsStore(dir).get().archiveAfterMinutes).toBe(15);
  });
  it('drops the retired theme setting instead of keeping the legacy key', () => {
    writeFileSync(configPath(), JSON.stringify({ theme: 'dark' }));
    const migrated = new SettingsStore(dir);
    expect(migrated.get()).not.toHaveProperty('theme');
    expect(migrated.publicView()).not.toHaveProperty('theme');
    migrated.patch({ streaming: false });
    const saved = JSON.parse(readFileSync(configPath(), 'utf8'));
    expect(saved).not.toHaveProperty('theme');
  });
  it('resolves the AI workspace under the data dir', () => {
    const dataDir = join(dir, 'data');
    store.patch({ dataDir });
    expect(new SettingsStore(dir).getAIWorkspaceDir()).toBe(join(dataDir, 'ai-workspace'));
  });

  it('stores config under the data dir', () => {
    const dataDir = join(dir, 'data');
    store.patch({ dataDir, model: 'deepseek-reasoner' });
    const savedPath = join(dataDir, 'config', 'config.json');
    expect(existsSync(savedPath)).toBe(true);
    expect(JSON.parse(readFileSync(savedPath, 'utf8')).model).toBe('deepseek-reasoner');
    expect(JSON.parse(readFileSync(join(dir, 'config', 'config.json'), 'utf8')).dataDir).toBe(dataDir);
  });

  it('migrates a legacy userData config to the configured data dir', () => {
    const userDataDir = join(dir, 'userData');
    const defaultDataDir = join(dir, 'default-data');
    const dataDir = join(dir, 'custom-data');
    mkdirSync(userDataDir, { recursive: true });
    writeFileSync(join(userDataDir, 'config.json'), JSON.stringify({
      dataDir,
      model: 'deepseek-reasoner',
    }));

    const migrated = new SettingsStore(defaultDataDir, {
      legacyConfigPath: join(userDataDir, 'config.json'),
    });

    expect(migrated.get().model).toBe('deepseek-reasoner');
    expect(migrated.getConfigPath()).toBe(join(dataDir, 'config', 'config.json'));
    expect(JSON.parse(readFileSync(migrated.getConfigPath(), 'utf8')).dataDir).toBe(dataDir);
    expect(existsSync(join(userDataDir, 'config.json'))).toBe(false);
    expect(JSON.parse(readFileSync(join(defaultDataDir, 'config', 'config.json'), 'utf8')).dataDir).toBe(dataDir);
  });

  it('moves config when the data dir changes', () => {
    const oldDataDir = join(dir, 'old-data');
    const newDataDir = join(dir, 'new-data');
    store.patch({ dataDir: oldDataDir, model: 'deepseek-reasoner' });
    expect(JSON.parse(readFileSync(join(oldDataDir, 'config', 'config.json'), 'utf8')).model).toBe('deepseek-reasoner');
    store.patch({ dataDir: newDataDir });
    expect(JSON.parse(readFileSync(join(newDataDir, 'config', 'config.json'), 'utf8')).model).toBe('deepseek-reasoner');

    const reloaded = new SettingsStore(dir, {
      legacyConfigPath: join(dir, 'missing-legacy.json'),
    });
    // The default root keeps a tiny startup pointer; the full config and its
    // authoritative copy live under the selected data dir.
    const savedPath = join(newDataDir, 'config', 'config.json');
    expect(reloaded.getConfigPath()).toBe(savedPath);
    expect(JSON.parse(readFileSync(reloaded.getConfigPath(), 'utf8')).model).toBe('deepseek-reasoner');
    expect(JSON.parse(readFileSync(savedPath, 'utf8')).dataDir).toBe(newDataDir);
    expect(JSON.parse(readFileSync(join(dir, 'config', 'config.json'), 'utf8')).dataDir).toBe(newDataDir);
    expect(existsSync(join(oldDataDir, 'config', 'config.json'))).toBe(false);
  });
  it('persists compact size, placement, floating preference and opacity', () => {
    store.patch({ compactWindow: { enabled: false, opacity: .6, alwaysOnTop: false, manualSize: true,
      bounds: { x: -250, y: 100, width: 300, height: 200 } } });
    expect(new SettingsStore(dir).get().compactWindow).toEqual({ enabled: false, opacity: .6, alwaysOnTop: false, manualSize: true,
      bounds: { x: -250, y: 100, width: 300, height: 200 } });
  });
  it('persists skill paths and exposes the standard skill directory', () => {
    store.patch({ aiEnterAction: 'steer', skillDirs: [join(dir, 'skills')] });
    const reloaded = new SettingsStore(dir).publicView();
    expect(reloaded.aiEnterAction).toBe('steer');
    expect(reloaded.skillDirs).toEqual([join(dir, 'skills')]);
    expect(reloaded.standardSkillDir).toMatch(/[\\/]\.agents[\\/]skills$/);
  });

  it('persists the user system prompt and clears it without retaining whitespace', () => {
    store.patch({ systemPrompt: '  默认使用简体中文，回答尽量简洁。  ' });
    expect(store.get().systemPrompt).toBe('默认使用简体中文，回答尽量简洁。');
    expect(new SettingsStore(dir).publicView().systemPrompt).toBe('默认使用简体中文，回答尽量简洁。');

    store.patch({ systemPrompt: '   ' });
    expect(new SettingsStore(dir).get().systemPrompt).toBe('');
  });

  it('persists the selected PowerPoint template and exposes its file name', () => {
    const templatePath = join(dir, '模板.pptx');
    store.patch({ pptTemplatePath: templatePath });
    expect(new SettingsStore(dir).get().pptTemplatePath).toBe(templatePath);
    expect(store.publicView()).toMatchObject({
      pptTemplatePath: templatePath,
      pptTemplateName: '模板.pptx',
    });
    store.patch({ pptTemplatePath: null });
    expect(store.publicView()).toMatchObject({
      pptTemplatePath: null,
      pptTemplateName: null,
    });
  });

  it('rejects invalid access settings before committing other changes', () => {
    expect(() => store.patch({ model: 'changed', skillDirs: ['relative'] } as never)).toThrow();
    expect(new SettingsStore(dir).get().model).toBe('deepseek-chat');
  });
  it('returns defaults when config is missing', () => {
    const v = store.get();
    expect(v.model).toBe('deepseek-chat');
    expect(v.streaming).toBe(true);
    expect(v.apiKey).toBeNull();
  });

  it('patches and persists', () => {
    store.patch({ model: 'deepseek-reasoner', streaming: false });
    const reloaded = new SettingsStore(dir).get();
    expect(reloaded.model).toBe('deepseek-reasoner');
    expect(reloaded.streaming).toBe(false);
  });

  it('redacts apiKey in public view', () => {
    store.patch({ apiKey: 'sk-abcdefgh-1234567890' });
    const view = store.publicView();
    expect(view.apiKeyRedacted).toContain('*');
    expect(view.apiKeyRedacted).not.toContain('abcdefgh');
    expect(view.connected).toBe(true);
  });

  it('records heartbeat and accumulates cost', () => {
    store.recordHeartbeat();
    store.addCost(0.123);
    store.addCost(0.045);
    const v = store.get();
    expect(v.lastHeartbeatAt).not.toBeNull();
    expect(Math.abs(v.monthlyCostUsd - 0.168)).toBeLessThan(1e-6);
  });

  // 「今日待办」 三字段：默认 / round-trip / publicView 暴露。用来锁住
  // PlanGuideModal / plan-reminder 的契约。
  it('default plan-guide fields', () => {
    const v = store.get();
    expect(v.dailyPlanReminderTime).toBe('09:00');
    expect(v.lastPlanGuideDate).toBeNull();
    expect(v.snoozePlanGuideUntil).toBeNull();
  });

  it('patches and persists plan-guide fields', () => {
    store.patch({
      dailyPlanReminderTime: '07:30',
      lastPlanGuideDate: '2026-09-11',
      snoozePlanGuideUntil: 1_726_100_000_000,
    });
    const reloaded = new SettingsStore(dir).get();
    expect(reloaded.dailyPlanReminderTime).toBe('07:30');
    expect(reloaded.lastPlanGuideDate).toBe('2026-09-11');
    expect(reloaded.snoozePlanGuideUntil).toBe(1_726_100_000_000);
  });

  it('exposes plan-guide fields in publicView', () => {
    store.patch({
      dailyPlanReminderTime: '08:00',
      lastPlanGuideDate: '2026-09-10',
      snoozePlanGuideUntil: 1_726_099_000_000,
    });
    const view = store.publicView();
    expect(view.dailyPlanReminderTime).toBe('08:00');
    expect(view.lastPlanGuideDate).toBe('2026-09-10');
    expect(view.snoozePlanGuideUntil).toBe(1_726_099_000_000);
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});
