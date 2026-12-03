import { z } from 'zod';
import { RE2JS } from 're2js';
import { COMMON_APP_LINK_PRESETS } from './common-app-link-presets.js';

export const LINK_ICONS = [
  'application',
  'assistant',
  'notes',
  'mail',
  'calendar-app',
  'chat',
  'browser',
  'terminal-app',
  'doc',
  'pencil',
  'folder',
  'search',
  'link',
  'code',
  'drawing',
  'book',
  'presentation',
  'spreadsheet',
  'computer',
  'phone',
] as const;
export function isLinkEmoji(value: string): boolean {
  return (
    value.length <= 32 &&
    /^(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)$/u.test(
      value,
    )
  );
}
export const APPLICATION_ICON_CHOICES = [
  { id: 'application', label: '通用应用' },
  { id: 'assistant', label: 'AI 助手' },
  { id: 'notes', label: '笔记应用' },
  { id: 'mail', label: '邮件应用' },
  { id: 'calendar-app', label: '日历应用' },
  { id: 'chat', label: '沟通应用' },
  { id: 'browser', label: '浏览器' },
  { id: 'terminal-app', label: '开发工具' },
] as const;
const iconSchema = z
  .string()
  .max(128000)
  .refine(
    (value) =>
      LINK_ICONS.includes(value as (typeof LINK_ICONS)[number]) ||
      (value.length <= 24000 && isStaticSvg(value)) ||
      isPngIcon(value) ||
      isLinkEmoji(value),
    '请选择系统图标、程序图标或静态 SVG',
  );
export type AppIconRequest =
  | { source: 'application'; scheme: string }
  | { source: 'installed'; id: string }
  | { source: 'file' };
export interface ExtractedAppIcon {
  icon: string;
  name: string;
}
export function isPngIcon(value: string): boolean {
  if (
    value.length > 128000 ||
    !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value)
  )
    return false;
  try {
    const data = atob(value.slice('data:image/png;base64,'.length));
    if (data.length < 45 || data.slice(12, 16) !== 'IHDR' || data.slice(-8, -4) !== 'IEND')
      return false;
    const dimension = (offset: number) =>
      [...data.slice(offset, offset + 4)].reduce((n, byte) => n * 256 + byte.charCodeAt(0), 0);
    const width = dimension(16),
      height = dimension(20);
    return width > 0 && height > 0 && width <= 512 && height <= 512;
  } catch {
    return false;
  }
}
export function isStaticSvg(value: string): boolean {
  if (!/^<svg[\s>]/i.test(value) || !/<\/svg>\s*$/i.test(value)) return false;
  if (
    /<!|<\?|&(?:#|[a-z])|\bon\w+\s*=|(?:href|src|style)\s*=|url\s*\(|javascript:|data:|https?:/i.test(
      value.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, ''),
    )
  )
    return false;
  const tags = value.match(/<\/?([a-z][\w:-]*)\b[^>]*>/gi) ?? [];
  return (
    tags.length > 0 &&
    tags.every((tag) =>
      /^<\/?(?:svg|g|path|rect|circle|ellipse|line|polyline|polygon|title|desc)\b/i.test(tag),
    )
  );
}
const key = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/, '参数键需以字母开头，仅含字母、数字和下划线');
export const linkParameterSchema = z
  .object({
    key,
    label: z.string().trim().min(1, '请填写参数名称').max(80),
    type: z.enum(['text', 'number', 'path', 'array', 'enum']).default('text'),
    required: z.boolean().default(true),
    defaultValue: z.string().max(4096).default(''),
    pattern: z.string().max(256).optional(),
    patternMessage: z.string().max(160).optional(),
    minItems: z.number().int().min(0).max(100).optional(),
    maxItems: z.number().int().min(0).max(100).optional(),
    options: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(80),
            value: z.string().trim().min(1).max(256),
          })
          .strict(),
      )
      .max(100)
      .optional(),
  })
  .strict();
export type LinkParameter = z.infer<typeof linkParameterSchema>;
export const linkTemplateSchema = z
  .object({
    id: z.string().min(1).max(100),
    name: z.string().trim().min(1, '请填写模板名称').max(100),
    icon: iconSchema.default('doc'),
    description: z.string().max(500).default(''),
    content: z.string().trim().min(1, '请填写模板内容').max(8192),
    parameters: z.array(linkParameterSchema).max(30).default([]),
    enabled: z.boolean().default(true),
    version: z.number().int().min(1).default(1),
  })
  .strict();
