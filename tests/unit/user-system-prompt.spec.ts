import { describe, expect, it } from 'vitest';
import { appendConfiguredSystemPrompt } from '../../packages/desktop/app/main/ai/user-system-prompt';

describe('user system prompt composition', () => {
  it('keeps the built-in prompt first and appends the configured prompt', () => {
    expect(appendConfiguredSystemPrompt('内置规则\n', '  默认使用简体中文。  ')).toBe(
      '内置规则\n\n## 用户自定义系统提示词\n\n默认使用简体中文。',
    );
  });

  it('is a no-op when the user prompt is empty', () => {
    expect(appendConfiguredSystemPrompt('内置规则\n', '   ')).toBe('内置规则\n');
  });

  it('supports a user prompt when no base prompt was supplied', () => {
    expect(appendConfiguredSystemPrompt('', '简洁回答')).toBe(
      '## 用户自定义系统提示词\n\n简洁回答',
    );
  });
});
