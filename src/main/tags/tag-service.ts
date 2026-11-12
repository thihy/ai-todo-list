// 标签服务 —— 目录（名称 + 颜色 + 停用状态）与任务↔标签关联。
//
// v35 之前：目录在 SQLite 的 `tag_catalog` 表，关联在 `tags` 表，两张表都
// 由 TagRepo 读写。之后：
//
//   - 目录搬进配置文件（config.json）。它是「用户配置」，跟应用链接配置一样，
//     不属于任务数据。
//   - 关联是**任务数据**，v37 起跟着任务本体住进 todo.json（见 AGENTS.md 的
//     存储契约）—— `tags` 表随之退休。
//
// 对外方法与旧的 TagRepo 完全一致：list / activeCatalog / importEntries /
// ensureFromTagsTable / activateUsedNames / rename / recolor / merge /
// reactivate / previewCleanup / applyCleanup。IPC 与渲染层零改动。
//
// 一致性：目录在配置文件里，关联在任务文件里，两边没法同处一个事务。做法是
// 「先写目录，再改关联；改关联失败就把目录写回去」。目录写失败会在改关联之前
// 抛出，所以不会出现「关联改了、目录没改」的半截状态。

import type { TaskMetaStore } from '../files/task-meta';
import type { ULID } from '../../shared/todo-types';
import type {
  CleanupActions,
  CleanupApplyResult,
  CleanupPreview,
  CleanupPreviewSimilar,
  CleanupPreviewUnused,
  CleanupSkippedEntry,
} from '../../shared/ipc-schema';
import type { LegacyTagCatalogRow } from '../db/tag-legacy';
import type { SettingsStore } from '../settings/store';

/** 目录里的一条（还没有用量统计）。 */
export interface TagCatalogRow {
  name: string;
  color: string;
  /** Epoch ms；null = 活跃。 */
  retiredAt: number | null;
}

/** 目录里的一条 + 用量统计。 */
export interface TagCatalogEntryWithCounts extends TagCatalogRow {
  activeCount: number;
  historicalCount: number;
}

/** 新标签的默认颜色（与旧 tag_catalog 的兜底色一致）。 */
const DEFAULT_COLOR = '#6B7280';

/**
 * 「有效任务」判定 —— 与 TodoRepo.list / 筛选口径一致：
 * 未删除且未归档。
 */
/**
 * 「有效任务」判定 —— 与仓储的 list / 筛选口径一致：
 * 未删除且未归档。
 */
function isValidTask(meta: { deletedAt: number | null; archivedAt: number | null }): boolean {
  return meta.deletedAt === null && meta.archivedAt === null;
}

export class TagService {
  constructor(
    private readonly settings: SettingsStore,
    /**
     * 任务状态存储。v37 起任务↔标签的关联住在每个任务的
     * todo.json 里（以前是 `tags` 表）。用量统计也从这里算。
     */
    private readonly store: TaskMetaStore,
  ) {}

  // ----- 目录读写（配置文件） -----

  private catalog(): TagCatalogRow[] {
    return this.settings.getTagCatalog();
  }

  private writeCatalog(entries: TagCatalogRow[]): void {
    this.settings.setTagCatalog(entries);
  }

  /** 全部目录条目，带用量统计。activeOnly=true 时只给活跃的（管理列表用）。 */
  list(opts?: { activeOnly?: boolean }): TagCatalogEntryWithCounts[] {
    const rows = opts?.activeOnly
      ? this.catalog().filter((entry) => entry.retiredAt === null)
      : this.catalog();
    return rows
      .map((entry) => {
        const counts = this.countFor(entry.name);
        return { ...entry, ...counts };
      })
      .sort(
        (a, b) =>
          b.activeCount - a.activeCount ||
          a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
      );
  }

  /** 活跃目录的一次性读取 —— TagInput 的候选列表用。 */
  activeCatalog(): TagCatalogRow[] {
    return this.catalog()
      .filter((entry) => entry.retiredAt === null)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }

