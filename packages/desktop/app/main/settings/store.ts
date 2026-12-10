// Settings persistence. The config is stored under `<dataDir>/config`; during
// startup the default data root is known first, and a config found at the old
// userData location is migrated to the data root selected by its own dataDir.
//
// API key lives only here; the renderer always receives a redacted form.

import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { normaliseCompactPreferences } from '../../shared/compact-preferences';
import { ROOT_DIR_NAME, ROOT_DIR_NAME_DEV, CONFIG_FILENAME, CONFIG_SUBDIR, DEFAULT_PROVIDER, DEFAULT_AI_USER_AGENT } from '../../shared/constants';
import type { AIModel, AIProvider, CustomProviderConfig, CustomProviderInput, LogLevel } from '../../shared/ai-types';
import type { TagCatalogEntry } from '../../shared/todo-types';
import { linkAppEntrySchema, type LinkAppEntry } from '../../shared/app-links';
import { validateFileAccessPatch, standardSkillRoot } from '../ai/file-access';
import { ensureAIWorkspace } from '../ai/workspace';
import { normaliseModelTokenLimits, resolveModelTokenLimits, validateModelLimitsMap, type ModelTokenLimits } from '../../shared/model-token-limits';
import { validateShellExecutionMode, type SandboxNetworkMode, type ShellExecutionMode } from '../../shared/shell-execution';
import type { AppLogLevel, AppSettingsChange } from '@ai-todo/contracts';

export interface PersistedSettings {
  calendarDays?: import('@ai-todo/contracts').CalendarDayMarks;
  shellExecutionMode: ShellExecutionMode;
  compactWindow: import('../../shared/compact-preferences').CompactPreferences;
  provider: AIProvider;
  apiKey: string | null;
  model: AIModel;
  modelLimits: Record<string, ModelTokenLimits>;
  streaming: boolean;
  lastHeartbeatAt: number | null;
  monthlyCostUsd: number;
  /** Absolute path to the data directory, or null for the default location. */
  dataDir: string | null;
  /** User-defined custom provider instances. */
  customProviders: CustomProviderConfig[];
  /** Active custom instance id when provider==='custom'; null = none. */
  customProviderId: string | null;

  /** Appended to the built-in AI system prompt for every turn. Empty = none. */
  systemPrompt: string;
  userAgent: string;
  /** Auto-archive: a completed or cancelled task is archived once its status is older than
   *  this many minutes. 0 = never auto-archive (manual archive only). The boot
   *  sweep + periodic interval in index.ts read this. */
  archiveAfterMinutes: number;
  /** 标签目录 —— 名称 + 用户挑的颜色 + 停用时间戳。
   *  v35 起这里是权威源（以前住在 SQLite 的 `tag_catalog` 表）。
   *  任务身上的标签关联不在这里 —— 那是任务数据。 */
  tags: TagCatalogEntry[];
  /** 应用链接配置（应用 + 模板定义 + 置顶/最近使用）。v34 之前这些数据
   *  住在 SQLite 的 `link_applications` 表；现在搬进配置文件。任务里的
   *  链接实例不在这里 —— 它们归 todo.json。 */
  linkApplications: LinkAppEntry[];
  /** 用户选择的 PowerPoint 模板文件。新建 .pptx 时主进程复制此文件。 */
  pptTemplatePath: string | null;
  /** 「今日待办」 reminder time (HH:MM, 24h). When the clock matches and the
   *  user hasn't planned any tasks for today, the main process fires an OS
   *  notification (see packages/desktop/app/main/notification/plan-reminder.ts). Default
   *  09:00 — a gentle morning nudge. */
  dailyPlanReminderTime: string;
  dailyPlanReminderEnabled: boolean;
  /** Last day the startup guide was either shown or skipped/completed,
   *  format `YYYY-MM-DD`. Read by App.tsx to suppress re-prompting the same
   *  day; the daily reminder still fires even after the guide has been
   *  resolved for the day (the guide is the landing modal, the reminder is
   *  the OS push). */
  lastPlanGuideDate: string | null;
  /** Epoch-ms snooze deadline set by 「改天再提醒」 in the guide modal. Until
   *  this time passes, neither the boot-time guide nor the scheduled
   *  reminder re-prompts. Cleared by the next launch that finds it expired. */
  snoozePlanGuideUntil: number | null;
  /** SEC-01 — JSON-RPC bridge settings. The bridge is OFF by default;
   *  users opt in via Settings → 数据 → 外部访问. The capability token is
   *  generated on first enable and rotated on demand. The token is
   *  sensitive but NOT an API key — its purpose is "is this local process
   *  the same owner as the desktop app", not "can it reach a remote API". */
  sdkBridge: {
    enabled: boolean;
    /** Capability token presented by clients on the first line of each
     *  request as a `auth: <token>` JSON-RPC extension field. Null until
     *  first enable (auto-generated on save). */
    token: string | null;
  };
  /** Auto-updater master switch. When false, the 5 s post-startup
   *  background check is skipped (no surprise manifest fetches on
   *  launch). Manual "检查更新" still works — that path is the user's
   *  explicit opt-in and is unaffected. Defaults to true so existing
   *  installs keep their auto-update behaviour. Read by
   *  `packages/desktop/app/main/updates/updater.ts#setUpAutoUpdater` at boot and by
   *  `applyAutoUpdatePreference` for runtime toggling. */
  autoUpdate: boolean;
  /** AI 助手「对话列表」容量上限：未归档对话超过此数时，新建会自动物理
   *  删除最老的（按 updated_at ASC）。0 = 不限。默认 100。
   *  ai.conversation.create handler 在每次 create 后跑 sweep；归档对话
   *  不计入也不被 sweep。设置 UI 在 Settings → 数据 → AI 对话保留数量。 */
  maxConversations: number;

