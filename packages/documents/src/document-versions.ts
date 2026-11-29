// 文档版本记录：写在原文档里，不另开快照目录。
//
// 早期实现把每个版本存成 `<taskDir>/.versions/<hash>/<uuid>.json` —— 一个 JSON
// 信封同时装元数据和全文。现在版本信息直接记在文档自身：
//
// 每种文档格式通过 DocumentVersionCodec 决定账本如何嵌入文件。
// Markdown 使用文件尾部的 HTML 注释块；编辑器插件注册自己的编解码器。
//
// 一条记录三样东西：版本号（文档内自动累加）、时间、描述。历史正文由 Git 提交
// 承载（见 git-history.ts），这里不存正文副本 —— 文档自己就是版本账本。
//
// 读写约定：主进程对上层只暴露「正文」，版本块在读时剥离、写时拼回。这样
// 编辑器和 AI 改正文时碰不到版本记录，记录也就不会被顺手抹掉。

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  DocumentVersion,
  DocumentVersionBody,
  DocumentVersionCodec,
} from '@ai-todo/contracts';

/** Markdown 版本块的起始标记。 */
export const VERSION_MARKER = '<!-- todo-list-versions';

/** 旧版快照目录（rc35 短暂存在过）。新版本不再写它，遇到就清掉 ——
 *  这是 1.x 遗留目录的唯一清理点。 */
const LEGACY_SNAPSHOT_DIR = '.versions';

// ----- 文本转义 -----
//
// 描述是用户自由文本，里面可能有分隔符 |、换行、或者正好写着 -->。全部转义
// 掉再落盘，读的时候原样还原，单次扫描完成，不会把用户写的 \\n 当成换行。

function escapeText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/\|/g, '\\|')
    .replace(/-->/g, '--\\>');
}

function unescapeText(text: string): string {
  return text.replace(/\\(.)/g, (_match, char: string) => (char === 'n' ? '\n' : char));
}

// ----- Markdown：文件尾部注释块 -----

function formatVersionLine(version: DocumentVersion): string {
  const time = new Date(version.createdAt).toISOString();
  return `${version.version} | ${time} | ${escapeText(version.description)}`;
}

function parseVersionLines(raw: string): DocumentVersion[] | null {
  const versions: DocumentVersion[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    const match = /^(\d+) \| (\S+) \| (.*)$/.exec(line);
    if (!match) return null;
    const createdAt = Date.parse(match[2]!);
    if (!Number.isFinite(createdAt)) return null;
    versions.push({
      version: Number(match[1]),
      createdAt,
      description: unescapeText(match[3]!),
    });
  }
  return versions;
}

function splitMarkdown(content: string): DocumentVersionBody {
  const index = content.lastIndexOf(VERSION_MARKER);
  if (index < 0) return { body: content, versions: [] };
  const end = content.indexOf('-->', index + VERSION_MARKER.length);
  if (end < 0) return { body: content, versions: [] };
  // 块必须一直延伸到文件末尾（后面只允许空白）才算版本块，否则当普通正文。
  if (content.slice(end + 3).trim() !== '') return { body: content, versions: [] };
  const versions = parseVersionLines(content.slice(index + VERSION_MARKER.length, end));
  // 块坏了就当没有版本块：宁可让用户看见原文，也不要悄悄吞掉一段文字。
  if (!versions) return { body: content, versions: [] };
  // 拼装时正文和块之间固定加一个换行，剥掉时正好还原成原正文。
  const body = content.slice(0, index).replace(/\n$/, '');
  return { body, versions };
}

function joinMarkdown(
  body: string,
  versions: readonly DocumentVersion[],
): string {
  if (!versions.length) return body;
  const lines = versions.map(formatVersionLine).join('\n');
  return `${body}\n${VERSION_MARKER}\n${lines}\n-->\n`;
}

export const markdownVersionCodec: DocumentVersionCodec = {
  id: 'markdown-comment-ledger',
  split: splitMarkdown,
  join: joinMarkdown,
};

// ----- 对外接口 -----

/** 把文档内容拆成「正文 + 版本记录」。 */
export function splitVersions(
  content: string,
  codec: DocumentVersionCodec,
): DocumentVersionBody {
  return codec.split(content);
}

/** 把正文和版本记录拼回文档内容。 */
export function joinVersions(
  body: string,
  versions: readonly DocumentVersion[],
  codec: DocumentVersionCodec,
): string {
  return codec.join(body, versions);
}

/** 下一个版本号：已有记录里最大的那个 +1。 */
export function nextVersionNumber(
  versions: readonly DocumentVersion[],
): number {
  return versions.reduce((max, version) => Math.max(max, version.version), 0) + 1;
}

/** 两份正文是否等价；结构化格式由自己的 codec 消除空白与键序差异。 */
export function sameBody(
  left: string,
  right: string,
  codec: DocumentVersionCodec,
): boolean {
  if (left === right) return true;
  return codec.sameBody?.(left, right) ?? false;
}

/**
 * 当前正文相对最新版本的基线有没有改动 —— 也就是「要不要给用户看一条工作副本」。
 *
 * 基线取不到（Git 不可用 / 没有对应提交）时一律当作没有改动：版本正文只存在
 * 于 Git 提交里，没有基线就说不准，多显示一条反而会误导。
 */
export function hasWorkingCopy(
  body: string,
  baseline: string | null,
  codec: DocumentVersionCodec,
): boolean {
  if (baseline == null) return false;
  return !sameBody(baseline, body, codec);
}

/** 读一个任务目录下的文档，返回正文与版本记录。 */
export function readDocumentVersions(
  taskDir: string,
  fileName: string,
  codec: DocumentVersionCodec,
): DocumentVersionBody {
  const path = join(taskDir, fileName);
  if (!existsSync(path)) return { body: '', versions: [] };
  return splitVersions(readFileSync(path, 'utf8'), codec);
}

/** 把版本记录写回文档文件（正文保持不变）。 */
export function writeDocumentVersions(
  taskDir: string,
  fileName: string,
  body: string,
  versions: readonly DocumentVersion[],
  codec: DocumentVersionCodec,
): void {
  writeFileSync(join(taskDir, fileName), joinVersions(body, versions, codec), 'utf8');
}

/** 清掉 rc35 留下的旧快照目录。新版本不再另存副本。 */
export function purgeLegacySnapshots(taskDir: string): void {
  const legacy = join(taskDir, LEGACY_SNAPSHOT_DIR);
  if (!existsSync(legacy)) return;
  try { rmSync(legacy, { recursive: true, force: true }); } catch { /* 旧目录留着也不影响 */ }
}