  /**
   * 幂等导入：已存在的名字保留原来的颜色和停用状态（用户明确停用过的标签
   * 不该因为一次导入又活过来），新名字按给定颜色插入。
   */
  importEntries(entries: { name: string; color: string }[]): { added: number } {
    const catalog = this.catalog();
    const known = new Set(catalog.map((entry) => entry.name));
    let added = 0;
    for (const raw of entries) {
      const name = raw.name.trim();
      if (!name || known.has(name)) continue;
      known.add(name);
      catalog.push({ name, color: raw.color || DEFAULT_COLOR, retiredAt: null });
      added += 1;
    }
    if (added) this.writeCatalog(catalog);
    return { added };
  }

  /**
   * 任务上用到的每个名字都要在目录里（AI 工具随手起的标签也算）。
   * 返回新加的名字，供调用方提示「标签已创建」。
   */
  ensureFromTagsTable(): string[] {
    const found = new Set<string>();
    for (const meta of this.store.all()) {
      for (const tag of meta.tags) {
        const name = tag.trim();
        if (name) found.add(name);
      }
    }
    if (!found.size) return [];
    const catalog = this.catalog();
    const known = new Set(catalog.map((entry) => entry.name));
    const added: string[] = [];
    for (const name of found) {
      if (known.has(name)) continue;
      known.add(name);
      catalog.push({ name, color: DEFAULT_COLOR, retiredAt: null });
      added.push(name);
    }
    if (added.length) this.writeCatalog(catalog);
    return added;
  }

  /**
   * 目录自愈：标签又被用上了就把停用状态清掉。写路径（新建 / 更新任务）
   * 都会调它，这样 AI 建的任务不会留下一堆「看不见的标签」。
   */
  activateUsedNames(names: readonly string[]): void {
    if (!names.length) return;
    const catalog = this.catalog();
    const byName = new Map(catalog.map((entry) => [entry.name, entry]));
    let changed = false;
    for (const raw of names) {
      const name = raw.trim();
      if (!name) continue;
      const entry = byName.get(name);
      if (!entry) {
        catalog.push({ name, color: DEFAULT_COLOR, retiredAt: null });
        byName.set(name, catalog[catalog.length - 1]!);
        changed = true;
      } else if (entry.retiredAt !== null) {
        entry.retiredAt = null;
        changed = true;
      }
    }
    if (changed) this.writeCatalog(catalog);
  }

  /**
   * 重命名：只改有效任务的关联，历史任务保留旧名字 —— 用户随时能看到
   * 「这个任务当初标的是 X，后来 X 改名成 Y」。
   */
  rename(oldName: string, newName: string): void {
    const old = oldName.trim();
    const next = newName.trim();
    if (!old || !next) throw new Error('标签名称不能为空');
    if (old === next) return;

    const snapshot = this.catalog();
    if (snapshot.some((entry) => entry.name === next)) {
      throw new Error(`目标名称「${next}」已存在，请改用合并或先清理该名称`);
    }
    const moved = snapshot.find((entry) => entry.name === old);
    const nextCatalog = moved
      ? snapshot.map((entry) =>
          entry.name === old
            ? { ...entry, name: next }
            : entry,
        )
      : snapshot;

    this.writeCatalog(nextCatalog);
    try {
      // 只改有效任务的关联，历史任务保留旧名字。
      const now = Date.now();
      for (const meta of this.store.all()) {
        if (!isValidTask(meta)) continue;
        if (!meta.tags.includes(old)) continue;
        this.store.update(meta.id, (state) => {
          state.tags = state.tags.map((tag) => (tag === old ? next : tag));
          state.updatedAt = now;
        });
      }
    } catch (err) {
      // 文件这一侧没改成，把目录写回去 —— 不能留下半截状态。
      this.writeCatalog(snapshot);
      throw err;
    }
  }

