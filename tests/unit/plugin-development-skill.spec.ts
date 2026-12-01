import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadSkillsFromDir } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';

const packageRoot = resolve('resources/ai/skill-packages');
const skillRoot = resolve(packageRoot, 'plugin-development');

describe('随应用分发的插件开发技能', () => {
  it('提供中文正文、Git worktree 指引和渐进式调试参考', () => {
    const catalog = loadSkillsFromDir({
      dir: packageRoot,
      source: 'installation',
    });
    const skill = catalog.skills.find(item => item.name === 'plugin-development');
    expect(catalog.diagnostics.filter(item => item.type === 'error')).toEqual([]);
    expect(skill?.description).toContain('文档编辑器');
    const skillBody = readFileSync(resolve(skillRoot, 'SKILL.md'), 'utf8');
    expect(skillBody).toContain('references/debugging.md');
    expect(skillBody).toContain('Git worktree');
    expect(skillBody).not.toContain('# WorkTree Plugin Development');
    expect(existsSync(resolve(skillRoot, 'references/plugin-surfaces.md'))).toBe(true);
    expect(existsSync(resolve(skillRoot, 'scripts/start-isolated.mjs'))).toBe(true);
  });

  it('记录基于构建产物的可执行启动契约', () => {
    const result = spawnSync(
      process.execPath,
      [resolve(skillRoot, 'scripts/start-isolated.mjs'), '--help'],
      { encoding: 'utf8' },
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('--repo <repository>');
    expect(result.stdout).toContain('--app <packaged-executable>');
    expect(result.stdout).toContain('隔离用户目录');
  });
});
