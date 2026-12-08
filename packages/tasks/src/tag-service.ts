import type {
  CleanupActions,
  CleanupApplyResult,
  CleanupPreview,
  CleanupPreviewSimilar,
  CleanupPreviewUnused,
  CleanupSkippedEntry,
  TagCatalogEntry as TaskTagCatalogEntry,
  TagCatalogEntryWithCounts as ContractTagCatalogEntryWithCounts,
  TagCatalogSettings,
  ULID,
} from '@ai-todo/contracts';
import type { TaskMeta, TaskMetaStore } from './task-meta.js';

export type TagCatalogRow = TaskTagCatalogEntry;
export type TagCatalogEntryWithCounts = ContractTagCatalogEntryWithCounts;

const DEFAULT_COLOR = '#6B7280';

function isValidTask(
  meta: Pick<TaskMeta, 'deletedAt' | 'archivedAt'>,
): boolean {
  return meta.deletedAt === null && meta.archivedAt === null;
}

export class TagService {
  constructor(
    private readonly settings: TagCatalogSettings,
    private readonly store: TaskMetaStore,
  ) {}

  private catalog(): TagCatalogRow[] {
    return this.settings.getTagCatalog();
  }

  private writeCatalog(entries: TagCatalogRow[]): void {
    this.settings.setTagCatalog(entries);
  }

  list(opts?: { activeOnly?: boolean }): TagCatalogEntryWithCounts[] {
    const rows = opts?.activeOnly
      ? this.catalog().filter((entry) => entry.retiredAt === null)
      : this.catalog();
    return rows
      .map((entry) => ({ ...entry, ...this.countFor(entry.name) }))
      .sort(
        (a, b) =>
          b.activeCount - a.activeCount ||
          a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
      );
  }

  activeCatalog(): TagCatalogRow[] {
    return this.catalog()
      .filter((entry) => entry.retiredAt === null)
      .sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
      );
  }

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
          entry.name === old ? { ...entry, name: next } : entry,
        )
      : snapshot;

    this.writeCatalog(nextCatalog);
    try {
      const now = Date.now();
      for (const meta of this.store.all()) {
        if (!isValidTask(meta) || !meta.tags.includes(old)) continue;
        this.store.update(meta.id, (state) => {
          state.tags = state.tags.map((tag) => (tag === old ? next : tag));
          state.updatedAt = now;
        });
      }
    } catch (error) {
      this.writeCatalog(snapshot);
      throw error;
    }
  }

  create(name: string, color: string): void {
    const trimmed = name.trim();
    const hex = color.trim().toLowerCase();
    if (!trimmed) throw new Error('标签名称不能为空');
    if (!/^#[0-9a-f]{6}$/.test(hex)) throw new Error('标签颜色格式无效');
    const catalog = this.catalog();
    if (catalog.some(entry => entry.name === trimmed)) throw new Error('该标签已存在');
    this.writeCatalog([...catalog, { name: trimmed, color: hex, retiredAt: null }]);
  }

  recolor(name: string, color: string): void {
    const normalizedName = name.trim();
    const normalizedColor = color.trim().toLowerCase();
    if (!normalizedName) throw new Error('标签名称不能为空');
    if (!/^#[0-9a-f]{6}$/.test(normalizedColor)) {
      throw new Error('标签颜色格式无效');
    }
    const catalog = this.catalog();
    const entry = catalog.find((item) => item.name === normalizedName);
    if (!entry) throw new Error(`标签「${normalizedName}」不存在`);
    entry.color = normalizedColor;
    this.writeCatalog(catalog);
  }

  merge(
    sourceNames: readonly string[],
    targetName: string,
    opts?: { newColor?: string },
  ): { affectedTodoIds: ULID[] } {
    const target = targetName.trim();
    if (!target) throw new Error('目标标签不能为空');
    const sources = sourceNames.map((source) => source.trim()).filter(Boolean);
    if (sources.includes(target)) return { affectedTodoIds: [] };

    const snapshot = this.catalog();
    const now = Date.now();
    const nextCatalog = snapshot.map((entry) => ({ ...entry }));

    let targetEntry = nextCatalog.find((entry) => entry.name === target);
    if (!targetEntry) {
      const color =
        opts?.newColor ||
        sources
          .map((source) => nextCatalog.find((entry) => entry.name === source)?.color)
          .find((entry): entry is string => Boolean(entry)) ||
        DEFAULT_COLOR;
      targetEntry = { name: target, color, retiredAt: null };
      nextCatalog.push(targetEntry);
    } else if (targetEntry.retiredAt !== null) {
      targetEntry.retiredAt = null;
    }

    for (const source of sources) {
      const entry = nextCatalog.find((item) => item.name === source);
      if (entry && entry.retiredAt === null) entry.retiredAt = now;
    }

    this.writeCatalog(nextCatalog);

    let affectedTodoIds: ULID[];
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
    } catch (error) {
      this.writeCatalog(snapshot);
      throw error;
    }
    return { affectedTodoIds };
  }

  reactivate(name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    const catalog = this.catalog();
    const entry = catalog.find((item) => item.name === trimmed);
    if (!entry || entry.retiredAt === null) return;
    entry.retiredAt = null;
    this.writeCatalog(catalog);
  }

  previewCleanup(): CleanupPreview {
    const catalog = this.catalog();
    const unused: CleanupPreviewUnused[] = [];
    for (const entry of catalog) {
      if (entry.retiredAt !== null || this.hasValidUsage(entry.name)) continue;
      unused.push({
        name: entry.name,
        historicalCount: this.historicalCount(entry.name),
      });
    }
    unused.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    );

    const byKey = new Map<string, CleanupPreviewSimilar[]>();
    for (const entry of catalog) {
      if (entry.retiredAt !== null) continue;
      const key = candidateKey(entry.name);
      const group = byKey.get(key) ?? [];
      group.push({
        name: entry.name,
        activeCount: this.countFor(entry.name).activeCount,
      });
      byKey.set(key, group);
    }
    const similar: CleanupPreview['similar'] = [];
    for (const [key, members] of byKey) {
      if (members.length < 2) continue;
      const target = [...members].sort(
        (a, b) => b.activeCount - a.activeCount,
      )[0]!;
      similar.push({ key, target: target.name, members });
    }
    return { unused, similar };
  }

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
    } catch (error) {
      throw new CleanupError(
        `清理失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }

    for (const merge of merges) {
      const sources = merge.sources.map((source) => source.trim()).filter(Boolean);
      const target = merge.target.trim();
      if (!target || sources.length === 0) continue;
      if (sources.includes(target)) {
        skipped.push({ name: target, reason: 'merge_into_self' });
        continue;
      }
      try {
        const result = this.merge(sources, target);
        for (const id of result.affectedTodoIds) affected.add(id);
      } catch (error) {
        skipped.push({
          name: target,
          reason: error instanceof Error ? error.message : 'unknown',
        });
      }
    }
    return { affectedTodoIds: Array.from(affected), skipped };
  }

  private countFor(
    name: string,
  ): { activeCount: number; historicalCount: number } {
    let activeCount = 0;
    let historicalCount = 0;
    for (const meta of this.store.all()) {
      if (!meta.tags.includes(name)) continue;
      if (isValidTask(meta)) activeCount += 1;
      else historicalCount += 1;
    }
    return { activeCount, historicalCount };
  }

  private hasValidUsage(name: string): boolean {
    return this.store
      .all()
      .some((meta) => meta.tags.includes(name) && isValidTask(meta));
  }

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

function candidateKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}
