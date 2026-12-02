import { describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from '../../packages/desktop/app/main/settings/store';
import { resolveEndpoint } from '../../packages/desktop/app/main/ai/endpoints';
import { createPiModel } from '../../packages/desktop/app/main/ai/pi-model';
import { DEFAULT_MODEL_TOKEN_LIMITS, resolveModelTokenLimits } from '../../packages/desktop/app/shared/model-token-limits';

vi.mock('electron', () => ({ app: { getPath: () => '.', getAppPath: () => '.' }, BrowserWindow: { getAllWindows: () => [] } }));

describe('model token limits', () => {
  const instance = { id: 'local', name: 'Local', protocol: 'openai' as const, baseUrl: 'http://127.0.0.1:9999/v1', apiKey: 'unit-secret', model: 'large' };
  it.each([
    { contextWindow: 0, maxTokens: 1 }, { contextWindow: -1, maxTokens: 1 },
    { contextWindow: 100.5, maxTokens: 1 }, { contextWindow: Infinity, maxTokens: 1 },
    { contextWindow: Number.MAX_SAFE_INTEGER + 1, maxTokens: 1 },
    { contextWindow: 10000, maxTokens: 0 }, { contextWindow: 10000, maxTokens: 1.5 },
    { contextWindow: 10000, maxTokens: 10000 }, { contextWindow: 10000, maxTokens: 10001 },
  ])('rejects invalid limits %j', limits => expect(() => resolveModelTokenLimits(limits)).toThrow());

  it('preserves limits and secrets across merges, model switches and disk reload', () => {
    const dir = mkdtempSync(join(tmpdir(), 'model-limits-'));
    try {
      const store = new SettingsStore(dir);
      store.patch({ provider: 'custom', customProviderId: 'local' });
      store.mergeCustomProviders([{ ...instance, contextWindow: 1000000, maxTokens: 32000 }, { ...instance, id: 'other', contextWindow: 256000, maxTokens: 16000 }]);
      store.mergeCustomProviders([{ ...instance, apiKey: undefined }, { ...instance, id: 'other', apiKey: undefined }]);
      const restored = new SettingsStore(dir);
      expect(restored.publicView().customProviders).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'local', contextWindow: 1000000, maxTokens: 32000 }),
        expect.objectContaining({ id: 'other', contextWindow: 256000, maxTokens: 16000 }),
      ]));
      expect(restored.get().customProviders[0].apiKey).toBe('unit-secret');
      expect(JSON.stringify(restored.publicView())).not.toContain('unit-secret');
      expect(createPiModel(resolveEndpoint(restored.get())!, '').model).toMatchObject({ contextWindow: 1000000, maxTokens: 32000 });
      const before = readFileSync(join(dir, 'config', 'config.json'), 'utf8');
      expect(() => restored.mergeCustomProviders([{ ...instance, contextWindow: 10, maxTokens: 20 }])).toThrow('小于');
      expect(readFileSync(join(dir, 'config', 'config.json'), 'utf8')).toBe(before);
      restored.mergeCustomProviders([{ ...instance, model: 'different' }]);
      expect(restored.get().customProviders[0]).toMatchObject(DEFAULT_MODEL_TOKEN_LIMITS);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('keeps built-in capacities per provider/model and rejects bad new maps', () => {
    const dir = mkdtempSync(join(tmpdir(), 'model-limits-'));
    try {
      const store = new SettingsStore(dir);
      store.patch({ provider: 'ollama', model: 'large', modelLimits: { 'ollama:large': { contextWindow: 1000000, maxTokens: 32000 }, 'ollama:small': { contextWindow: 32000, maxTokens: 4000 } } });
      expect(resolveEndpoint(store.get())).toMatchObject({ contextWindow: 1000000, maxTokens: 32000 });
      store.patch({ model: 'small' });
      expect(resolveEndpoint(store.get())).toMatchObject({ contextWindow: 32000, maxTokens: 4000 });
      store.patch({ model: 'unconfigured' });
      expect(resolveEndpoint(store.get())).toMatchObject(DEFAULT_MODEL_TOKEN_LIMITS);
      expect(() => store.patch({ modelLimits: { invalid: { contextWindow: -100, maxTokens: 10 } } })).toThrow();
      expect(Object.keys(new SettingsStore(dir).get().modelLimits)).toHaveLength(2);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('loads legacy and malformed persisted overrides using compatible defaults', () => {
    const dir = mkdtempSync(join(tmpdir(), 'model-limits-'));
    try {
      mkdirSync(join(dir, 'config'), { recursive: true });
      writeFileSync(join(dir, 'config', 'config.json'), JSON.stringify({ provider: 'custom', customProviders: [instance] }));
      expect(resolveEndpoint(new SettingsStore(dir).get())).toMatchObject(DEFAULT_MODEL_TOKEN_LIMITS);
      writeFileSync(join(dir, 'config', 'config.json'), JSON.stringify({ provider: 'custom', customProviders: [{ ...instance, contextWindow: '1000000', maxTokens: 32000 }], modelLimits: { 'ollama:bad': { contextWindow: 100, maxTokens: 200 } } }));
      const store = new SettingsStore(dir);
      expect(resolveEndpoint(store.get())).toMatchObject(DEFAULT_MODEL_TOKEN_LIMITS);
      expect(store.get().modelLimits['ollama:bad']).toEqual(DEFAULT_MODEL_TOKEN_LIMITS);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