  aiGrantedTools: Record<string, 'session' | 'always'>;

  aiWorkspaceDir: string | null;
  aiEnterAction: 'queue' | 'steer';
  sandboxWriteDirs: string[];
  sandboxNetworkMode: SandboxNetworkMode;
  skillDirs: string[];
  /** Main 进程 logger 阈值。`debug` 把 chunk / TTFB / abort 等诊断行也写
   *  进 todo-list.log——用于 stop-stuck 这类需要在用户机器上抓现场的场景。
   *  默认 `info`；用户可在 Settings → 通用 → 日志级别 切换，立即生效。
   *  接受 `LogLevel` 字面量；非法值在 load() 里回退到 `info`。 */
  logLevel: LogLevel;
}

const DEFAULTS: PersistedSettings = {
  shellExecutionMode: 'sandbox',
  compactWindow: normaliseCompactPreferences(null),
  provider: DEFAULT_PROVIDER,
  apiKey: null,
  model: 'deepseek-chat',
  modelLimits: {},
  streaming: true,
  lastHeartbeatAt: null,
  monthlyCostUsd: 0,
  dataDir: null,
  customProviders: [],
  customProviderId: null,
  systemPrompt: '',
  userAgent: DEFAULT_AI_USER_AGENT,
  archiveAfterMinutes: 60,
  tags: [],
  linkApplications: [],
  pptTemplatePath: null,
  dailyPlanReminderTime: '09:00',
  dailyPlanReminderEnabled: true,
  lastPlanGuideDate: null,
  snoozePlanGuideUntil: null,
  sdkBridge: { enabled: false, token: null },
  autoUpdate: false,
  maxConversations: 100,
  aiGrantedTools: {},
  aiWorkspaceDir: null,
  aiEnterAction: 'queue',
  sandboxWriteDirs: [],
  sandboxNetworkMode: 'offline',
  skillDirs: [],
  logLevel: 'info',
};

/** 复制一条应用链接配置。配置全是 JSON 可序列化的，直接走 JSON 克隆。 */
function cloneLinkApp(app: LinkAppEntry): LinkAppEntry {
  return JSON.parse(JSON.stringify(app)) as LinkAppEntry;
}

