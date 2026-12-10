// 任务数据自动提交。
//
// 背景：应用的数据目录里的 todos/ 自带一个 Git 仓库（文档版本历史就住在那里，
// 见 packages/desktop/app/main/git-history.ts）。新建任务、改状态、写进展文档、迁移改写
// todo.json —— 这些写入只有一部分会触发提交，任务元数据那一半不会，仓库
// 于是长期停在「有未提交改动」的状态。
//
// 这个模块把剩下的缺口补上，两个触发口：
//
//   1. 写入触发：递归监听 todos/，任何文件变动后防抖一小段时间再提交；
//   2. 定时兜底：每 intervalMs 检查一次，把监听漏掉的改动（以及应用没开着
//      期间发生的改动）补上。
//
// Office 二进制容器（doc/docx/xls/xlsx/ppt/pptx）不参与高频提交。文本与
// JSON 仍走写入防抖；二进制由独立的 binaryIntervalMs 检查器按上次提交时间
// 决定是否到期，默认每小时最多提交一次。
//
// 提交本身复用 git-history 的 `commitAll` —— 它跑在**同一条串行队列**上，
// 所以不会跟文档版本提交抢 git 的 index.lock；顺带也把版本锚点的时序保住
// （版本记录写进文件 → 锚点提交 → 扫尾提交，三步的顺序由队列保证）。
//
// 只有当 todos/ 本身是一个 Git 仓库时才启用；不是仓库就安静退出。

import { existsSync, watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { logger } from '../logger';
import {
  commitAll,
  commitBinaryDocuments,
  ensureGitRepo,
  hasPendingBinaryDocuments,
  isBinaryDocumentPath,
  lastBinaryDocumentCommitAt,
} from '../git-history';

export interface TaskAutoCommitOptions {
  /** 写入后防抖多久再提交（毫秒）。 */
  debounceMs?: number;
  /** 定时提交间隔（毫秒）；传 0 关闭定时器。 */
  intervalMs?: number;
  /** Office 二进制文档最短提交间隔（毫秒）；传 0 关闭。 */
  binaryIntervalMs?: number;
  /** 提交信息。 */
  message?: string;
}

const DEFAULT_DEBOUNCE_MS = 1_500;
const DEFAULT_INTERVAL_MS = 5 * 60_000;
const DEFAULT_BINARY_INTERVAL_MS = 60 * 60_000;
const MAX_BINARY_CHECK_INTERVAL_MS = 60_000;

export class TaskAutoCommit {
  private readonly todosDir: string;
  private readonly debounceMs: number;
  private readonly intervalMs: number;
  private readonly binaryIntervalMs: number;
  private readonly message: string;
  private watcher: FSWatcher | null = null;
  private interval: NodeJS.Timeout | null = null;
  private binaryInterval: NodeJS.Timeout | null = null;
  private debounce: NodeJS.Timeout | null = null;
  private binaryCommitCheck: Promise<boolean> | null = null;
  constructor(todosDir: string, options: TaskAutoCommitOptions = {}) {
    this.todosDir = todosDir;
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.binaryIntervalMs = options.binaryIntervalMs ?? DEFAULT_BINARY_INTERVAL_MS;
    this.message = options.message ?? '自动提交任务数据';
  }

  /** 只有目录本身是 Git 仓库时才启用。 */
  get enabled(): boolean {
    return existsSync(path.join(this.todosDir, '.git'));
  }

  start(): void {
    if (!this.enabled) return;
    this.startWatcher();
    this.startTimer();
    this.startBinaryTimer();
    logger.info(`task-auto-commit: enabled for ${this.todosDir}`);
  }

  stop(): void {
    this.watcher?.close();
    this.watcher = null;
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
    if (this.binaryInterval) clearInterval(this.binaryInterval);
    this.binaryInterval = null;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = null;
  }

  /** 提交一次并等它落地（退出前用）。 */
  async flush(): Promise<void> {
    if (!this.enabled) return;
    if (this.debounce) {
      clearTimeout(this.debounce);
      this.debounce = null;
    }
    await this.commit();
    await this.commitBinaryIfDue();
  }

  private startWatcher(): void {
    try {
      this.watcher = watch(this.todosDir, { recursive: true }, (_event, filename) => {
        // .git 里的变动是我们自己提交产生的，别再触发一轮。
        const name = typeof filename === 'string' ? filename : '';
        if (!name || name.split(/[\\/]/).includes('.git')) return;
        if (isBinaryDocumentPath(name)) return;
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

  private startBinaryTimer(): void {
    if (this.binaryIntervalMs <= 0) return;
    this.binaryInterval = setInterval(
      () => {
        void this.commitBinaryIfDue();
      },
      Math.min(this.binaryIntervalMs, MAX_BINARY_CHECK_INTERVAL_MS),
    );
    this.binaryInterval.unref?.();
    void this.commitBinaryIfDue();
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

  /** 有改动就提交。没有改动 commitAll 什么都不做。 */
  async commit(): Promise<boolean> {
    if (!this.enabled) return false;
    try {
      const sha = await commitAll(this.todosDir, this.message);
      if (sha) logger.info(`task-auto-commit: committed text data (${sha.slice(0, 7)})`);
      return sha !== null;
    } catch (error) {
      logger.warn(`task-auto-commit: commit failed: ${(error as Error).message}`);
      return false;
    }
  }

  private commitBinaryIfDue(): Promise<boolean> {
    if (this.binaryCommitCheck) return this.binaryCommitCheck;
    this.binaryCommitCheck = this.runBinaryCommitCheck().finally(() => {
      this.binaryCommitCheck = null;
    });
    return this.binaryCommitCheck;
  }

  private async runBinaryCommitCheck(): Promise<boolean> {
    if (!this.enabled || this.binaryIntervalMs <= 0) return false;
    try {
      const pending = await hasPendingBinaryDocuments(this.todosDir);
      const lastCommitAt = await lastBinaryDocumentCommitAt(this.todosDir);
      if (!pending) return false;
      if (lastCommitAt !== null && Date.now() - lastCommitAt < this.binaryIntervalMs) {
        return false;
      }
      const sha = await commitBinaryDocuments(this.todosDir, `${this.message}（Office 文档）`);
      if (sha) {
        logger.info(`task-auto-commit: committed Office documents (${sha.slice(0, 7)})`);
      }
      return sha !== null;
    } catch (error) {
      logger.warn(`task-auto-commit: Office document commit failed: ${(error as Error).message}`);
      return false;
    }
  }
}

/**
 * Boot-time entry point. The repository must exist before TaskAutoCommit
 * starts because `enabled` is a one-shot check. Previously the document
 * handlers created `.git` later in startup, leaving the watcher disabled
 * until the next application launch.
 */
export async function startTaskAutoCommit(
  todosDir: string,
  options: TaskAutoCommitOptions = {},
): Promise<TaskAutoCommit> {
  await ensureGitRepo(todosDir);
  const autoCommit = new TaskAutoCommit(todosDir, options);
  autoCommit.start();
  // Catch files that existed before this launch (including a brand-new data
  // directory whose repository was just initialized).
  void autoCommit.flush();
  return autoCommit;
}
