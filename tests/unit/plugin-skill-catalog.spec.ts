import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  buildSkillItems,
  contributedFileSkills,
  filterContributedSkills,
  loadSkillFilesFromRoots,
} from '../../packages/desktop/app/main/ai/skill-catalog';

function writeSkill(root: string, name: string, description: string): void {
  const directory = join(root, name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n${description}\n`,
  );
}

it('loads plugin skill packages with source labels and deterministic precedence', () => {
  const root = mkdtempSync(join(tmpdir(), 'plugin-skills-'));
  try {
    const builtin = join(root, 'builtin');
    const plugin = join(root, 'plugin');
    writeSkill(builtin, 'shared-skill', 'Built-in version');
    writeSkill(plugin, 'shared-skill', 'Plugin version');
    writeSkill(plugin, 'drawing-mcp', 'Drawing workflow');

    const fileSkills = loadSkillFilesFromRoots([
      { dir: builtin, source: 'application' },
      { dir: plugin, source: 'plugin:drawing' },
    ]);
    expect(fileSkills.map((skill) => skill.name)).toEqual(['shared-skill', 'drawing-mcp']);
    expect(fileSkills[0]?.description).toBe('Built-in version');

    const contributed = filterContributedSkills(fileSkills, [
      {
        id: 'drawing-live',
        name: 'drawing-mcp',
        description: 'Programmatic fallback',
        instructions: 'fallback',
      },
      {
        id: 'office-ppt',
        name: 'office_ppt_master',
        description: 'Presentation workflow',
        filePath: '/plugins/office/skills/office_ppt_master/SKILL.md',
        source: 'plugin:office',
      },
    ]);
    expect(contributed.map((skill) => skill.name)).toEqual(['office_ppt_master']);

    expect(contributedFileSkills([
      {
        id: 'office-ppt',
        name: 'office_ppt_master',
        description: 'Presentation workflow',
        filePath: '/plugins/office/skills/office_ppt_master/SKILL.md',
        source: 'plugin:office',
      },
    ])).toEqual([
      expect.objectContaining({
        name: 'office_ppt_master',
        filePath: '/plugins/office/skills/office_ppt_master/SKILL.md',
        baseDir: '/plugins/office/skills/office_ppt_master',
        sourceInfo: expect.objectContaining({ source: 'plugin:office' }),
      }),
    ]);

    expect(buildSkillItems(fileSkills, contributed)).toEqual([
      expect.objectContaining({
        name: 'shared-skill',
        source: 'application',
        userInvocable: true,
      }),
      expect.objectContaining({
        name: 'drawing-mcp',
        source: 'plugin:drawing',
        userInvocable: true,
      }),
      expect.objectContaining({
        name: 'office_ppt_master',
        path: '/plugins/office/skills/office_ppt_master/SKILL.md',
        source: 'plugin:office',
        userInvocable: true,
      }),
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