/** 把配置文件里的应用链接配置过滤成合法项。坏项被丢掉，不影响其余配置。 */
function normaliseLinkApplications(raw: unknown): LinkAppEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: LinkAppEntry[] = [];
  for (const item of raw) {
    const parsed = linkAppEntrySchema.safeParse(item);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

/** 把配置文件里的标签目录过滤成合法项。坏项被丢掉，不影响其余配置。
 *  兼容旧格式：只有 name/color 的老条目补上 `retiredAt: null`。 */
function normaliseTagCatalog(raw: unknown): TagCatalogEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: TagCatalogEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    if (!name || seen.has(name)) continue;
    const color = typeof entry.color === 'string' && entry.color.trim() ? entry.color.trim() : '#6B7280';
    const retiredAt =
      typeof entry.retiredAt === 'number' && Number.isFinite(entry.retiredAt) ? entry.retiredAt : null;
    seen.add(name);
    out.push({ name, color, retiredAt });
  }
  return out;
}

/** Accept the literal string set; unknown / missing → 'info'. Used by load() to
 *  normalise a possibly-stale config.json (e.g. someone hand-edits it to
 *  `verbose` before this build shipped). */
function normaliseLogLevel(raw: unknown): LogLevel {
  return raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error' ? raw : 'info';
}

/** Default data root when the user has not picked a directory. dev 模式
 *  （`!app.isPackaged`）落到 `.todo-list-dev`，跟生产 `.todo-list` 完全
 *  隔离，避免 `pnpm dev` 写入污染 `pnpm dist` 安装的产物。 */
export function defaultDataDir(): string {
  const rootName = isDevBuild() ? ROOT_DIR_NAME_DEV : ROOT_DIR_NAME;
  return join(safeUserDataDir(), '..', rootName);
}

/** `!app.isPackaged` —— vitest 下 electron 的 `app` 可能不存在，兜底 false。 */
function isDevBuild(): boolean {
  try {
    return !app.isPackaged;
  } catch {
    return false;
  }
}

/** Resolve the userData directory without throwing under vitest (where
 *  electron's `app` is undefined). Falls back to a stable per-process tmp
 *  directory in non-electron environments so the production constructor
 *  still works without a dir argument. */
function safeUserDataDir(): string {
  try {
    return app.getPath('userData');
  } catch {
    return join(tmpdir(), 'todo-list-test-userData');
  }
}

function settingsConfigPath(dataDir: string): string {
  return join(dataDir, CONFIG_SUBDIR, CONFIG_FILENAME);
}

export interface SettingsStoreOptions {
  readonly defaultDataDir?: () => string;
  readonly legacyConfigPath?: string;
  readonly onLogLevelChange?: (level: AppLogLevel) => void;
}

export class SettingsStore {
  /** The authoritative config path after legacy-location migration. */
  private path: string;
  /** The default-root config used as the startup pointer to a custom dataDir. */
  private bootstrapPath: string;
  private cache: PersistedSettings;
  private workspaceAssociation?: { dataDir: string; configured: string | null; path: string };
  private readonly resolveDefaultDataDir: () => string;
  private readonly legacyConfigPath: string;
  private readonly onLogLevelChange: (level: AppLogLevel) => void;
  private readonly listeners = new Set<(change: AppSettingsChange) => void>();

  constructor(dataDir?: string, options: SettingsStoreOptions = {}) {
    // Config is read during bootstrap before any window exists. The default
    // data root is known independently of config; a custom dataDir is then
    // discovered from that bootstrap file and the config moves with it.
    const resolvedDefaultDataDir = dataDir ?? options.defaultDataDir?.() ?? defaultDataDir();
    this.resolveDefaultDataDir = options.defaultDataDir ?? (() => resolvedDefaultDataDir);
    this.legacyConfigPath = options.legacyConfigPath ?? join(safeUserDataDir(), CONFIG_FILENAME);
    this.onLogLevelChange = options.onLogLevelChange ?? ((level) => {
      void import('../logger').then(({ logger }) => logger.setThreshold(level));
    });
    this.path = settingsConfigPath(resolvedDefaultDataDir);
    this.bootstrapPath = this.path;
    this.cache = this.load();
  }

