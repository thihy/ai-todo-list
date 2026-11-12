// 生成 SHA256SUMS.txt —— 放在安装包旁边，供用户校验下载。
//
// 用法：
//   node scripts/generate-sha256-sums.mjs [dist 目录]
//
// 产物：dist/SHA256SUMS.txt，格式与历史 release 一致：
//   <sha256>  <文件名>
//
// 收录三类文件：安装包（.exe）、它的 blockmap、electron-updater 清单
// （latest.yml）。少一个都不算完整 —— 少了 blockmap 就没法增量更新。

import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

async function sha256(file) {
  const hash = createHash('sha256');
  hash.update(await readFile(file));
  return hash.digest('hex');
}

async function main() {
  const distDir = path.resolve(process.argv[2] ?? 'dist');
  let entries = [];
  try {
    entries = await readdir(distDir);
  } catch (error) {
    process.stderr.write(`error: cannot read ${distDir}: ${error.message}\n`);
    process.exit(1);
  }
  const installer = entries.find(name => /^ai-todo-list-Setup-.+\.exe$/i.test(name));
  if (!installer) {
    process.stderr.write(`error: no installer found in ${distDir}\n`);
    process.exit(1);
  }
  const wanted = [
    installer,
    `${installer}.blockmap`,
    'latest.yml',
  ].filter(name => entries.includes(name));
  const lines = [];
  for (const name of wanted) {
    lines.push(`${await sha256(path.join(distDir, name))}  ${name}`);
  }
  const target = path.join(distDir, 'SHA256SUMS.txt');
  await writeFile(target, `${lines.join('\n')}\n`, 'utf8');
  process.stdout.write([
    `manifest: ${target}`,
    ...lines,
    '',
  ].join('\n'));
}

main().catch((error) => {
  process.stderr.write(`error: ${error.stack || error.message}\n`);
  process.exit(1);
});
