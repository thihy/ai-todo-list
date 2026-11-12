// 创建 GitCode Release 并上传构建产物。
//
// 用法：
//   node scripts/publish-gitcode-release.mjs --tag v1.1.0 --notes docs/releases/1.1.0.md \
//     --assets dist/ai-todo-list-Setup-1.1.0.exe dist/ai-todo-list-Setup-1.1.0.exe.blockmap \
//     dist/latest.yml dist/SHA256SUMS.txt
//
// 令牌来自环境变量 GITCODE_TOKEN，或 ~/.gitcode/config.json 的 token 字段。
// 令牌只进请求（query / header），**绝不打印**。
//
// 为什么不用 electron-builder 的自动上传：GitCode 不是 S3 兼容存储，
// PUT 不了。所以这里「本地构建 + 手工上传」，格式与历史 release 一致。

import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const API = 'https://api.gitcode.com/api/v5';
const DEFAULT_REPO = 'ai-sea/ai-todo-list';

function parseArgs(argv) {
  const args = { tag: '', notes: '', assets: [], repo: DEFAULT_REPO };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--tag') args.tag = argv[++i] ?? '';
    else if (flag === '--notes') args.notes = argv[++i] ?? '';
    else if (flag === '--repo') args.repo = argv[++i] ?? args.repo;
    else if (flag === '--assets') {
      while (argv[i + 1] && !argv[i + 1].startsWith('--')) args.assets.push(argv[++i]);
    }
  }
  return args;
}

async function resolveToken() {
  if (process.env.GITCODE_TOKEN) return process.env.GITCODE_TOKEN;
  const configPath = path.join(os.homedir(), '.gitcode', 'config.json');
  const parsed = JSON.parse(await readFile(configPath, 'utf8'));
  const token = parsed.token ?? parsed.access_token;
  if (!token) throw new Error('no GitCode token found (GITCODE_TOKEN or ~/.gitcode/config.json)');
  return token;
}

async function api(token, route, init = {}) {
  const url = `${API}${route}${route.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`;
  const response = await fetch(url, init);
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = text; }
  if (!response.ok) {
    const detail = typeof payload === 'string' ? payload : JSON.stringify(payload);
    throw new Error(`${init.method ?? 'GET'} ${route} → ${response.status} ${detail}`);
  }
  return payload;
}

async function findRelease(token, repo, tag) {
  try {
    return await api(token, `/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`);
  } catch {
    return null;
  }
}

async function uploadAsset(token, repo, releaseId, filePath) {
  const name = path.basename(filePath);
  const info = await stat(filePath);
  const bytes = await readFile(filePath);
  const form = new FormData();
  form.append('file', new Blob([bytes]), name);
  form.append('name', name);
  const result = await api(token, `/repos/${repo}/releases/${releaseId}/attach_files`, {
    method: 'POST',
    body: form,
  });
  process.stdout.write(`uploaded ${name} (${info.size} bytes)\n`);
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.tag) {
    process.stderr.write('usage: publish-gitcode-release.mjs --tag v<version> [--notes file] [--assets file...]\n');
    process.exit(1);
  }
  const token = await resolveToken();
  let release = await findRelease(token, args.repo, args.tag);
  if (!release) {
    const body = args.notes ? await readFile(args.notes, 'utf8') : '';
    release = await api(token, `/repos/${args.repo}/releases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tag_name: args.tag,
        name: args.tag,
        body,
        prerelease: true,
        target_commitish: 'main',
      }),
    });
    process.stdout.write(`created release ${args.tag}\n`);
  } else {
    process.stdout.write(`release ${args.tag} already exists — uploading assets only\n`);
  }
  const releaseId = release.id ?? release.release_id;
  if (!releaseId) throw new Error('release id missing from API response');
  for (const asset of args.assets) {
    await uploadAsset(token, args.repo, releaseId, asset);
  }
  const verified = await api(token, `/repos/${args.repo}/releases/tags/${encodeURIComponent(args.tag)}`);
  const names = (verified.assets ?? []).map(asset => `${asset.name} (${asset.size} bytes)`);
  process.stdout.write(`assets on ${args.tag}:\n${names.map(line => `  - ${line}`).join('\n')}\n`);
}

main().catch((error) => {
  process.stderr.write(`error: ${error.stack || error.message}\n`);
  process.exit(1);
}