  private load(): PersistedSettings {
    const bootstrapPath = settingsConfigPath(this.resolveDefaultDataDir());
    const fromBootstrap = this.readSettings(bootstrapPath);
    const fromLegacy = this.readSettings(this.legacyConfigPath);
    const configuredDataDir = fromBootstrap?.dataDir?.trim() || fromLegacy?.dataDir?.trim();
    const targetPath = configuredDataDir
      ? settingsConfigPath(configuredDataDir)
      : bootstrapPath;

    let loaded = this.readSettings(targetPath);
    if (!loaded) loaded = fromBootstrap ?? fromLegacy ?? { ...DEFAULTS };
    this.cache = loaded;

    // `this.path` must point at the destination before persist so observers
    // and later writes immediately use the migrated location.
    this.path = targetPath;
    this.bootstrapPath = bootstrapPath;
    if (!existsSync(targetPath) && (fromBootstrap || fromLegacy)) {
      this.persist();
    }

    if (targetPath !== bootstrapPath && configuredDataDir) {
      this.persistBootstrapPointer(configuredDataDir);
    }

    // Remove the legacy userData source only after the destination is on
    // disk. Keep the default-root pointer: it is how a later launch finds a
    // custom data root. A failed move leaves the old file intact instead.
    if (existsSync(targetPath)) {
      const oldPath = this.legacyConfigPath;
      if (oldPath !== targetPath && existsSync(oldPath)) {
        try {
          unlinkSync(oldPath);
        } catch {
          // Keep using the migrated destination; the stale source is inert.
        }
      }
    }
    return loaded;
  }

