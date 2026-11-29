import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SettingsStore } from '../../packages/desktop/app/main/settings/store';
import { resolveEndpoint } from '../../packages/desktop/app/main/ai/endpoints';
import { createPiModel } from '../../packages/desktop/app/main/ai/pi-model';
const SYSTEM_PROMPT = resolve(__dirname, '../../resources/ai/system-prompt.md');
vi.mock('electron', () => ({ app: { getPath: () => '.', getAppPath: () => '.' }, BrowserWindow: { getAllWindows: () => [] } }));

describe('Pi custom model image capability', () => {
  it('constructs a provider client for a configured HTTPS endpoint', () => {
    const baseUrl = 'https://api.example.com/v1';
    expect(createPiModel({ protocol: 'openai', baseUrl, apiKey: 'never-sent', model: 'test' }, '').model.baseUrl).toBe(baseUrl);
  });
  it.each([true, false, undefined])('uses the configured capability (%s)', supportsImageInput => {
    const endpoint = resolveEndpoint({ provider: 'custom', customProviderId: 'fixture', model: 'vision', apiKey: null, customProviders: [{ id: 'fixture', name: 'Fixture', protocol: 'openai', baseUrl: 'http://127.0.0.1:9999/v1', apiKey: 'test', model: 'vision', supportsImageInput }] })!;
    expect(createPiModel(endpoint, '').model.input).toEqual(supportsImageInput ? ['text', 'image'] : ['text']);
  });
});

describe('能力声明的归属：模型，不是实例', () => {
  // 视觉能力是模型的属性。同一个自定义实例换模型时继承旧勾选，等于把图片
  // 发给纯文本模型换 400，所以 store 必须在 model 变化时重置。
  let dir: string;
  let store: SettingsStore;
  const inst = {
    id: 'a',
    name: 'gw',
    protocol: 'openai' as const,
    baseUrl: 'https://example.test/v1',
    apiKey: 'k',
    model: 'qwen2.5-vl',
    supportsImageInput: true,
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-imgcap-'));
    store = new SettingsStore(dir);
    store.mergeCustomProviders([inst]);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('模型不变时保留视觉声明', () => {
    const v = store.get();
    expect(v.customProviders[0]?.model).toBe('qwen2.5-vl');
    expect(v.customProviders[0]?.supportsImageInput).toBe(true);
  });

  it('模型一换，视觉声明重置为 false（fail-closed）', () => {
    store.mergeCustomProviders([{ ...inst, model: 'qwen2.5-text' }]);
    const v = store.get();
    expect(v.customProviders[0]?.model).toBe('qwen2.5-text');
    expect(v.customProviders[0]?.supportsImageInput).toBe(false);
  });
});

describe('ai_models 报告解析后的能力，而不是读设置原始值', () => {
  it('工具源码必须从 llm seam 解析，而不是回读 settings 的勾选框', () => {
    const src = readFileSync(resolve(__dirname, '../../packages/desktop/app/main/ai/domain-tools.ts'), 'utf8');
    const body = src.slice(src.indexOf("name: 'ai_models'"), src.indexOf("name: 'ai_stats'"));
    expect(body).toContain('resolveModel');
    expect(body).toContain('canReadImages');
    // 勾选框只是喂给 llm 层的输入；这里若回读 settings，就成了第二条真值链。
    expect(body).not.toContain('settings.get().customProviders');
  });
});

describe('prompt 不再教模型绕路', () => {
  it('system-prompt.md 不再把 pwsh 写成读图的可用退路', () => {
    const yml = readFileSync(SYSTEM_PROMPT, 'utf8');
    // 旧文案把 pwsh 写成「工具集里没有 read_image 就用它」的备选方案，
    // 那条退路就是模型跑去 Windows OCR 的原因。
    expect(yml).not.toContain('工具集里没有就用 pwsh');
    expect(yml).not.toContain('按格式解 PNG / JPEG');
  });

  it('明确禁止 OCR，并说明纯文本模型该换模型而不是绕路', () => {
    const yml = readFileSync(SYSTEM_PROMPT, 'utf8');
    expect(yml).toContain('不要用 OCR');
    // `Windows.Media.Ocr` 只允许作为「不要这么做」的举例出现，必须紧邻禁令。
    const idx = yml.indexOf('Windows.Media.Ocr');
    expect(idx).toBeGreaterThan(-1);
    expect(yml.slice(Math.max(0, idx - 60), idx)).toContain('不要用');
  });
});
