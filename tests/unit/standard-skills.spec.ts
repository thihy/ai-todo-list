import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSkillsFromDir } from '@earendil-works/pi-coding-agent';

describe('standard Agent Skills directories', () => {
  it('discovers and reads user, project and custom skill bundles through Pi SDK', () => {
    const root = mkdtempSync(join(tmpdir(), 'standard-skills-'));
    const roots = [join(root, 'home', '.agents', 'skills'), join(root, 'project', '.agents', 'skills'), join(root, 'extra')];
    const names = ['user-example', 'project-example', 'extra-example'];
    try {
      roots.forEach((base, index) => {
        const dir = join(base, names[index]);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${names[index]}\ndescription: Example skill\n---\nLoaded ${names[index]}`);
      });
      const skills = roots.flatMap(dir => loadSkillsFromDir({ dir, source: 'application' }).skills);
      expect(skills.map(skill => skill.name).sort()).toEqual([...names].sort());
      for (const skill of skills) expect(readFileSync(skill.filePath, 'utf8')).toContain(`Loaded ${skill.name}`);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