  private readSettings(path: string): PersistedSettings | null {
    if (!existsSync(path)) {
      return null;
    }
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8'));
      const merged = { ...DEFAULTS, ...raw };
      merged.autoUpdate = false;
      merged.shellExecutionMode = raw.shellExecutionMode === 'direct' ? 'direct' : 'sandbox';
      merged.sandboxNetworkMode = raw.sandboxNetworkMode === 'outbound' ? 'outbound' : 'offline';
      merged.modelLimits = {};
      if (raw.modelLimits && typeof raw.modelLimits === 'object' && !Array.isArray(raw.modelLimits)) {
        merged.modelLimits = Object.fromEntries(Object.entries(raw.modelLimits).map(([key, value]) => [key, normaliseModelTokenLimits(value as Partial<ModelTokenLimits>)]));
      }
      merged.customProviders = merged.customProviders.map((instance: CustomProviderConfig) => ({ ...instance, ...normaliseModelTokenLimits(instance) }));
      merged.aiWorkspaceDir = typeof raw.aiWorkspaceDir === 'string' ? raw.aiWorkspaceDir : null;
      merged.systemPrompt = typeof raw.systemPrompt === 'string' ? raw.systemPrompt.trim() : '';
      // 旧配置里的脏键要显式删掉 —— `{ ...DEFAULTS, ...raw }` 会把它们原样
      // spread 回来，并在下次 persist 时又写回磁盘。1.x 的工作区覆盖键
      // （旧名）不再被读取，2.0 的工作区目录名固定为 ai-workspace。
      delete (merged as Record<string, unknown>).dshWorkspaceDir;
      // 任务配色已固化为应用样式，不再从 config.json 读取。旧配置里残留的
      // 脏键必须显式删掉：`{ ...DEFAULTS, ...raw }` 会把它们原样 spread 回来，
      // 并在下次 persist 时又写回磁盘。删掉后由下一次保存自然清理干净。
      delete (merged as Record<string, unknown>).taskAppearance;
      delete (merged as Record<string, unknown>).taskAppearanceCustomPresets;
      // 快速捕获已移除，旧配置里的快捷键不再读取或写回。
      delete (merged as Record<string, unknown>).captureHotkey;
      // Reads are global now. Keep the old config keys out of newly written
      // files instead of spreading them back through `{ ...DEFAULTS, ...raw }`.
      delete (merged as Record<string, unknown>).externalFileAccess;
      delete (merged as Record<string, unknown>).externalReadDirs;
      delete (merged as Record<string, unknown>).sandboxReadDirs;
    // 深色主题从未真正落地：设置项只存不生效，主界面始终是浅色。这个开关现在
    // 已经删掉，旧配置里残留的 theme 必须显式删掉 —— `{ ...DEFAULTS, ...raw }`
    // 会把它原样 spread 回来，并在下次 persist 时又写回磁盘。
    delete (merged as Record<string, unknown>).theme;
      // logLevel：损坏字面量 / 缺失字段都回退到 'info'，不让 logger 阈值被脏值卡住。
      merged.logLevel = normaliseLogLevel(raw.logLevel);
      // 应用链接配置可能被用户手改过：逐项校验，坏项直接丢掉而不是
      // 让整个配置文件加载失败。
      merged.linkApplications = normaliseLinkApplications(raw.linkApplications);
      merged.pptTemplatePath =
        typeof raw.pptTemplatePath === 'string' && raw.pptTemplatePath.trim()
          ? raw.pptTemplatePath.trim()
          : null;
      // 标签目录：坏项丢掉，其余保留。旧的 {name,color} 格式自动补 retiredAt。
      // 自动归档：2.0.1 起按分钟配置。旧配置的 archiveAfterDays 换算成分钟
      // 保留用户的原意（1 天 = 1440 分钟）；没有旧键就用新的默认 60 分钟。
      // 旧键随后显式删掉 —— `{ ...DEFAULTS, ...raw }` 会把它 spread 回来，
      // 不删就会一直躺在 config.json 里。
      const legacyArchiveDays = raw.archiveAfterDays;
      if (typeof raw.archiveAfterMinutes === 'number' && Number.isFinite(raw.archiveAfterMinutes)) {
        merged.archiveAfterMinutes = Math.max(0, Math.floor(raw.archiveAfterMinutes));
      } else if (typeof legacyArchiveDays === 'number' && Number.isFinite(legacyArchiveDays)) {
        merged.archiveAfterMinutes = Math.max(0, Math.floor(legacyArchiveDays)) * 1440;
      }
      delete (merged as Record<string, unknown>).archiveAfterDays;
      merged.tags = normaliseTagCatalog(raw.tags);
      merged.aiEnterAction = raw.aiEnterAction === 'steer' ? 'steer' : 'queue';
      merged.compactWindow = normaliseCompactPreferences(raw.compactWindow);
      try {
        Object.assign(merged, validateFileAccessPatch(raw));
      } catch {
        merged.sandboxWriteDirs = [];
        merged.skillDirs = [];
      }
      return merged;
    } catch {
      return null;
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.cache, null, 2), 'utf8');
    const change: AppSettingsChange = {
      dataDir: this.getDataDir(),
      aiWorkspaceDir: this.getAIWorkspaceDir(),
      logLevel: this.cache.logLevel,
    };
    for (const listener of this.listeners) {
      try {
        listener(change);
      } catch {
        // A settings observer cannot roll back a successful disk write.
      }
    }
  }

  private persistBootstrapPointer(dataDir: string): void {
    mkdirSync(dirname(this.bootstrapPath), { recursive: true });
    writeFileSync(this.bootstrapPath, JSON.stringify({ dataDir }, null, 2), 'utf8');
  }

  get(): PersistedSettings {
    return { ...this.cache, autoUpdate: false };
  }

  /** 已配置的应用链接（应用 + 模板 + 置顶/最近使用）。
   *
   *  返回的是副本 —— 外部改了返回的模板名，不该顺手改掉已保存的定义
   *  （否则「模板变了 → 版本递增」就再也检测不到了）。 */
  getLinkApplications(): LinkAppEntry[] {
    return this.cache.linkApplications.map(cloneLinkApp);
  }

  /** 整体替换应用链接配置。调用方（LinkAppStore）负责合并语义。 */
  setLinkApplications(apps: LinkAppEntry[]): void {
    this.cache = { ...this.cache, linkApplications: apps.map(cloneLinkApp) };
    this.persist();
  }

  /** 标签目录（名称 + 颜色 + 停用状态）。返回副本 —— 调用方改了返回的
   *  数组不该顺手改掉已保存的目录。 */
  getTagCatalog(): TagCatalogEntry[] {
    return this.cache.tags.map((entry) => ({ ...entry }));
  }

  /** 整体替换标签目录。只有标签服务（TagService）能改它 —— 渲染端走
   *  tag.* 通道，不走 settings.set。 */
  setTagCatalog(entries: TagCatalogEntry[]): void {
    this.cache = { ...this.cache, tags: entries.map((entry) => ({ ...entry })) };
    this.persist();
  }

  /** 活动数据目录下的配置文件绝对路径。备份要把这份配置一起带走 ——
   *  应用链接配置、标签目录等用户配置都住在里面，不在数据库里。 */
  getConfigPath(): string {
    return this.path;
  }

  /** Resolved data directory (absolute). Falls back to the default location. */
  getDataDir(): string {
    return this.cache.dataDir && this.cache.dataDir.trim()
      ? this.cache.dataDir
      : this.resolveDefaultDataDir();
  }

  subscribe(listener: (change: AppSettingsChange) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.listeners.clear();
  }

  /** Public-facing settings with API key redacted. */
  getAIWorkspaceDir(): string {
    const dataDir = this.getDataDir(), configured = this.cache.aiWorkspaceDir;
    const previous = this.workspaceAssociation;
    if (previous?.dataDir === dataDir && previous.configured === configured) return previous.path;
    const path = ensureAIWorkspace(dataDir, configured);
    this.workspaceAssociation = { dataDir, configured, path };
    return path;
  }

  /** Public-facing settings with API key redacted. */
  publicView() {
    const v = this.cache;
    const activeCustom = v.customProviders.find((c) => c.id === v.customProviderId) ?? v.customProviders[0];
    // `connected` means the selected provider is configured enough to accept
    // a request; network reachability is reported separately by ai.health.
    // Ollama is intentionally keyless, while a custom endpoint may also be a
    // keyless local service, so its base URL + model are the useful signal.
    const connected = v.provider === 'ollama'
      ? true
      : v.provider === 'shim'
        ? false
        : v.provider === 'custom'
          ? Boolean(activeCustom?.baseUrl.trim() && activeCustom.model.trim())
          : Boolean(v.apiKey);
    return {
      calendarDays: v.calendarDays ?? {},
      provider: v.provider,
      shellExecutionMode: v.shellExecutionMode,
      apiKeyRedacted: v.apiKey
        ? `${v.apiKey.slice(0, 4)}${'*'.repeat(Math.max(v.apiKey.length - 8, 0))}${v.apiKey.slice(-4)}`
        : '',
      model: v.model,
      modelLimits: { ...v.modelLimits },
      streaming: v.streaming,
      connected,
      lastHeartbeatAt: v.lastHeartbeatAt,
      monthlyCostUsd: v.monthlyCostUsd,
      dataDir: this.getDataDir(),
      customProviders: v.customProviders.map((c) => ({
        id: c.id,
        name: c.name,
        protocol: c.protocol,
        baseUrl: c.baseUrl,
        apiKeyRedacted: c.apiKey
          ? `${c.apiKey.slice(0, 4)}${'*'.repeat(Math.max(c.apiKey.length - 8, 0))}${c.apiKey.slice(-4)}`
          : '',
        model: c.model,
        ...normaliseModelTokenLimits(c),
        // 渲染端要回显这个勾选状态，缺失就当 false（旧配置即纯文本模型）。
        supportsImageInput: c.supportsImageInput === true,
      })),
      customProviderId: v.customProviderId,
      systemPrompt: v.systemPrompt,
      userAgent: v.userAgent,
      archiveAfterMinutes: v.archiveAfterMinutes,
      // 渲染端不消费这个字段（标签走 tag.* 通道），但保留旧形状（没有
      // retiredAt），免得老调用方读到不认识的字段。
      tags: v.tags.map((entry) => ({ name: entry.name, color: entry.color })),
      pptTemplatePath: v.pptTemplatePath,
      pptTemplateName: v.pptTemplatePath ? basename(v.pptTemplatePath) : null,
      dailyPlanReminderTime: v.dailyPlanReminderTime,
      dailyPlanReminderEnabled: v.dailyPlanReminderEnabled,
      lastPlanGuideDate: v.lastPlanGuideDate,
      snoozePlanGuideUntil: v.snoozePlanGuideUntil,
      // 透传 logger 阈值给渲染端。SettingsModal 把它接成 GeneralPane 的下拉。
      logLevel: v.logLevel,
      // SEC-01 — always return the full state (enabled + token) so the
      // renderer can show "regenerate / copy" affordances even when the
      // bridge is currently disabled. The token is NOT an API key — its
      // sole purpose is local capability gating, see bridge.ts.
      sdkBridge: {
        enabled: v.sdkBridge.enabled,
        token: v.sdkBridge.token,
        socketPath: process.platform === 'win32'
          ? '\\\\.\\pipe\\todo-list'
          : '/tmp/todo-list.sock',
      },
      autoUpdate: false,
      maxConversations: v.maxConversations,
      aiGrantedTools: { ...v.aiGrantedTools },
      // 显示解析后的默认路径（dataDir + /ai-workspace），让 settings UI 知道
      // 当前实际生效的位置。`aiWorkspaceDir: null` 的语义是"未覆盖"，
      // 但 UI 不该把 null 展示成"未配置"——它仍有一个默认根。
      aiWorkspaceDir: this.getAIWorkspaceDir(),
      aiEnterAction: v.aiEnterAction,
      sandboxWriteDirs: [...v.sandboxWriteDirs],
      sandboxNetworkMode: v.sandboxNetworkMode,
      skillDirs: [...v.skillDirs],
      standardSkillDir: standardSkillRoot(),
    };
  }

  /**
   * Replace the custom-providers list from a writable input. For entries that
   * omit `apiKey` (the renderer never re-types keys it isn't editing), the
   * previously stored key is preserved. Entries whose id no longer appears in
   * the input are dropped. If the active id is dropped, it is cleared.
   */
  mergeCustomProviders(input: CustomProviderInput[]): PersistedSettings {
    const prevById = new Map(this.cache.customProviders.map((c) => [c.id, c]));
    const next: CustomProviderConfig[] = input.map((c) => {
      const prev = prevById.get(c.id);
      return {
        id: c.id,
        name: c.name,
        protocol: c.protocol,
        baseUrl: c.baseUrl,
        apiKey: c.apiKey && c.apiKey.length > 0 ? c.apiKey : prev?.apiKey ?? '',
        model: c.model,
        ...resolveModelTokenLimits({
          contextWindow: c.contextWindow === undefined ? (prev?.model === c.model ? prev.contextWindow : undefined) : c.contextWindow,
          maxTokens: c.maxTokens === undefined ? (prev?.model === c.model ? prev.maxTokens : undefined) : c.maxTokens,
        }),
        // 视觉能力是**模型**的属性，不是实例的属性。同一个实例换模型
        // （gpt-4o → gpt-3.5-turbo）时把旧勾选继承下去，等于把图片发给
        // 纯文本模型换 400。所以 model 一变就重置为 false，让用户对新模型
        // 重新如实声明 —— fail-closed 比静默继承安全。
        // 注意 `prev === undefined`（新建实例）不算「变了」：没有旧模型可比，
        // 这时应当尊重用户这次提交的声明，否则新建即丢勾选。
        // 旧配置没有这个字段，落成 false，与改动前行为一致。
        supportsImageInput:
          (prev === undefined || c.model === prev.model) && c.supportsImageInput === true,
      };
    });
    this.patch({ customProviders: next });
    const ids = new Set(next.map((c) => c.id));
    if (this.cache.customProviderId && !ids.has(this.cache.customProviderId)) {
      this.patch({ customProviderId: null });
    }
    return this.cache;
  }

  patch(patch: Partial<PersistedSettings>): PersistedSettings {
    // 标签目录是标签服务的地盘：渲染端的 settings.set 不允许改它，
    // 否则一次普通设置保存就能把整个目录冲掉。
    delete (patch as { tags?: unknown }).tags;
    // Retired read-policy keys must not survive a write through an older
    // caller or a hand-crafted IPC payload.
    delete (patch as Record<string, unknown>).externalFileAccess;
    delete (patch as Record<string, unknown>).externalReadDirs;
    delete (patch as Record<string, unknown>).sandboxReadDirs;
    if (patch.shellExecutionMode !== undefined) validateShellExecutionMode(patch.shellExecutionMode);
    if (patch.sandboxNetworkMode !== undefined && patch.sandboxNetworkMode !== 'offline' && patch.sandboxNetworkMode !== 'outbound') {
      throw new Error('沙箱网络策略无效');
    }
    if (patch.modelLimits !== undefined) patch = { ...patch, modelLimits: validateModelLimitsMap(patch.modelLimits) };
    if (patch.customProviders !== undefined) patch = { ...patch, customProviders: patch.customProviders.map(instance => ({ ...instance, ...resolveModelTokenLimits(instance) })) };
    if (patch.aiEnterAction !== undefined && patch.aiEnterAction !== 'queue' && patch.aiEnterAction !== 'steer') throw new Error('消息发送快捷键无效');
    if (patch.systemPrompt !== undefined && typeof patch.systemPrompt !== 'string') {
      throw new Error('系统提示词必须是文本');
    }
    if (patch.systemPrompt !== undefined) patch = { ...patch, systemPrompt: patch.systemPrompt.trim() };
    patch = { ...patch, ...validateFileAccessPatch(patch) };
    const next: PersistedSettings = { ...this.cache, ...patch };
    next.autoUpdate = false;
    next.compactWindow = normaliseCompactPreferences(next.compactWindow);
    // Never let streaming default override true if patch omits it
    if (patch.streaming === undefined && DEFAULTS.streaming) next.streaming = DEFAULTS.streaming;
    // logLevel：渲染端可能发来非法字面量（IPC 边界外），归一化后再写。
    next.logLevel = normaliseLogLevel(next.logLevel);
    const previousLogLevel = this.cache.logLevel;
    const previousDataDir = this.getDataDir();
    const previousPath = this.path;
    this.cache = next;
    const nextDataDir = this.getDataDir();
    if (nextDataDir !== previousDataDir) {
      // A restart could not discover the old data root after this change, so
      // the config must move while the current process still knows both paths.
      this.path = settingsConfigPath(nextDataDir);
    }
    this.persist();
    if (this.path !== this.bootstrapPath) {
      this.persistBootstrapPointer(this.getDataDir());
    }
    if (this.path !== previousPath && previousPath !== this.bootstrapPath && existsSync(previousPath)) {
      try {
        unlinkSync(previousPath);
      } catch {
        // The new destination is authoritative even if the old file lingers.
      }
    }
    if (next.logLevel !== previousLogLevel) {
      this.onLogLevelChange(next.logLevel);
    }
    return this.cache;
  }

  recordHeartbeat(): void {
    this.cache.lastHeartbeatAt = Date.now();
    this.persist();
  }

  addCost(usd: number): void {
    this.cache.monthlyCostUsd = (this.cache.monthlyCostUsd ?? 0) + usd;
    this.persist();
  }

  /** SEC-01 — toggle the bridge. Enabling auto-generates a token if none
   *  exists. Returns the (possibly new) token so callers can display it
   *  once for the user to copy. */
  setSdkBridgeEnabled(enabled: boolean): string | null {
    const next = { ...this.cache.sdkBridge, enabled };
    if (enabled && !next.token) {
      next.token = generateSdkToken();
    }
    this.cache = { ...this.cache, sdkBridge: next };
    this.persist();
    return next.token;
  }

  /** SEC-01 — rotate the bridge token. Disables the bridge until the user
   *  re-enables it (rotation alone is rarely the right answer; usually the
   *  user also wants to invalidate outstanding clients). */
  rotateSdkBridgeToken(): string {
    const token = generateSdkToken();
    this.cache = { ...this.cache, sdkBridge: { enabled: false, token } };
    this.persist();
    return token;
  }
}

/** 32 random bytes → base64url. Sufficient for a local-only capability
 *  token — this is NOT a cryptographic authentication of remote parties
 *  (the socket / pipe is local). */
function generateSdkToken(): string {
  return randomBytes(32).toString('base64url');
}
