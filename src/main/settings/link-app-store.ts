// 应用链接配置（应用 + 模板定义 + 置顶/最近使用）的存储层。
//
// v34 之前这些数据住在 SQLite 的 `link_applications` 表；现在搬进配置文件
// （config.json）。它们属于「应用配置」而不是任务数据 —— 任务里的链接实例
// 另走 todo.json 路线。
//
// 对外方法与旧的后端完全一致：list / save / import / remove / pin / used /
// snapshot。调用方（IPC、AI 工具、渲染层）零改动，只有「东西存在哪」变了。

import {
  parseLinkApplication,
  validateApplication,
  type AppLinkInput,
  type AppLinkSnapshot,
  type LinkAppEntry,
  type LinkApplication,
} from '../../shared/app-links';
import { newId } from '../ids';
import type { LegacyLinkAppRow } from '../db/link-app-legacy';
import type { SettingsStore } from './store';

export class LinkAppStore {
  constructor(private readonly settings: SettingsStore) {}

  /** 全部已配置的应用，按配置顺序（先配置的在前）。 */
  list(): LinkAppEntry[] {
    return this.settings.getLinkApplications();
  }

  /** 保存一份完整应用配置。模板定义真变了才递增版本号 —— 版本由持久化的
   *  定义决定，渲染端说什么不算。 */
  save(input: unknown): LinkAppEntry {
    const app = validateApplication(input);
    const entries = this.list();
    const old = entries.find((item) => item.id === app.id);
    for (const template of app.templates) {
      const previous = old?.templates.find((item) => item.id === template.id);
      template.version = previous
        ? previous.version +
          (JSON.stringify({ ...previous, version: 0 }) ===
          JSON.stringify({ ...template, version: 0 })
            ? 0
            : 1)
        : 1;
    }
    // 重存配置不动置顶状态和最近使用时间 —— 那是用户的偏好，不是配置的一部分。
    const entry: LinkAppEntry = {
      ...app,
      pinned: old?.pinned ?? false,
      lastUsedAt: old?.lastUsedAt ?? null,
    };
    this.settings.setLinkApplications(
      old ? entries.map((item) => (item.id === app.id ? entry : item)) : [...entries, entry],
    );
    return entry;
  }

  /** 导入一批应用配置：生成全新的应用 ID 与模板 ID，不覆盖已有配置。 */
  import(applications: LinkApplication[]): LinkAppEntry[] {
    return applications.map((input) =>
      this.save({
        ...input,
        id: newId(),
        templates: input.templates.map((template) => ({ ...template, id: newId(), version: 1 })),
      }),
    );
  }

  remove(id: string): void {
    const entries = this.list();
    if (!entries.some((item) => item.id === id)) return;
    this.settings.setLinkApplications(entries.filter((item) => item.id !== id));
  }

  pin(id: string, pinned: boolean): void {
    const entries = this.list();
    if (!entries.some((item) => item.id === id)) return;
    this.settings.setLinkApplications(
      entries.map((item) => (item.id === id ? { ...item, pinned } : item)),
    );
  }

  /** 记一次「最近使用」。 */
  used(id: string): void {
    const entries = this.list();
    if (!entries.some((item) => item.id === id)) return;
    const lastUsedAt = Date.now();
    this.settings.setLinkApplications(
      entries.map((item) => (item.id === id ? { ...item, lastUsedAt } : item)),
    );
  }

  /** 按应用 / 模板 / 参数生成一条应用链接快照。不落库，不打开外部程序。 */
  snapshot(input: AppLinkInput): AppLinkSnapshot {
    const app = this.list().find((item) => item.id === input.appId && item.enabled);
    const template = app?.templates.find((item) => item.id === input.templateId && item.enabled);
    if (!app || !template) throw Error('应用或模板已停用或删除，请重新选择');
    if (
      !input.parameters ||
      typeof input.parameters !== 'object' ||
      Object.values(input.parameters).some((value) => typeof value !== 'string')
    )
      throw Error('参数格式不正确');
    return {
      app: { id: app.id, name: app.name, icon: app.icon, scheme: app.scheme },
      template,
      parameters: { ...input.parameters },
    };
  }
}

/**
 * 把旧 `link_applications` 表里的行并进配置文件（v34 迁移的交接）。
 *
 * 幂等：已存在的应用 ID 跳过，所以「写完配置文件但迁移事务回滚」这种
 * 情况重跑一次不会产生重复配置。
 *
 * 返回新并入的配置条数。
 */
export function importLegacyLinkApps(
  settings: SettingsStore,
  rows: LegacyLinkAppRow[],
): number {
  const existing = settings.getLinkApplications();
  const known = new Set(existing.map((item) => item.id));
  const additions: LinkAppEntry[] = [];
  for (const row of rows) {
    if (known.has(row.id)) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.config_json);
    } catch {
      continue;
    }
    // 先按现行规则校验；老配置若只是「不再满足严格规则」但结构完好，
    // 仍要留下让用户能改 —— 丢配置比留一条待修的配置糟糕得多。
    const app = validateSafely(parsed) ?? parseLinkApplication(parsed);
    if (!app) continue;
    // 应用 ID 以配置自身为准：渲染层和任务里的链接快照引用的都是它，
    // 不是老表的行主键。行主键只用来去重。
    if (known.has(app.id)) continue;
    const entry: LinkAppEntry = {
      ...app,
      pinned: row.pinned === 1,
      lastUsedAt: row.last_used_at ?? null,
    };
    additions.push(entry);
    known.add(entry.id);
    known.add(row.id);
  }
  if (!additions.length) return 0;
  settings.setLinkApplications([...existing, ...additions]);
  return additions.length;
}

/** 校验但不抛异常：老配置里可能有今天不再允许的字段。 */
function validateSafely(input: unknown): LinkApplication | null {
  try {
    return validateApplication(input);
  } catch {
    return null;
  }
}
