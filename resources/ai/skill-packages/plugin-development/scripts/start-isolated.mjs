#!/usr/bin/env node

import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const usage = `使用隔离用户目录和数据目录启动 AI待办。

用法：
  node start-isolated.mjs --repo <repository>
  node start-isolated.mjs --app <packaged-executable>

选项：
  --profile <directory>  复用指定的调试 profile
  --reuse                允许使用非空的 --profile 目录
  --port <number>        --repo 模式的 CDP 端口（默认自动选择空闲端口）
  --cleanup              应用退出后删除自动生成的 profile
  --help                 显示帮助

--repo 启动已构建的 out/ 应用，不启动 dev server。
--app 启动打包后的 AI待办可执行文件。两种模式都会设置新的 Electron
用户目录，并写入带有隔离 dataDir 的 config.json。
`;

function fail(message) {
  console.error(`start-isolated: ${message}`);
  process.exit(1);
}

function parseArguments(argv) {
  const result = {
    repo: undefined,
    app: undefined,
    profile: undefined,
    port: undefined,
    reuse: false,
    cleanup: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    const [flag, inline] = argument.split('=', 2);
    const next = () => {
      if (inline !== undefined) return inline;
      const value = argv[++index];
      if (!value || value.startsWith('--')) fail(`${flag} 需要一个值`);
      return value;
    };
    if (flag === '--repo') result.repo = next();
    else if (flag === '--app') result.app = next();
    else if (flag === '--profile') result.profile = next();
    else if (flag === '--port') result.port = Number(next());
    else if (flag === '--reuse') result.reuse = true;
    else if (flag === '--cleanup') result.cleanup = true;
    else if (flag === '--help' || flag === '-h') result.help = true;
    else fail(`未知参数：${argument}`);
  }
  return result;
}

function isTodoListRepository(directory) {
  try {
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    return manifest.name === 'todo-list'
      && existsSync(join(directory, 'out', 'main', 'index.js'));
  } catch {
    return false;
  }
}

function electronBinary(repository) {
  if (process.platform === 'win32') {
    return join(repository, 'node_modules', 'electron', 'dist', 'electron.exe');
  }
  if (process.platform === 'darwin') {
    return join(
      repository,
      'node_modules',
      'electron',
      'dist',
      'Electron.app',
      'Contents',
      'MacOS',
      'Electron',
    );
  }
  return join(repository, 'node_modules', 'electron', 'dist', 'electron');
}

async function freePort() {
  const server = createServer();
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : undefined;
  await new Promise(resolveClose => server.close(resolveClose));
  if (!port) throw new Error('无法分配 CDP 端口');
  return port;
}

function prepareProfile(requested, reuse) {
  if (requested) {
    const directory = resolve(requested);
    if (existsSync(directory) && !reuse && readdirSync(directory).length > 0) {
      fail('--profile 非空时必须同时传入 --reuse');
    }
    mkdirSync(directory, { recursive: true });
    return { directory, temporary: false };
  }
  return {
    directory: mkdtempSync(join(tmpdir(), 'ai-todo-plugin-debug-')),
    temporary: true,
  };
}

const options = parseArguments(process.argv.slice(2));
if (options.help) {
  process.stdout.write(usage);
  process.exit(0);
}

const builtRepository = options.repo ? resolve(options.repo) : undefined;
const packagedApplication = options.app ? resolve(options.app) : undefined;
if (builtRepository && packagedApplication) fail('--repo 和 --app 只能选择一个');
if (!builtRepository && !packagedApplication) {
  const cwd = resolve('.');
  if (isTodoListRepository(cwd)) options.repo = cwd;
  else fail('请传入 --repo <repository> 或 --app <packaged-executable>');
}

let command;
let appArguments;
let cdpPort;
if (options.repo) {
  const repository = resolve(options.repo);
  if (!isTodoListRepository(repository)) {
    fail('--repo 必须包含 package.json、out/main/index.js，并已完成 pnpm build');
  }
  command = electronBinary(repository);
  if (!existsSync(command)) fail(`未在 ${command} 找到 Electron`);
  cdpPort = Number.isInteger(options.port) && options.port > 0
    ? options.port
    : await freePort();
  appArguments = [repository];
} else {
  command = resolve(options.app);
  if (!existsSync(command)) fail(`未找到打包可执行文件：${command}`);
  appArguments = [];
}

const profile = prepareProfile(options.profile, options.reuse);
const dataDir = join(profile.directory, 'data');
mkdirSync(dataDir, { recursive: true });
const configPath = join(profile.directory, 'config.json');
if (!existsSync(configPath)) {
  writeFileSync(configPath, JSON.stringify({ dataDir }, null, 2) + '\n', 'utf8');
}

const metadataPath = join(profile.directory, 'ai-todo-plugin-debug.json');
const metadata = {
  app: command,
  mode: options.repo ? 'built' : 'packaged',
  profile: profile.directory,
  dataDir,
  config: configPath,
  log: join(profile.directory, 'todo-list.log'),
  ...(cdpPort ? { cdp: `http://127.0.0.1:${cdpPort}/json` } : {}),
};
writeFileSync(metadataPath, JSON.stringify(metadata, null, 2) + '\n', 'utf8');

const environment = {
  ...process.env,
  ELECTRON_ALLOW_MULTI_INSTANCE: '1',
};
delete environment.ELECTRON_RUN_AS_NODE;
if (cdpPort) {
  environment.ELECTRON_REMOTE_DEBUG_PORT = String(cdpPort);
  delete environment.ELECTRON_REMOTE_DEBUG;
}

const launchArguments = [
  ...appArguments,
  `--user-data-dir=${profile.directory}`,
  '--disable-gpu',
];

console.log(`模式：${metadata.mode}`);
console.log(`应用：${command}`);
console.log(`Profile：${profile.directory}`);
console.log(`数据：${dataDir}`);
console.log(`配置：${configPath}`);
if (cdpPort) console.log(`CDP: ${metadata.cdp}`);
console.log('调试结束后，请从托盘菜单退出 AI待办。');

const child = spawn(command, launchArguments, {
  env: environment,
  stdio: 'inherit',
  windowsHide: false,
});

let requestedStop = false;
const stop = signal => {
  if (requestedStop) return;
  requestedStop = true;
  child.kill(signal);
};
process.once('SIGINT', () => stop('SIGINT'));
process.once('SIGTERM', () => stop('SIGTERM'));

child.once('error', error => fail(error.message));
child.once('exit', code => {
  if (options.cleanup) {
    rmSync(profile.directory, { recursive: true, force: true });
  } else {
    console.log(`调试 profile 已保留：${profile.directory}`);
  }
  process.exitCode = code ?? (requestedStop ? 0 : 1);
});
