import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadSkillsFromDir } from '@earendil-works/pi-coding-agent';
import { expect, it } from 'vitest';

const skillRoot = resolve('packages/plugin-editor-office/skills');
const skillDirectory = join(skillRoot, 'office_ppt_master');
const skillFile = join(skillDirectory, 'SKILL.md');

it('loads the file-backed office_ppt_master skill and its references', () => {
  const loaded = loadSkillsFromDir({
    dir: skillRoot,
    source: 'plugin:office',
  });
  // The requested public skill name uses an underscore; Pi accepts it with a naming warning.
  expect(loaded.diagnostics).toEqual([
    expect.objectContaining({
      type: 'warning',
      message: expect.stringContaining('name contains invalid characters'),
    }),
  ]);
  expect(loaded.skills).toEqual([
    expect.objectContaining({
      name: 'office_ppt_master',
      filePath: expect.stringMatching(/skills[\\/]office_ppt_master[\\/]SKILL\.md$/),
      description: expect.stringContaining('PPT Master 6.10.1'),
    }),
  ]);

  const source = readFileSync(skillFile, 'utf8');
  expect(source).toContain('version: "6.10.1+genoffice.3"');
  expect(source).toContain('upstream_version: "6.10.1"');
  expect(source).toContain('upstream_release: "v6.10.1"');
  expect(source).toContain(
    'upstream_commit: "5860bbe22076339160a73f200a0ea02b382fe6ef"',
  );
  expect(source).toContain('slides_compose_presentation');
  expect(source).toContain('slides_edit_presentation');
  expect(source).toContain('## 母版优先');
  expect(source).toContain('deck.layouts()');
  expect(source).toContain('不要为了使用');
  expect(source).toContain('不要生成或执行 Python、SVG、PPTX 导出脚本');

  for (const reference of [
    'story-planning.md',
    'visual-system.md',
    'genoffice-operations.md',
    'quality-review.md',
  ]) {
    expect(existsSync(join(skillDirectory, 'references', reference))).toBe(true);
  }

  const referenceExpectations = {
    'story-planning.md': [
      'communication_intent',
      'artifact_afterlife',
      '`anchor`',
      '`dense`',
      '`breathing`',
    ],
    'visual-system.md': [
      '60-30-10',
      'Display',
      '边界强度',
      '不等分区域',
      '母版优先',
    ],
    'genoffice-operations.md': [
      '1-40 页',
      'notes',
      '#RRGGBB',
      '每个 series 提供 2-8 个有限数值',
      '母版和版式优先',
      'deck.addSlide({ layout })',
    ],
    'quality-review.md': [
      '真实数据',
      'validation.summary.qualityPassed',
      '六段沟通契约',
      '是否优先复用了现有母版和版式',
    ],
  } as const;
  for (const [reference, topics] of Object.entries(referenceExpectations)) {
    const content = readFileSync(
      join(skillDirectory, 'references', reference),
      'utf8',
    );
    for (const topic of topics) {
      expect(content).toContain(topic);
    }
  }

  expect(existsSync(join(skillDirectory, 'ATTRIBUTION.md'))).toBe(true);
  expect(existsSync(join(skillDirectory, 'LICENSE'))).toBe(true);
});

