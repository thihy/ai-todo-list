import type { TranslateNS } from '../components/ai-ui/contracts'
import type { MarkdownLabels } from '../components/ai-ui'
import { markdownLabels } from './ui-tool/tool/models/primitive-labels'

const ZH: Record<string, string> = {
  // ── common (cross-feature) ──────────────────────────────────────────────
  copy: '复制',
  copied: '已复制',
  collapse: '折叠',
  expand: '展开',
  'markdown.footnotes': '脚注',

  // ── row / message ───────────────────────────────────────────────────────
  'row.running': '正在运行',
  'row.failed': '失败',
  'row.stopped': '已停止',
  'row.input': '输入',
  'row.output': '输出',
  'row.inspect': '检查',
  'message.think': '思考过程',
  'message.thinking': '正在思考',

  // ── diff card ────────────────────────────────────────────────────────────
  'diff.collapseAria': '折叠',
  'diff.expandAria': '展开 {count} 行',
  'diff.expandRest': '展开 {count} 行',
  'diff.files.one': '{count} 个文件',
  'diff.files.other': '{count} 个文件',

  // ── read card ────────────────────────────────────────────────────────────
  'read.window': '显示 {shown} / 共 {total} 行',
  'read.collapseAria': '折叠',
  'read.expandAria': '展开 {count} 行',
  'read.expandRest': '展开 {count} 行',

  // ── search card ──────────────────────────────────────────────────────────
  'search.paths': '{total} 个路径',
  'search.paths.truncated': '显示 {shown} / 共 {total} 个路径',
  'search.matches': '{total} 个匹配 · {files} 个文件',
  'search.matches.truncated': '显示 {shown} / 共 {total} 个匹配 · {files} 个文件',
  'search.noResults': '（无匹配）',
  'search.collapseAria': '折叠',
  'search.expandAria': '展开 {count} 行',
  'search.expandRest': '展开 {count} 行',

  // ── web card ──────────────────────────────────────────────────────────────
  'web.noResults': '（无结果）',
  'web.sourcesTruncated': '结果被截断',
  'web.http': 'HTTP',
  'web.contentTruncated': '内容被截断',

  // ── terminal card ─────────────────────────────────────────────────────────
  'terminal.signal': '信号 {signal}',
  'terminal.exitCode': '退出码 {code}',
  'terminal.running': '正在运行',
  'terminal.failed': '失败',
  'terminal.done': '完成',
  'terminal.noOutput': '（无输出）',
  'terminal.collapseAria': '折叠',
  'terminal.expandAria': '展开 {n} 行',
  'terminal.expandRest': '展开 {n} 行',
  'terminal.sendInput': '发送输入',
  'terminal.session': '会话 {sessionId}',
}

function resolve(key: string, params?: Record<string, unknown>): string {
  const tpl = ZH[key]
  if (tpl === undefined) return key
  if (params === undefined) return tpl
  return tpl.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name] ?? '') : match,
  )
}

export const conversationT = resolve as unknown as TranslateNS<'conversation'>

export const CONVERSATION_MARKDOWN_LABELS: MarkdownLabels = markdownLabels(conversationT)
