import { expect, it } from 'vitest';
import { loadSkillsFromDir } from '@earendil-works/pi-coding-agent';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

it('discovers the shipped drawing skill through the same Pi loader used by the application', () => {
  const result = loadSkillsFromDir({
    dir: resolve('packages/plugin-editor-drawing/resources/skills'),
    source: 'editor-drawing',
  });
  expect(result.diagnostics).toEqual([]);
  const skill = result.skills.find(skill => skill.name === 'drawing-mcp');
  expect(skill).toBeDefined();
  const instructions = readFileSync(skill!.filePath, 'utf8');
  expect(instructions).toContain('baseRevision');
  expect(instructions).toContain('mcp__drawing__activate');
  expect(instructions).toContain('Ctrl+Z');
  expect(instructions).toContain('分支、汇聚');
  expect(instructions).toContain('成功回执后必须核验实际效果');
  expect(instructions).toContain('审批拒绝、取消、超时或 unavailable');
  expect(instructions).toContain('不能把 26 个操作改成 22、2、1 个继续试探');
  expect(instructions).toContain('历史消息中的失败、权限状态和未完成计划不能当作当前状态');
  expect(instructions).toContain('references/operations.md');
  expect(instructions).toContain('references/operations.schema.json');
  expect(() => execFileSync(process.execPath, ['scripts/generate-drawing-operation-reference.mjs', '--check'], { encoding: 'utf8', stdio: 'pipe' })).not.toThrow();
});