export type LinkTemplate = z.infer<typeof linkTemplateSchema>;
export const linkApplicationSchema = z
  .object({
    id: z.string().min(1).max(100),
    name: z.string().trim().min(1, '请填写应用名称').max(100),
    icon: iconSchema.default('application'),
    scheme: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z][a-z0-9+.-]{1,63}$/, '请填写协议标识，例如 obsidian'),
    enabled: z.boolean().default(true),
    source: z.string().max(500).default('手工配置'),
    templates: z.array(linkTemplateSchema).max(100).default([]),
  })
  .strict();
export type LinkApplication = z.infer<typeof linkApplicationSchema>;
export interface LinkAppEntry extends LinkApplication {
  pinned: boolean;
  lastUsedAt: number | null;
}

/** 配置文件里持久化的一条应用链接配置。渲染端与 AI 工具看到的
 *  `LinkAppEntry` 就是这个形状 —— 多两个字段：置顶状态与最近使用时间。 */
export const linkAppEntrySchema = linkApplicationSchema.extend({
  pinned: z.boolean().default(false),
  lastUsedAt: z.number().int().nullable().default(null),
});
export interface AppLinkSnapshot {
  app: Pick<LinkApplication, 'id' | 'name' | 'icon' | 'scheme'>;
  template: LinkTemplate;
  parameters: Record<string, string>;
}
export interface AppLinkInput {
  appId: string;
  templateId: string;
  parameters: Record<string, string>;
}
export const directAppLinkSchema = z.object({ icon: iconSchema.optional() }).strict();
export type DirectAppLinkInput = z.infer<typeof directAppLinkSchema>;
export interface DirectAppLink {
  name: string;
  icon: string;
}
export interface LinkAppCandidate {
  name: string;
  scheme: string;
  configuredId?: string;
  presetId?: string;
}
export interface LinkDiscovery {
  supported: boolean;
  candidates: LinkAppCandidate[];
  message: string;
}
export interface LinkConfigPackage {
  format: 'ai-todo-links';
  version: 1;
  applications: LinkApplication[];
}
const forbidden = new Set([
  'javascript',
  'data',
  'file',
  'vbscript',
  'powershell',
  'pwsh',
  'cmd',
  'ms-msdt',
  'shell',
  'search-ms',
  'http',
  'https',
  'app',
  'attachment',
]);
export function validateAppScheme(scheme: string): void {
  if (!/^[a-z][a-z0-9+.-]{1,63}$/.test(scheme) || forbidden.has(scheme))
    throw Error('此协议不能用于应用链接，请填写应用专属 URI 协议');
}
export function directAppLinkScheme(url: string): string {
  if (url.length > 32000 || /[\s\x00-\x1f\x7f]/.test(url))
    throw Error('DeepLink 不能包含空白或控制字符，且长度不能超过 32000 字符');
  const scheme = new URL(url).protocol.slice(0, -1);
  validateAppScheme(scheme);
  if (!url.slice(scheme.length + 1).replace(/^\/\//, '')) throw Error('请输入完整的 DeepLink');
  return scheme;
}
/** 宽松解析一份应用定义：不抛异常，不合法返回 null。用于读取用户
 *  手改过的旧配置 —— 丢配置比留一条待修的配置糟糕得多。 */
export function parseLinkApplication(input: unknown): LinkApplication | null {
  const parsed = linkApplicationSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

export function validateApplication(input: unknown): LinkApplication {
  const parsed = linkApplicationSchema.safeParse(input);
  if (!parsed.success)
    throw Error(
      parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('；'),
    );
  const app = parsed.data;
  validateAppScheme(app.scheme);
  const ids = new Set<string>();
  for (const template of app.templates) {
    if (ids.has(template.id)) throw Error('链接模板 ID 重复');
    ids.add(template.id);
    validateTemplate(template, app.scheme);
  }
  return app;
}
export function validateTemplate(template: LinkTemplate, scheme: string): void {
  validateAppScheme(scheme);
  if (
    !(template.content.startsWith(scheme + '://') || template.content.startsWith('https://')) ||
    /[\s\u0000-\u001f\u007f]/.test(template.content)
  )
    throw Error('模板必须以 ' + scheme + ':// 或固定 https:// 地址开头，且不能包含空白或控制字符');
  const keys = new Set<string>();
  for (const param of template.parameters) {
    if (keys.has(param.key)) throw Error('参数键重复：' + param.key);
    keys.add(param.key);
    validateLinkParameterDefinition(param);
  }
  const placeholders = [...template.content.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1]!);
  if (/[{}]/.test(template.content.replace(/\{[^{}]+\}/g, ''))) throw Error('模板占位符格式不完整');
  for (const name of placeholders) if (!keys.has(name)) throw Error('占位符没有参数定义：' + name);
  for (const param of template.parameters)
    if (!placeholders.includes(param.key)) throw Error('参数未用于模板：' + param.key);
  const authority = template.content.split('://')[1]!.split(/[/?#]/)[0]!;
  if (/[{}@]/.test(authority)) throw Error('协议入口必须固定，参数只能用于路径或查询内容');
  if (template.content.startsWith('https://')) {
    const parsed = new URL(template.content.replace(/\{[^{}]+\}/g, 'example'));
    if (!parsed.hostname || parsed.username || parsed.password || parsed.port)
      throw Error('HTTPS 入口必须是固定主机且不能含凭据或自定义端口');
  }
}
export function validateLinkParameterDefinition(param: LinkParameter): void {
  if (param.type === 'text' && param.pattern) compileLinkPattern(param);
  if (param.type === 'array' && (param.minItems ?? 0) > (param.maxItems ?? 100))
    throw Error(param.label + '的最少项数不能大于最多项数');
  if (param.type === 'array' && param.required && param.maxItems === 0)
    throw Error(param.label + '为必填，最多项数至少为 1');
  if (param.type === 'enum') {
    if (!param.options?.length) throw Error('请为' + param.label + '添加枚举项');
    if (param.options.some((option) => !option.label.trim() || !option.value.trim()))
      throw Error('请填写枚举项的显示名称和实际值');
    if (new Set(param.options.map((option) => option.value.trim())).size !== param.options.length)
      throw Error(param.label + '的枚举值不能重复');
  }
  if (param.defaultValue) validateLinkParameterValue(param, param.defaultValue);
}
function compileLinkPattern(param: LinkParameter): RE2JS {
  try {
    return RE2JS.compile(param.pattern!);
  } catch {
    throw Error(param.label + '的 Pattern 无效或使用了不支持的语法');
  }
}

export function validateLinkParameterValue(param: LinkParameter, input: string): string {
  const value = input.trim();
  if (value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value))
    throw Error(param.label + '包含无效内容');
  if (param.type === 'array') {
    let items: unknown;
    try {
      items = value ? JSON.parse(value) : [];
    } catch {
      throw Error(param.label + '必须是字符串数组');
    }
    if (
      !Array.isArray(items) ||
      items.some(
        (item) => typeof item !== 'string' || !item.trim() || /[\u0000-\u001f\u007f]/.test(item),
      )
    )
      throw Error(param.label + '必须是非空字符串组成的数组');
    const min = Math.max(param.required ? 1 : 0, param.minItems ?? 0);
    const max = param.maxItems ?? 100;
    if (items.length < min || items.length > max)
      throw Error(param.label + '需要 ' + min + ' 至 ' + max + ' 项');
    return value ? JSON.stringify(items) : '';
  }
  if (!value) {
    if (param.required) throw Error('请填写' + param.label);
    return '';
  }
  if (param.type === 'number' && !/^-?\d+(\.\d+)?$/.test(value))
    throw Error(param.label + '必须是数字');
  if (param.type === 'enum' && !param.options?.some((option) => option.value === value))
    throw Error('请选择有效的' + param.label);
  if (param.type === 'text' && param.pattern && !compileLinkPattern(param).matcher(value).find())
    throw Error(param.patternMessage || param.label + '格式不符合要求');
  return value;
}
export function renderAppLink(
  template: LinkTemplate,
  scheme: string,
  values: Record<string, string>,
): string {
  validateTemplate(template, scheme);
  const encoded: Record<string, string> = Object.create(null);
  for (const param of template.parameters) {
    const value = validateLinkParameterValue(param, values[param.key] ?? param.defaultValue ?? '');
    encoded[param.key] =
      param.type === 'path'
        ? value.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/')
        : encodeURIComponent(value);
  }
  const url = template.content.replace(/\{([^{}]+)\}/g, (_, name: string) => encoded[name]!);
  if (url.length > 32000 || ![scheme + ':', 'https:'].includes(new URL(url).protocol))
    throw Error('生成的链接无效');
  return url;
}

export function recognizeAppLink(
  url: string,
  apps: readonly LinkApplication[],
): {
  app?: LinkApplication;
  template?: LinkTemplate;
  parameters?: Record<string, string>;
} {
  if (!url || url.length > 32000 || /[\s\x00-\x1f\x7f]/.test(url)) return {};
  const scheme = url.split(':', 1)[0]?.toLowerCase();
  const enabled = apps.filter(
    (app) => app.enabled && (scheme === app.scheme || scheme === 'https'),
  );
  const matches = enabled.flatMap((app) =>
    app.templates
      .filter((template) => template.enabled)
      .flatMap((template) => {
        const parts = template.content.split(/\{([^{}]+)\}/);
        if (!url.startsWith(parts[0]!)) return [];
        let offset = parts[0]!.length;
        const parameters: Record<string, string> = Object.create(null);
        try {
          for (let index = 1; index < parts.length; index += 2) {
            const key = parts[index]!;
            const next = parts[index + 1]!;
            // A pair of adjacent placeholders has no reliable split point.
            if (!next && index + 2 < parts.length) return [];
            const end =
              index + 1 === parts.length - 1 ? url.length - next.length : url.indexOf(next, offset);
            if (end < offset || !url.startsWith(next, end)) return [];
            const value = decodeURIComponent(url.slice(offset, end));
            if (Object.hasOwn(parameters, key) && parameters[key] !== value) return [];
            parameters[key] = value;
            offset = end + next.length;
          }
          if (renderAppLink(template, app.scheme, parameters) === url)
            return [{ app, template, parameters }];
        } catch {
          /* A malformed or noncanonical address is kept as a direct link. */
        }
        return [];
      }),
  );
  if (matches.length === 1) return matches[0]!;
  const candidates = matches.length
    ? [...new Set(matches.map((match) => match.app))]
    : enabled.filter((app) => app.scheme === scheme);
  return { app: candidates.length === 1 ? candidates[0] : undefined };
}
export function parseLinkConfig(input: unknown): LinkConfigPackage {
  const data = z
    .object({
      format: z.literal('ai-todo-links'),
      version: z.literal(1),
      applications: z.array(z.unknown()).min(1).max(100),
    })
    .strict()
    .parse(input);
  return { ...data, applications: data.applications.map(validateApplication) };
}
const param = (
  key: string,
  label: string,
  type: LinkParameter['type'] = 'text',
): LinkParameter => ({ key, label, type, required: true, defaultValue: '' });
export const APP_LINK_PRESETS: readonly LinkApplication[] = [
  {
    id: 'obsidian',
    name: 'Obsidian',
    icon: 'book',
    scheme: 'obsidian',
    enabled: true,
    source: 'https://obsidian.md/help/uri',
    templates: [
      {
        id: 'obsidian-open',
        name: '打开笔记',
        icon: 'doc',
        description: '按仓库名称与笔记路径打开内容',
        content: 'obsidian://open?vault={vault}&file={file}',
        parameters: [param('vault', '仓库名称'), param('file', '笔记路径')],
        enabled: true,
        version: 1,
      },
      {
        id: 'obsidian-search',
        name: '搜索内容',
        icon: 'search',
        description: '在指定仓库中搜索关键词',
        content: 'obsidian://search?vault={vault}&query={query}',
        parameters: [param('vault', '仓库名称'), param('query', '关键词')],
        enabled: true,
        version: 1,
      },
      {
        id: 'obsidian-vault',
        name: '打开仓库',
        icon: 'folder',
        description: '打开已在 Obsidian 中配置的仓库',
        content: 'obsidian://open?vault={vault}',
        parameters: [param('vault', '仓库名称')],
        enabled: true,
        version: 1,
      },
    ],
  },
  {
    id: 'vscode',
    name: 'Visual Studio Code',
    icon: 'code',
    scheme: 'vscode',
    enabled: true,
    source: 'https://code.visualstudio.com/docs/configure/command-line',
    templates: [
      {
        id: 'vscode-file',
        name: '打开文件',
        icon: 'code',
        description: '使用绝对路径打开本机文件',
        content: 'vscode://file/{path}',
        parameters: [param('path', '文件绝对路径', 'path')],
        enabled: true,
        version: 1,
      },
    ],
  },
  ...COMMON_APP_LINK_PRESETS,
];
