// 任务数据自动提交。
//
// 有些用户会把数据目录里的 todos/ 当成一个 Git 仓库（任务数据、进展文档、
// 绘图都在里面）。应用每写一次，仓库就变脏 —— 迁移改写 todo.json、新建任务、
// 改状态、写进展，都会留下未提交的改动。
//
// 这个模块让那个仓库始终处于「已提交」状态，两个触发口：
//
//   1. 写入触发：递归监听 todos/，任何文件变动后防抖一小段时间再提交；
//   2. 定时兜底：每 intervalMs 检查一次，把监听漏掉的改动（以及应用没开着
//      期间发生的改动）补上。
//
// 只有当 todos/ 本身是一个 Git 仓库时才启用 —— 「目录里有 .git」本身就是
// 用户的显式选择，不需要再加开关。提交永远在后台跑，不阻塞应用写文件；
// 失败只记日志，不影响应用。

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { logger } from '../logger';

export interface TaskAutoCommitOptions {
  /** 写入后防抖多久再提交（毫秒）。 */
  debounceMs?: number;
  /** 定时提交间隔（毫秒）；传 0 关闭定时器。 */
  intervalMs?: number;
  /** 提交信息。 */
  message?: string;
}

const DEFAULT_DEBOUNCE_MS = 1_500;
const DEFAULT_INTERVAL_MS = 5 * 60_000;

function runGit(cwd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise(resolve => {
    const child = spawn('git', ['-C', cwd, ...args], { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += String(chunk); });
    child.stderr.on('data', chunk => { stderr += String(chunk); });
    child.on('error', error => resolve({ code: 1, stdout, stderr: String(error) }));
    child.on('close', code => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

export class TaskAutoCommit {
  private readonly repoRoot: string;
  private readonly debounceMs: number;
  private readonly intervalMs: number;
  private readonly message: string;
  private watcher: FSWatcher | null = null;
  private interval: NodeJS.Timeout | null = null;
  private debounce: NodeJS.Timeout | null = null;
  private committing = false;
  private disabled = false;
  private warned = false;

  constructor(repoRoot: string, options: TaskAutoCommitOptions = {}) {
    this.repoRoot = repoRoot;
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.message = options.message ?? 'auto: 同步任务数据';
  }

  /** 只有目录本身是 Git 仓库时才启用。 */
  get enabled(): boolean {
    return !this.disabled && existsSync(path.join(this.repoRoot, '.git'));
  }

  start(): void {
    if (!this.enabled) return;
    this.startWatcher();
    this.startTimer();
    logger.info(`task-auto-commit: enabled for ${this.repoRoot}`);
  }

  stop(): void {
    this.watcher?.close();
    this.watcher = null;
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = null;
  }

  /** 退出前立刻提交一次（同步，等它跑完再退出）。 */
  flush(): void {
    if (!this.enabled) return;
    if (this.debounce) {
      clearTimeout(this.debounce);
      this.debounce = null;
    }
    const status = spawnSync('git', ['-C', this.repoRoot, 'status', '--porcelain'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (status.status !== 0 || !status.stdout.trim()) return;
    spawnSync('git', ['-C', this.repoRoot, 'add', '-A'], { windowsHide: true });
    const commit = spawnSync('git', ['-C', this.repoRoot, 'commit', '-m', this.message], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (commit.status === 0) {
      logger.info(`task-auto-commit: flushed on exit (${commit.stdout.split('\n')[0] ?? ''})`);
    } else {
      logger.warn(`task-auto-commit: exit flush failed: ${commit.stderr.trim()}`);
    }
  }

  /**
   * 报告一次失败。git 不可用（比如机器上没装）时直接停用，避免每轮定时器
   * 都刷一条警告；其它失败只记一次日志。
   */
  private reportFailure(stage: string, detail: string): void {
    const text = detail.trim();
    if (/ENOENT|not recognized|不是内部或外部命令/i.test(text)) {
      if (!this.disabled) {
        this.disabled = true;
        logger.warn(`task-auto-commit: git unavailable, auto-commit disabled (${text})`);
      }
      return;
    }
    if (!this.warned) {
      this.warned = true;
      logger.warn(`task-auto-commit: ${stage} failed: ${text}`);
    }
  }

  private startWatcher(): void {
    try {
      this.watcher = watch(this.repoRoot, { recursive: true }, (_event, filename) => {
        // .git 里的变动是我们自己提交产生的，别再触发一轮。
        const name = typeof filename === 'string' ? filename : '';
        if (!name || name.split(/[\\/]/).includes('.git')) return;
        this.schedule();
      });
    } catch (error) {
      // 监听失败不影响应用 —— 定时器还会兜底。
      logger.warn(`task-auto-commit: watcher unavailable: ${(error as Error).message}`);
    }
  }

  private startTimer(): void {
    if (this.intervalMs <= 0) return;
    this.interval = setInterval(() => {
      void this.commit();
    }, this.intervalMs);
    // 别让定时器吊住进程。
    this.interval.unref?.();
  }

  /** 防抖：连续写入只提交一次。 */
  private schedule(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      void this.commit();
    }, this.debounceMs);
    this.debounce.unref?.();
  }

  /** 有改动就提交。没有改动就什么都不做。 */
  async commit(): Promise<boolean> {
    if (!this.enabled || this.committing) return false;
    this.committing = true;
    try {
      const status = await runGit(this.repoRoot, ['status', '--porcelain']);
      if (status.code !== 0) {
        this.reportFailure('git status', status.stderr);
        return false;
      }
      if (!status.stdout.trim()) return false;
      const changed = status.stdout.split('\n').filter(Boolean).length;
      const add = await runGit(this.repoRoot, ['add', '-A']);
      if (add.code !== 0) {
        this.reportFailure('git add', add.stderr);
        return false;
      }
      const commit = await runGit(this.repoRoot, ['commit', '-m', this.message]);
      if (commit.code !== 0) {
        this.reportFailure('git commit', commit.stderr || commit.stdout);
        return false;
      }
      logger.info(`task-auto-commit: committed ${changed} change(s)`);
      return true;
    } finally {
      this.committing = false;
    }
  }
}
