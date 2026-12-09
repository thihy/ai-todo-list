import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AI_WORKSPACE_SUBDIR, TODOS_SUBDIR } from '../../packages/desktop/app/shared/constants';

/**
 * 数据目录只允许住三类东西：
 *   - todos/        任务数据（任务目录 + 文档 + 附件）
 *   - ai-workspace/ AI 工作区（对话 + 图片 + 输入框附件 + agent 内部状态）
 *   - 少量状态文件  （pet-agent/、ai-automations.json）
 *
 * 任何根级目录 —— 旧版的 drawings/、inbox-attachments/、dsh_* 之类 ——
 * 都不该再出现。这条不变量破掉，备份与恢复的边界就跟着模糊。
 */

/** 数据目录根下允许存在的名字。 */
const ALLOWED_ROOT_ENTRIES = new Set([
  TODOS_SUBDIR,
  AI_WORKSPACE_SUBDIR,
  'pet-agent',      // 桌宠状态（host.json / state.json）
  'ai-automations.json',
]);

/**
 * 2.0 里已经退休的根级目录 / 文件名。只查「拼在数据根上」的那一层 ——
 * 任务目录内的 attachments/ 与 IPC 广播 scope 的 drawings 仍是合法用法。
 */
const RETIRED_ROOT_NAMES = [
  'dsh_workspace',
  'dsh_sessions',
  'dsh_attachments',
  'inbox-attachments',
  'pi-sessions',
  'pi-sdk',
  // 'db.sqlite' 不在此列：index.ts 会只读检测它并给出 1.x 升级提示（只 warn，不读不删）。
];

describe('data directory layout', () => {
  it('accepts only the three data kinds at the root', () => {
    const root = mkdtempSync(join(tmpdir(), 'todo-layout-'));
    try {
      mkdirSync(join(root, TODOS_SUBDIR));
      mkdirSync(join(root, AI_WORKSPACE_SUBDIR));
      writeFileSync(join(root, 'ai-automations.json'), '{"automations":[]}');

      for (const entry of readdirSync(root)) {
        expect(ALLOWED_ROOT_ENTRIES.has(entry), `unexpected data-directory entry: ${entry}`).toBe(true);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects every retired root-level name', () => {
    for (const name of RETIRED_ROOT_NAMES) {
      expect(ALLOWED_ROOT_ENTRIES.has(name), `${name} must not live at the data root`).toBe(false);
    }
  });

  it('never joins a retired name onto a data-root path', () => {
    const srcRoot = join(process.cwd(), 'packages', 'desktop', 'app', 'main');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) { walk(full); continue; }
        if (!/\.(ts|tsx)$/.test(entry.name)) continue;
        const source = readFileSync(full, 'utf8');
        for (const name of RETIRED_ROOT_NAMES) {
          // 只认「join(<数据根变量>, '<名字>')」这种形状 —— 也就是真的往
          // 数据根上挂东西。注释与 1.x 检测提示不算。
          const pattern = new RegExp('join\\([^,]*,\\s*\'' + name + '\'\\)');
          if (pattern.test(source)) hits.push(full + ': ' + name);
        }
      }
    };
    walk(srcRoot);
    expect(hits).toEqual([]);
  });
});