  /** 改颜色，不碰任务关联，也不改任务时间戳。 */
  recolor(name: string, color: string): void {
    const normalizedName = name.trim();
    const normalizedColor = color.trim().toLowerCase();
    if (!normalizedName) throw new Error('标签名称不能为空');
    if (!/^#[0-9a-f]{6}$/.test(normalizedColor)) throw new Error('标签颜色格式无效');
    const catalog = this.catalog();
    const entry = catalog.find((item) => item.name === normalizedName);
    if (!entry) throw new Error(`标签「${normalizedName}」不存在`);
    entry.color = normalizedColor;
    this.writeCatalog(catalog);
  }

  /**
   * 合并：把 sourceNames 的有效任务关联搬到 targetName。
   * 历史任务保留原关联（跟重命名一个口径）。
   *
   * 返回受影响的任务 id，供上层刷新投影。
   */
  merge(
    sourceNames: readonly string[],
    targetName: string,
    opts?: { newColor?: string },
  ): { affectedTodoIds: ULID[] } {
    const target = targetName.trim();
    if (!target) throw new Error('目标标签不能为空');
    const sources = sourceNames.map((s) => s.trim()).filter(Boolean);
    if (sources.includes(target)) {
      // 合到自己身上等于什么都不做 —— 预览界面本该先把这种项滤掉。
      return { affectedTodoIds: [] };
    }

    const snapshot = this.catalog();
    const now = Date.now();
    const nextCatalog = snapshot.map((entry) => ({ ...entry }));

    // 1. 目标条目：不存在就建（颜色优先用调用方给的，其次用源标签的颜色）。
    let targetEntry = nextCatalog.find((entry) => entry.name === target);
    if (!targetEntry) {
      const color =
        opts?.newColor ||
        sources
          .map((s) => nextCatalog.find((entry) => entry.name === s)?.color)
          .find((c): c is string => Boolean(c)) ||
        DEFAULT_COLOR;
      targetEntry = { name: target, color, retiredAt: null };
      nextCatalog.push(targetEntry);
    } else if (targetEntry.retiredAt !== null) {
      // 目标被停用过 —— 用户明确要合并进来，它就重新变成活跃的。
      targetEntry.retiredAt = null;
    }

    // 2. 源标签的有效关联会被全部搬走 → 源标签的有效用量归零 → 停用。
    //    已经停用过的源标签保留原来的停用时间戳。
    for (const source of sources) {
      const entry = nextCatalog.find((item) => item.name === source);
      if (entry && entry.retiredAt === null) entry.retiredAt = now;
    }

    this.writeCatalog(nextCatalog);

    let affectedTodoIds: ULID[] = [];
    try {
      const affected = new Set<string>();
      for (const meta of this.store.all()) {
        if (!isValidTask(meta)) continue;
        if (!sources.some((source) => meta.tags.includes(source))) continue;
        affected.add(meta.id);
      }
      for (const todoId of affected) {
        this.store.update(todoId, (state) => {
          const kept = state.tags.filter((tag) => !sources.includes(tag));
          state.tags = kept.includes(target) ? kept : [...kept, target];
          state.updatedAt = now;
        });
      }
      affectedTodoIds = Array.from(affected);
    } catch (err) {
      this.writeCatalog(snapshot);
      throw err;
    }
    return { affectedTodoIds };
  }

  /** 重新启用一个停用过的标签。没有就什么都不做。 */
  reactivate(name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    const catalog = this.catalog();
    const entry = catalog.find((item) => item.name === trimmed);
    if (!entry || entry.retiredAt === null) return;
    entry.retiredAt = null;
    this.writeCatalog(catalog);
  }

  /**
   * 「扫一遍会怎样」的预览 —— 只读，不改任何东西。
   *
   *   - unused：活跃但没有任何有效任务在用的标签。
   *   - similar：折叠空白 + 忽略大小写后同名的标签组（只是建议，用户自己定）。
   */
  previewCleanup(): CleanupPreview {
    const catalog = this.catalog();
    const unused: CleanupPreviewUnused[] = [];
    for (const entry of catalog) {
      if (entry.retiredAt !== null) continue;
      if (this.hasValidUsage(entry.name)) continue;
      unused.push({ name: entry.name, historicalCount: this.historicalCount(entry.name) });
    }
    unused.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    const byKey = new Map<string, CleanupPreviewSimilar[]>();
    for (const entry of catalog) {
      if (entry.retiredAt !== null) continue;
      const key = candidateKey(entry.name);
      const arr = byKey.get(key) ?? [];
      arr.push({ name: entry.name, activeCount: this.countFor(entry.name).activeCount });
      byKey.set(key, arr);
    }
    const similar: CleanupPreview['similar'] = [];
    for (const [key, members] of byKey) {
      if (members.length < 2) continue;
      // 建议用得最多的那个当合并目标 —— 只是建议，界面上可以改。
      const target = [...members].sort((a, b) => b.activeCount - a.activeCount)[0]!;
      similar.push({ key, target: target.name, members });
    }
    return { unused, similar };
  }

  /**
   * 应用用户勾选过的清理动作。
   *
   * retire：只有在预览之后没有有效任务再用到这个名字时才会真的停用，
   * 否则记成 skipped（预览过期了）。
   * merges：逐个应用，单个失败不影响其它。
   */
  applyCleanup(actions: CleanupActions): CleanupApplyResult {
    const retire = actions.retire ?? [];
    const merges = actions.merges ?? [];
    const affected = new Set<string>();
    const skipped: CleanupSkippedEntry[] = [];
    const now = Date.now();

    const snapshot = this.catalog();
    const nextCatalog = snapshot.map((entry) => ({ ...entry }));
    for (const name of retire) {
      if (this.hasValidUsage(name)) {
        skipped.push({ name, reason: 'stale_preview_has_valid_tasks' });
        continue;
      }
      const entry = nextCatalog.find((item) => item.name === name);
      if (entry && entry.retiredAt === null) entry.retiredAt = now;
    }
    try {
      this.writeCatalog(nextCatalog);
    } catch (err) {
      throw new CleanupError(
        `清理失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }

    for (const m of merges) {
      const sources = m.sources.map((s) => s.trim()).filter(Boolean);
      const target = m.target.trim();
      if (!target || sources.length === 0) continue;
      if (sources.includes(target)) {
        skipped.push({ name: target, reason: 'merge_into_self' });
        continue;
      }
      try {
        const result = this.merge(sources, target);
        for (const id of result.affectedTodoIds) affected.add(id);
      } catch (err) {
        skipped.push({
          name: target,
          reason: err instanceof Error ? err.message : 'unknown',
        });
      }
    }
    return { affectedTodoIds: Array.from(affected), skipped };
  }

  // ----- 用量统计（任务文件） -----

  /** 一个标签的有效 / 历史任务数。 */
  private countFor(name: string): { activeCount: number; historicalCount: number } {
    let activeCount = 0;
    let historicalCount = 0;
    for (const meta of this.store.all()) {
      if (!meta.tags.includes(name)) continue;
      if (isValidTask(meta)) activeCount += 1;
      else historicalCount += 1;
    }
    return { activeCount, historicalCount };
  }

  /** 有没有有效任务在用这个标签。 */
  private hasValidUsage(name: string): boolean {
    return this.store
      .all()
      .some((meta) => meta.tags.includes(name) && isValidTask(meta));
  }

  /** 历史（已删除 / 已归档）任务里还有多少带着这个标签。 */
  private historicalCount(name: string): number {
    return this.store
      .all()
      .filter((meta) => meta.tags.includes(name) && !isValidTask(meta)).length;
  }
}

export class CleanupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CleanupError';
  }
}

/**
 * 「相似」的候选键：去空白 + 折叠内部空白 + 忽略大小写。
 * 包含关系（「工作」vs「工作总结」）**不**算相似 —— 那是两种意思。
 */
function candidateKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * 把旧 `tag_catalog` 表里的目录并进配置文件（v35 迁移的交接）。
 *
 * 幂等：同名以旧表为准（v17 起表才是权威源），只在配置里出现的名字保留。
 * 返回新并入的条目数。
 */
export function importLegacyTagCatalog(
  settings: SettingsStore,
  rows: LegacyTagCatalogRow[],
): number {
  const existing = settings.getTagCatalog();
  const byName = new Map(existing.map((entry) => [entry.name, entry]));
  let added = 0;
  for (const row of rows) {
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    if (!name) continue;
    const color =
      typeof row.color === 'string' && row.color.trim() ? row.color.trim() : DEFAULT_COLOR;
    const retiredAt =
      typeof row.retired_at === 'number' && Number.isFinite(row.retired_at)
        ? row.retired_at
        : null;
    const current = byName.get(name);
    if (current) {
      current.color = color;
      current.retiredAt = retiredAt;
      continue;
    }
    const entry = { name, color, retiredAt };
    byName.set(name, entry);
    existing.push(entry);
    added += 1;
  }
  if (!existing.length) return 0;
  settings.setTagCatalog(existing);
  return added;
}
