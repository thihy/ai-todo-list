import { describe, expect, it } from 'vitest';
import {
  replacePiAgentSystemPrompt,
  resolvePiAgentSystemPrompt,
} from '../../packages/desktop/app/main/ai/pi-system-prompt';

describe('Pi Agent system prompt replacement', () => {
  it('uses the built-in prompt until an override is configured', () => {
    expect(resolvePiAgentSystemPrompt('内置提示词', '   ')).toBe('内置提示词');
    expect(resolvePiAgentSystemPrompt('内置提示词', '  自定义提示词  ')).toBe('自定义提示词');
  });

  it('replaces only the fixed persona and preserves runtime instructions', () => {
    const sessionPrompt = [
      '内置固定提示词',
      '## Skills',
      '技能内容保持不变',
      '当前 PowerShell 执行方式：沙箱执行。',
    ].join('\n');
    expect(replacePiAgentSystemPrompt(
      sessionPrompt,
      '内置固定提示词',
      '替换后的固定提示词',
    )).toBe([
      '替换后的固定提示词',
      '## Skills',
      '技能内容保持不变',
      '当前 PowerShell 执行方式：沙箱执行。',
    ].join('\n'));
  });

  it('does not disturb the prompt when the applied persona cannot be found', () => {
    const sessionPrompt = 'SDK prompt\n## Skills\n技能内容';
    expect(replacePiAgentSystemPrompt(sessionPrompt, '内置固定提示词', '替换提示词'))
      .toBe(sessionPrompt);
  });
});
