// 任务数据自动提交：写入触发 + 定时兜底。
//
// 契约：
//   - 目录里没有 .git 时完全不启用（不监听、不提交）
//   - 写入后防抖提交；没有改动时不产生空提交
//   - 定时器能补上监听漏掉的改动
//   - 提交失败只影响自己，不抛给调用方

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TaskAutoCommit } from '../../packages/desktop/app/main/files/task-auto-commit';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('任务数据自动提交', () => {
  let dir: string;
  let repo: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-autocommit-'));
    repo = join(dir, 'todos');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const makeRepo = () => {
    execFileSync('git', ['init', '-q', repo]);
    git(repo, 'config', 'user.name', 'tester');
    git(repo, 'config', 'user.email', 'tester@local');
    writeFileSync(join(repo, 'todo.json'), '{"id":"x"}', 'utf8');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'init');
  };

  const commitCount = () =>
    Number(git(repo, 'rev-list', '--count', 'HEAD').trim());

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
    const before = commitCount();

    writeFileSync(join(repo, 'todo.json'), '{"id":"y"}', 'utf8');
    await sleep(600);

    expect(commitCount()).toBe(before + 1);
    expect(git(repo, 'status', '--porcelain').trim()).toBe('');
    auto.stop();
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
    const before = commitCount();

    writeFileSync(join(repo, 'todo.json'), '{"id":"z"}', 'utf8');
    await sleep(900);

    expect(commitCount()).toBe(before + 1);
    auto.stop();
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
