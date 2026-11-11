// Settings store round-trip with redaction of API key.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from '../../src/main/settings/store';

let dir: string;
let store: SettingsStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'todo-list-settings-'));
  store = new SettingsStore(dir);
});

describe('SettingsStore', () => {
  it('disables legacy update preferences and refuses to re-enable them', () => {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ autoUpdate: true }));
    const migrated = new SettingsStore(dir);
    expect(migrated.get().autoUpdate).toBe(false);
    expect(migrated.publicView().autoUpdate).toBe(false);
    expect(migrated.patch({ autoUpdate: true }).autoUpdate).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')).autoUpdate).toBe(false);
  });
  it('adopts a former workspace setting without retaining the former config key', () => {
    const workspace = join(dir, 'existing-work');
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ dshWorkspaceDir: workspace }));
    const migrated = new SettingsStore(dir);
    expect(migrated.getAIWorkspaceDir()).toBe(workspace);
    expect(migrated.publicView().aiWorkspaceDir).toBe(workspace);
    migrated.patch({ streaming: false });
    const saved = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
    expect(saved.aiWorkspaceDir).toBe(workspace); expect(saved).not.toHaveProperty('dshWorkspaceDir');
  });
  it('drops the retired theme setting instead of keeping the legacy key', () => {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ theme: 'dark' }));
    const migrated = new SettingsStore(dir);
    expect(migrated.get()).not.toHaveProperty('theme');
    expect(migrated.publicView()).not.toHaveProperty('theme');
    migrated.patch({ streaming: false });
    const saved = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
    expect(saved).not.toHaveProperty('theme');
  });
  it('keeps existing workspace files in place while new installations use the application directory', () => {
    const dataDir = join(dir, 'data');
    store.patch({ dataDir });
    expect(store.getAIWorkspaceDir()).toBe(join(dataDir, 'ai-workspace'));
    const legacy = join(dataDir, 'dsh_workspace'); mkdirSync(legacy, { recursive: true });
    expect(store.getAIWorkspaceDir()).toBe(join(dataDir, 'ai-workspace'));
    writeFileSync(join(legacy, 'keep.txt'), 'original');
    expect(new SettingsStore(dir).getAIWorkspaceDir()).toBe(legacy);
    expect(readFileSync(join(legacy, 'keep.txt'), 'utf8')).toBe('original');
    expect(existsSync(join(dataDir, 'ai-workspace'))).toBe(false);
  });
  it('persists compact size, placement, floating preference and opacity', () => {
    store.patch({ compactWindow: { enabled: false, opacity: .6, alwaysOnTop: false, manualSize: true,
      bounds: { x: -250, y: 100, width: 300, height: 200 } } });
    expect(new SettingsStore(dir).get().compactWindow).toEqual({ enabled: false, opacity: .6, alwaysOnTop: false, manualSize: true,
      bounds: { x: -250, y: 100, width: 300, height: 200 } });
  });
  it('persists external access and exposes standard skill paths', () => {
    store.patch({ aiEnterAction: 'steer', externalFileAccess: 'ask', externalReadDirs: [dir], skillDirs: [join(dir, 'skills')] });
    const reloaded = new SettingsStore(dir).publicView();
    expect(reloaded.externalFileAccess).toBe('ask');
    expect(reloaded.aiEnterAction).toBe('steer');
    expect(reloaded.externalReadDirs).toEqual([dir]);
    expect(reloaded.skillDirs).toEqual([join(dir, 'skills')]);
    expect(reloaded.standardSkillDir).toMatch(/[\\/]\.agents[\\/]skills$/);
  });

  it('rejects invalid access settings before committing other changes', () => {
    expect(() => store.patch({ model: 'changed', externalReadDirs: ['relative'] } as never)).toThrow();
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
