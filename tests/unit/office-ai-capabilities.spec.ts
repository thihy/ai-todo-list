import { expect, it } from 'vitest';
import { resolve } from 'node:path';
import { createOfficeAICapabilityPack } from '../../packages/plugin-editor-office/src/ai-capabilities';

it('publishes the PPT Master workflow as a skill backed by the GenOffice MCP', () => {
  const skillFilePath = resolve(
    'packages/plugin-editor-office/skills/office_ppt_master/SKILL.md',
  );
  const pack = createOfficeAICapabilityPack({
    focusedPath: () => undefined,
    skillFilePath,
    executor: {
      execute: async () => {
        throw new Error('not used by the capability metadata test');
      },
    },
  });

  expect(pack.skills).toEqual([
    expect.objectContaining({
      id: 'office-ppt-master',
      name: 'office_ppt_master',
      filePath: skillFilePath,
      userInvocable: true,
      source: 'plugin:office',
      description: expect.stringContaining('PPT Master 6.10.1'),
    }),
  ]);
  const skill = pack.skills?.[0];
  expect(skill?.instructions).toBeUndefined();
  expect(pack.prompts?.[0]?.content).toContain('加载 office_ppt_master 技能');
  expect(pack.prompts?.[0]?.content).toContain('当前 PPT 已有母版和版式时，它们是默认设计源');
  expect(pack.prompts?.[0]?.content).toContain('deck.layouts()');

  expect(pack.mcpServers?.[0]).toMatchObject({
    id: 'editor-office-mcp',
    name: 'todo-live-office',
  });
});

it('keeps an inline fallback when the installed skill resource is unavailable', () => {
  const pack = createOfficeAICapabilityPack({
    focusedPath: () => undefined,
    executor: {
      execute: async () => {
        throw new Error('not used by the capability metadata test');
      },
    },
  });

  expect(pack.skills?.[0]).toMatchObject({
    name: 'office_ppt_master',
    source: 'plugin:office',
    instructions: expect.stringContaining('PPT Master 6.10.1'),
  });
  expect(pack.skills?.[0]?.instructions).toContain('当前 PPT 已有母版时');
  expect(pack.skills?.[0]?.filePath).toBeUndefined();
});
