// 任务数据自动提交：文本高频、Office 二进制低频。
//
// 契约：
//   - 目录里没有 .git 时完全不启用（不监听、不提交）
//   - 文本/JSON 写入后防抖提交；没有改动时不产生空提交
//   - Office 二进制不会被文本提交顺带带走，只在到达间隔后提交
//   - 定时器能补上监听漏掉的改动
//   - 提交失败只影响自己，不抛给调用方

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  startTaskAutoCommit,
  TaskAutoCommit,
} from '../../packages/desktop/app/main/files/task-auto-commit';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const waitFor = async (predicate: () => boolean, timeoutMs = 5_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('timed out waiting for condition');
    await sleep(50);
  }
};

describe('任务数据自动提交', () => {
  let dir: string;
  let repo: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-autocommit-'));
    repo = join(dir, 'todos');
  });

  afterEach(async () => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        rmSync(dir, { recursive: true, force: true });
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EBUSY' || attempt >= 9) throw error;
        await sleep(50);
      }
    }
  });

  const makeRepo = () => {
    execFileSync('git', ['init', '-q', repo]);
    git(repo, 'config', 'user.name', 'tester');
    git(repo, 'config', 'user.email', 'tester@local');
    writeFileSync(join(repo, 'todo.json'), '{"id":"x"}', 'utf8');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'init');
  };

  const commitCount = () => Number(git(repo, 'rev-list', '--count', 'HEAD').trim());
  const commitCountIfAny = () => {
    try {
      return Number(execFileSync(
        'git',
        ['-C', repo, 'rev-list', '--count', 'HEAD'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      ).trim());
    } catch {
      return 0;
    }
  };

  it('目录不是 Git 仓库时不启用', () => {
    const auto = new TaskAutoCommit(repo);
    expect(auto.enabled).toBe(false);
    auto.start();
    auto.flush();
  });

  it('写入后自动提交', async () => {
    makeRepo();
    const auto = new TaskAutoCommit(repo, { debounceMs: 60, intervalMs: 0 });
    expect(auto.enabled).toBe(true);
    auto.start();
    try {
      const before = commitCount();
      writeFileSync(join(repo, 'todo.json'), '{"id":"y"}', 'utf8');
      await waitFor(() => commitCount() === before + 1);

      expect(git(repo, 'status', '--porcelain').trim()).toBe('');
    } finally {
      auto.stop();
    }
  });

  it('启动助手会先初始化仓库并补交已有任务', async () => {
    mkdirSync(join(repo, '01TASK-existing'), { recursive: true });
    writeFileSync(
      join(repo, '01TASK-existing', 'todo.json'),
      '{"id":"01TASK","title":"已有任务"}',
      'utf8',
    );

    const auto = await startTaskAutoCommit(repo, {
      debounceMs: 60_000,
      intervalMs: 0,
      binaryIntervalMs: 0,
    });
    try {
      await waitFor(() => commitCountIfAny() === 1);
      expect(git(repo, 'status', '--porcelain').trim()).toBe('');
      expect(git(repo, 'log', '-1', '--format=%s')).toContain('自动提交任务数据');
    } finally {
      auto.stop();
    }
  });

  it('文本提交不会顺带提交 Office 二进制文件', async () => {
    makeRepo();
    const auto = new TaskAutoCommit(repo, {
      debounceMs: 60_000,
      intervalMs: 0,
      binaryIntervalMs: 60_000,
    });
    const before = commitCount();
    mkdirSync(join(repo, 'docs'));

    writeFileSync(join(repo, 'docs', 'plan.docx'), Buffer.from([1, 2, 3]));
    writeFileSync(join(repo, 'todo.json'), '{"id":"text"}', 'utf8');
    expect(await auto.commit()).toBe(true);

    expect(commitCount()).toBe(before + 1);
    expect(git(repo, 'status', '--porcelain', '--untracked-files=all')).toContain('docs/plan.docx');
    expect(git(repo, 'show', '--name-only', '--pretty=format:', 'HEAD')).not.toContain(
      'docs/plan.docx',
    );
    auto.stop();
  });

  it('Office 二进制按独立间隔提交', async () => {
    makeRepo();
    const auto = new TaskAutoCommit(repo, {
      debounceMs: 60_000,
      intervalMs: 0,
      binaryIntervalMs: 120,
    });
    auto.start();
    try {
      const before = commitCount();
      writeFileSync(join(repo, 'deck.pptx'), Buffer.from([4, 5, 6]));
      await waitFor(() => commitCount() === before + 1);

      expect(git(repo, 'status', '--porcelain').trim()).toBe('');
    } finally {
      auto.stop();
    }
  });

  it('没有改动时不产生空提交', async () => {
    makeRepo();
    const auto = new TaskAutoCommit(repo, { debounceMs: 60, intervalMs: 0 });
    auto.start();
    const before = commitCount();

    await sleep(400);

    expect(commitCount()).toBe(before);
    auto.stop();
  });

  it('定时器能补上监听漏掉的改动', async () => {
    makeRepo();
    // debounce 设得很大，只靠定时器提交。
    const auto = new TaskAutoCommit(repo, { debounceMs: 60_000, intervalMs: 120 });
    auto.start();
    try {
      const before = commitCount();
      writeFileSync(join(repo, 'todo.json'), '{"id":"z"}', 'utf8');
      await waitFor(() => commitCount() === before + 1);
    } finally {
      auto.stop();
    }
  });

  it('flush 在退出前提交未落盘的改动', async () => {
    makeRepo();
    const auto = new TaskAutoCommit(repo, { debounceMs: 60_000, intervalMs: 0 });
    const before = commitCount();

    writeFileSync(join(repo, 'todo.json'), '{"id":"w"}', 'utf8');
    await auto.flush();

    expect(commitCount()).toBe(before + 1);
    expect(git(repo, 'status', '--porcelain').trim()).toBe('');
  });
});
