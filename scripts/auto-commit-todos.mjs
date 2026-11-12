// 自动提交任务数据仓库。
//
// 背景：应用的数据目录里的 todos/ 自带一个 Git 仓库时，任何写入 ——
// 新建任务、改状态、写进展文档、迁移改写 todo.json —— 都会让这个仓库
// 变脏。本脚本把改动提交掉，让它始终处于「已提交」状态。
//
// 用法：
//   node scripts/auto-commit-todos.mjs                     # 自动提交（有改动才提交）
//   node scripts/auto-commit-todos.mjs --check             # 只检查，不提交
//   node scripts/auto-commit-todos.mjs --data-dir <路径>   # 指定数据目录
//   node scripts/auto-commit-todos.mjs --message <提交信息> # 自定义提交信息
//
// 退出码：0 = 仓库干净或已成功提交；1 = 出错。
//
// 数据目录的确定顺序：
//   1. --data-dir 参数
//   2. userData/config.json 里的 dataDir
//   3. 默认位置 %APPDATA%\..\.todo-list
//
// 只有 <dataDir>/todos 本身是一个 Git 仓库时才会提交；不是仓库就安静退出。

import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const args = { dataDir: '', message: 'auto: 同步任务数据', check: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--data-dir') args.dataDir = argv[++i] ?? '';
    else if (flag === '--message') args.message = argv[++i] ?? args.message;
    else if (flag === '--check') args.check = true;
  }
  return args;
}

function readPackage() {
  try {
    return JSON.parse(readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
  } catch {
    return {};
  }
}

/** userData 目录：%APPDATA%/<productName>。 */
function userDataDir() {
  const pkg = readPackage();
  const productName = pkg.productName || pkg.name || 'todo-list';
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, productName);
}

/** 解析最终的数据目录。 */
export function resolveDataDir(explicit) {
  if (explicit) return path.resolve(explicit);
  try {
    const config = JSON.parse(readFileSync(path.join(userDataDir(), 'config.json'), 'utf8'));
    if (typeof config.dataDir === 'string' && config.dataDir.trim()) return path.resolve(config.dataDir.trim());
  } catch {
    // 没有配置文件就用默认位置。
  }
  return path.resolve(userDataDir(), '..', '.todo-list');
}

function git(cwd, args) {
  const result = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  return { code: result.status ?? 1, stdout: (result.stdout || '').trim(), stderr: (result.stderr || '').trim() };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const dataDir = resolveDataDir(args.dataDir);
  const repo = path.join(dataDir, 'todos');

  if (!existsSync(path.join(repo, '.git'))) {
    process.stdout.write(`skip: ${repo} 不是 Git 仓库\n`);
    return 0;
  }

  const status = git(repo, ['status', '--porcelain']);
  if (status.code !== 0) {
    process.stderr.write(`error: git status 失败: ${status.stderr}\n`);
    return 1;
  }
  if (!status.stdout) {
    process.stdout.write('clean: 没有待提交的改动\n');
    return 0;
  }
  const changed = status.stdout.split('\n').filter(Boolean).length;
  if (args.check) {
    process.stdout.write(`dirty: ${changed} 项改动待提交\n`);
    return 0;
  }

  const add = git(repo, ['add', '-A']);
  if (add.code !== 0) {
    process.stderr.write(`error: git add 失败: ${add.stderr}\n`);
    return 1;
  }
  const commit = git(repo, ['commit', '-m', args.message]);
  if (commit.code !== 0) {
    process.stderr.write(`error: git commit 失败: ${commit.stderr || commit.stdout}\n`);
    return 1;
  }
  process.stdout.write(`committed: ${changed} 项改动（${commit.stdout.split('\n')[0]}）\n`);
  return 0;
}

process.exitCode = main();
