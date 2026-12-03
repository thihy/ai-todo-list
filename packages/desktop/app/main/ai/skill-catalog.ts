import type { AISkillContribution, SkillItem } from '@ai-todo/contracts';
import {
  createSyntheticSourceInfo,
  loadSkillsFromDir,
  type Skill,
} from '@earendil-works/pi-coding-agent';
import { dirname } from 'node:path';

export interface SkillRoot {
  readonly dir: string;
  readonly source: string;
}

/**
 * Load file-backed skills in precedence order. The first root that provides a
 * skill name wins, matching the previous built-in/global/workspace behavior.
 */
export function loadSkillFilesFromRoots(roots: readonly SkillRoot[]): Skill[] {
  const result = new Map<string, Skill>();
  for (const root of roots) {
    for (const skill of loadSkillsFromDir(root).skills) {
      if (!result.has(skill.name)) result.set(skill.name, skill);
    }
  }
  return [...result.values()];
}

/**
 * Project plugin-owned skill documents into Pi skills. The contribution
 * remains owned by the active Cordis plugin; only its declared file path is
 * adapted to the SDK's resource shape here.
 */
export function contributedFileSkills(
  contributed: readonly AISkillContribution[],
): Skill[] {
  const result = new Map<string, Skill>();
  for (const skill of contributed) {
    if (!skill.filePath || result.has(skill.name)) continue;
    const source = skill.source?.trim() || 'plugin';
    result.set(skill.name, {
      name: skill.name,
      description: skill.description,
      filePath: skill.filePath,
      baseDir: dirname(skill.filePath),
      sourceInfo: createSyntheticSourceInfo(skill.filePath, {
        source,
        baseDir: dirname(skill.filePath),
      }),
      disableModelInvocation: false,
    });
  }
  return [...result.values()];
}

/** Merge skill sources with application-provided roots taking precedence. */
export function mergeSkillCatalog(
  ...groups: ReadonlyArray<readonly Skill[]>
): Skill[] {
  const result = new Map<string, Skill>();
  for (const group of groups) {
    for (const skill of group) {
      if (!result.has(skill.name)) result.set(skill.name, skill);
    }
  }
  return [...result.values()];
}

/**
 * Application-provided skill directories have precedence over contributed
 * skills. Contributions are otherwise deduplicated deterministically by name.
 */
export function filterContributedSkills(
  fileSkills: readonly Skill[],
  contributed: readonly AISkillContribution[],
): AISkillContribution[] {
  const fileNames = new Set(fileSkills.map((skill) => skill.name));
  const result = new Map<string, AISkillContribution>();
  for (const skill of contributed) {
    if (!fileNames.has(skill.name) && !result.has(skill.name)) {
      result.set(skill.name, skill);
    }
  }
  return [...result.values()];
}

export function buildSkillItems(
  fileSkills: readonly Skill[],
  contributed: readonly AISkillContribution[],
): SkillItem[] {
  return [
    ...fileSkills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      path: skill.filePath,
      source: skill.sourceInfo.source || 'application',
      userInvocable: true,
    })),
    ...contributed.map((skill) => ({
      name: skill.name,
      description: skill.description,
      ...(skill.filePath ? { path: skill.filePath } : {}),
      source: skill.source?.trim() || 'plugin',
      userInvocable: skill.userInvocable ?? true,
    })),
  ];
}
