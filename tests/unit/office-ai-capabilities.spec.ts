import { expect, it } from 'vitest';
import { createOfficeAICapabilityPack } from '../../packages/plugin-editor-office/src/ai-capabilities';

it('publishes the PPT Master workflow as a skill backed by the GenOffice MCP', () => {
  const pack = createOfficeAICapabilityPack({
    focusedPath: () => undefined,
    executor: {
      execute: async () => {
        throw new Error('not used by the capability metadata test');
      },
    },
  });

  expect(pack.skills).toEqual([
    expect.objectContaining({
      name: 'ppt-master-genoffice',
      userInvocable: true,
      description: expect.stringContaining('PPT Master Skill'),
    }),
  ]);
  const skill = pack.skills?.[0];
  expect(skill?.instructions).toContain('PPT Master 的工作方法');
  expect(skill?.instructions).toContain('slides_compose_presentation');
  expect(skill?.instructions).toContain('不生成 Python、SVG、PPTX 打包脚本');
  expect(skill?.instructions).not.toContain('svg_to_pptx.py');

  expect(pack.mcpServers?.[0]).toMatchObject({
    id: 'editor-office-mcp',
    name: 'todo-live-office',
  });
});
