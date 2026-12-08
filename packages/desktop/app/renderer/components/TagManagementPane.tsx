// TagManagementPane — DB-backed (v17) tag catalog management.
//
// Surfaces:
//   - Active tab: every catalog row with retired_at = NULL, plus
//     activeCount (valid-task usage) and historicalCount. Search
//     filters by name (case-insensitive substring). Per-row actions:
//     rename / recolour / merge / retire / view-using-tasks.
//   - Retired tab: catalog rows with retired_at IS NOT NULL. Actions:
//     reactivate (clear retired_at) and view-using-tasks.
//   - Cleanup button: opens a modal preview. Two sections:
//        * 未使用标签 — names with zero valid-task usage (active
//          catalog rows only).
//        * 相似标签   — names whose candidate key (trim + collapse
//          whitespace + lowercase) collides; suggested target is the
//          most-used member. The preview is read-only; the user
//          ticks the rows they want and picks the merge targets
//          before applying.
//
// Important data semantics:
//   - "Valid task" = deleted_at IS NULL AND archived_at IS NULL.
//     Done but unarchived tasks count as valid. The stats use the
//     SAME predicate as the rest of the app (TodoRepo.list).
//   - Historical tasks (deleted or archived) are NEVER touched by
//     rename / merge / cleanup. Their tag associations stay intact
//     so the user can always see "this task was tagged X" in their
//     history. Restoring such a task brings the original name back
//     into the active management list automatically (the activate
//     hook on the next write revives a retired catalog row).
//   - The cleanup preview is captured as a snapshot; on apply the
//     server re-validates each action in a single transaction. A
//     tag that picked up valid-task usage between preview and apply
//     is skipped with a stale-preview reason — the renderer must
//     re-fetch the preview if the user wants to retry.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTagList } from '../hooks/useTodoListApi';
import { useToastBus } from './Toast';
import { TagColorPicker } from './TagInput';
import { IconPencil, IconTrash } from './icons';
import type {
  CleanupActions,
  CleanupApplyResult,
  CleanupPreview,
  CleanupPreviewSimilarGroup,
  CleanupPreviewUnused,
  TagCatalogEntry,
} from '../../shared/ipc-schema';

export const TagManagementPane: React.FC = () => {
  const { data: tags, loading, refresh } = useTagList();
  const { data: retired, refresh: refreshRetired } = useTagList({ activeOnly: false });
  const [tab, setTab] = useState<'active' | 'retired'>('active');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState('#6366f1');
  const [saving, setSaving] = useState(false);
  const [createError, setCreateError] = useState('');
  const [editing, setEditing] = useState<{
    originalName: string;
    row: TagCatalogEntry;
    draftName: string;
  } | null>(null);
  const [mergeFrom, setMergeFrom] = useState<{ sources: TagCatalogEntry[]; target: TagCatalogEntry | null } | null>(null);
  const [cleanupPreview, setCleanupPreview] = useState<CleanupPreview | null>(null);
  const [cleanupLoading, setCleanupLoading] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);

  // The retired tab needs the full catalog (activeOnly: false).
  // useTagList's data already includes active rows in its
  // default-config (activeOnly=false returns the union). Filter
  // client-side for tab switching.
  const activeRows = useMemo(
    () => tags.filter((t) => t.retiredAt == null),
    [tags],
  );
  const retiredRows = useMemo(
    () => (retired.length ? retired : tags).filter((t) => t.retiredAt != null),
    [tags, retired],
  );
  const visible = (tab === 'active' ? activeRows : retiredRows).filter((t) =>
    !search.trim() || t.name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  // Cleanup preview: cached, lazily fetched when the modal opens.
  // The user clicks "扫描" to (re)fetch; "应用" sends back the
  // ticked rows + per-group merge target overrides.
  const openCleanup = useCallback(async () => {
    setCleanupLoading(true);
    setCleanupOpen(true);
    try {
      const res = await window.todoList.tag.previewCleanup();
      if (res.ok) setCleanupPreview(res.data);
      else setCleanupPreview({ unused: [], similar: [] });
    } finally {
      setCleanupLoading(false);
    }
  }, []);
  const closeCleanup = useCallback(() => {
    setCleanupOpen(false);
    setCleanupPreview(null);
  }, []);

  return (
    <div className="settings-pane settings-tags-pane">
      <header className="settings-tags__header">
        <div>
          <h3 className="settings-tags__title">标签目录</h3>
        </div>
        <div className="row">
          <button type="button" className="btn-primary" onClick={() => setCreating(true)}>＋ 新建标签</button>
        </div>
      </header>
      {creating && <form className="settings-tags__create" onSubmit={async event => {
        event.preventDefault();
        setSaving(true);
        setCreateError('');
        try {
          const result = await window.todoList.tag.create(name, color);
          if (!result.ok) throw new Error(result.message ?? '创建失败');
          setCreating(false);
          setName('');
          setSearch('');
          setTab('active');
          void refresh();
        } catch (error) {
          setCreateError(error instanceof Error ? error.message : '创建失败');
        } finally {
          setSaving(false);
        }
      }}>
        <input className="input" aria-label="标签名称" placeholder="标签名称" autoFocus required
          value={name} disabled={saving} onChange={event => setName(event.target.value)} />
        <input type="color" aria-label="标签颜色" value={color} disabled={saving} onChange={event => setColor(event.target.value)} />
        <button type="button" className="btn-secondary" disabled={saving} onClick={() => {
          setCreating(false);
          setCreateError('');
        }}>取消</button>
        <button type="submit" className="btn-primary" disabled={saving || !name.trim()}>创建</button>
        {createError && <span role="alert">{createError}</span>}
      </form>}

      <details className="settings-tags__filters">
        <summary>搜索与清理</summary>
      <div className="settings-tags__toolbar">
        <label className="settings-tags__search">
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="m10.5 10.5 3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
          <input
            className="input"
            aria-label="搜索标签名称"
            placeholder="搜索标签名称…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <div className="settings-tags__tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'active'}
            className={`settings-tags__tab${tab === 'active' ? ' is-active' : ''}`}
            onClick={() => setTab('active')}
          >
            活跃 <span className="settings-tags__tab-count">{activeRows.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'retired'}
            className={`settings-tags__tab${tab === 'retired' ? ' is-active' : ''}`}
            onClick={() => setTab('retired')}
          >
            已停用 <span className="settings-tags__tab-count">{retiredRows.length}</span>
          </button>
        </div>
        <button type="button" className="btn-secondary" onClick={openCleanup}>扫描清理</button>
      </div>
      </details>

      <div className="settings-tags">
        <div className="settings-tags__table-heading" aria-hidden="true">
          <span>标签名称</span><span>颜色</span><span>操作</span>
        </div>
        {loading && <div className="settings-tags__empty">正在加载标签…</div>}
        {!loading && visible.length === 0 && (
          <div className="settings-tags__empty">
            <strong>
              {search.trim()
                ? `没有匹配“${search.trim()}”的标签`
                : tab === 'active' ? '还没有标签' : '没有已停用标签'}
            </strong>
            <span>
              {search.trim()
                ? '换一个关键词试试。'
                : tab === 'active'
                  ? '在任务详情中输入 #标签，即可自动加入管理。'
                  : '停用的标签会显示在这里，并可随时恢复。'}
            </span>
          </div>
        )}
        {visible.map((t) => (
          <TagRow
            key={t.name}
            row={t}
            editing={editing}
            onStartEdit={(row) => setEditing({ originalName: row.name, row, draftName: row.name })}
            onDraftChange={(draftName) => setEditing((current) => current ? { ...current, draftName } : null)}
            onCancelEdit={() => setEditing(null)}
            onCommitRename={async (row, newName) => {
              if (newName === row.name) {
                setEditing(null);
                return;
              }
              const res = await window.todoList.tag.rename(row.name, newName);
              if (!res.ok) {
                // The server already surfaces a readable reason
                // (e.g. "目标名称「X」已存在,请改用合并或先清理该名称").
                // We toast so the user sees the failure; the row stays
                // editable so they can try again.
                alert(`重命名失败:${res.message ?? '未知错误'}`);
                return;
              }
              setEditing(null);
            }}
            onRecolor={async (row, color) => {
              const res = await window.todoList.tag.recolor(row.name, color);
              if (!res.ok) alert(`修改颜色失败:${res.message ?? '未知错误'}`);
            }}
            onStartMerge={(row) => setMergeFrom({ sources: [row], target: null })}
            onRetire={async (row) => {
              const ok = window.confirm(
                `停用标签「${row.name}」?\n仅影响管理列表显示,不影响历史任务的标签。`,
              );
              if (!ok) return;
              // Retire is implemented via applyCleanup with a single
              // name — previewCleanup already produces the same list
              // shape; we just re-fetch and filter down.
              const res = await window.todoList.tag.previewCleanup();
              if (!res.ok) return;
              const target = res.data.unused.find((u) => u.name === row.name)
                ?? { name: row.name, historicalCount: row.historicalCount };
              const apply = await window.todoList.tag.applyCleanup({ retire: [target.name] });
              if (!apply.ok) {
                alert(`停用失败:${apply.message ?? '未知错误'}`);
                return;
              }
              void refresh();
              void refreshRetired();
            }}
            onReactivate={async (row) => {
              const res = await window.todoList.tag.reactivate(row.name);
              if (!res.ok) {
                alert(`恢复失败:${res.message ?? '未知错误'}`);
                return;
              }
              void refresh();
              void refreshRetired();
            }}
          />
        ))}
      </div>

      {mergeFrom && (
        <MergeDialog
          initial={mergeFrom}
          allActive={activeRows}
          onClose={() => setMergeFrom(null)}
          onApply={async (sources, target) => {
            const res = await window.todoList.tag.merge(
              sources.map((s) => s.name),
              target.name,
            );
            if (!res.ok) {
              alert(`合并失败:${res.message ?? '未知错误'}`);
              return false;
            }
            setMergeFrom(null);
            void refresh();
            void refreshRetired();
            return true;
          }}
        />
      )}

      {cleanupOpen && (
        <CleanupDialog
          preview={cleanupPreview}
          loading={cleanupLoading}
          onClose={closeCleanup}
          onRefresh={openCleanup}
          onApply={async (actions): Promise<CleanupApplyResult | null> => {
            const res = await window.todoList.tag.applyCleanup(actions);
            if (!res.ok) {
              alert(`清理失败:${res.message ?? '未知错误'}`);
              return null;
            }
            closeCleanup();
            void refresh();
            void refreshRetired();
            return res.data ?? null;
          }}
        />
      )}
    </div>
  );
};

// ----- per-row UI -----

interface TagRowProps {
  row: TagCatalogEntry;
  editing: { originalName: string; row: TagCatalogEntry; draftName: string } | null;
  onStartEdit(row: TagCatalogEntry): void;
  onDraftChange(value: string): void;
  onCancelEdit(): void;
  onCommitRename(row: TagCatalogEntry, newName: string): Promise<void>;
  onRecolor(row: TagCatalogEntry, color: string): Promise<void>;
  onStartMerge(row: TagCatalogEntry): void;
  onRetire(row: TagCatalogEntry): Promise<void>;
  onReactivate(row: TagCatalogEntry): Promise<void>;
}

const MergeIcon: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg
    viewBox="0 0 16 16"
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M3 4h2.3c1 0 1.7.4 2.3 1.2l1.1 1.5c.6.8 1.3 1.2 2.3 1.2H13" />
    <path d="M3 12h2.3c1 0 1.7-.4 2.3-1.2l1.1-1.5c.6-.8 1.3-1.2 2.3-1.2H13" />
    <path d="m11.2 3.8 1.8 2.1-1.8 2.1M11.2 9.9l1.8 2.1-1.8 2.1" />
  </svg>
);

const TagRow: React.FC<TagRowProps> = ({
  row,
  editing,
  onStartEdit,
  onDraftChange,
  onCancelEdit,
  onCommitRename,
  onRecolor,
  onStartMerge,
  onRetire,
  onReactivate,
}) => {
  const isEditing = editing?.originalName === row.name;
  const isRetired = row.retiredAt != null;
  return (
    <div className={`settings-tags__row${isRetired ? ' is-retired' : ''}`}>
      <TagColorPicker
        value={row.color}
        onChange={(color) => void onRecolor(row, color)}
        ariaLabel={`修改标签「${row.name}」的颜色`}
      />
      {isEditing ? (
        <input
          className="input settings-tags__name"
          value={editing!.draftName}
          autoFocus
          onChange={(e) => onDraftChange(e.target.value)}
          onBlur={(e) => void onCommitRename(row, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') onCancelEdit();
          }}
        />
      ) : (
        <span
          className="settings-tags__name"
          title={row.name}
        >
          {row.name}
        </span>
      )}
      <span className="settings-tags__color" title={`有效任务 ${row.activeCount} · 历史任务 ${row.historicalCount}`}>
        <code>{row.color.toUpperCase()}</code>
      </span>
      {!isRetired && (
        <div className="settings-tags__actions">
          <button
            type="button"
            className="settings-tags__action"
            onClick={() => onStartEdit(row)}
            aria-label="重命名"
            title="重命名"
          >
            <IconPencil size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="settings-tags__action"
            onClick={() => onStartMerge(row)}
            aria-label="合并"
            title="合并到其他标签"
          >
            <MergeIcon size={16} />
          </button>
          <button
            type="button"
            className="settings-tags__action settings-tags__action--danger"
            onClick={() => void onRetire(row)}
            aria-label="停用"
            title="停用 — 仅从管理列表隐藏,不影响历史任务"
          >
            <IconTrash size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      {isRetired && (
        <div className="settings-tags__actions">
          <button
            type="button"
            className="settings-tags__action settings-tags__action--restore"
            onClick={() => void onReactivate(row)}
          >
            恢复
          </button>
        </div>
      )}
    </div>
  );
};

// ----- Merge dialog -----

interface MergeDialogProps {
  initial: { sources: TagCatalogEntry[]; target: TagCatalogEntry | null };
  allActive: TagCatalogEntry[];
  onClose(): void;
  onApply(sources: TagCatalogEntry[], target: TagCatalogEntry): Promise<boolean>;
}

const MergeDialog: React.FC<MergeDialogProps> = ({ initial, allActive, onClose, onApply }) => {
  const [sources, setSources] = useState<TagCatalogEntry[]>(initial.sources);
  const [target, setTarget] = useState<TagCatalogEntry | null>(initial.target);
  const candidates = useMemo(
    () => allActive.filter((t) => !sources.some((s) => s.name === t.name)),
    [allActive, sources],
  );
  const totalAffected = sources.reduce((acc, s) => acc + s.activeCount, 0);
  return createPortal(
    <div className="settings-tags-submodal" role="dialog" aria-modal="true" aria-labelledby="merge-tags-title">
      <button className="settings-tags-submodal__backdrop" type="button" onClick={onClose} aria-label="关闭合并标签窗口" />
      <div className="settings-tags-submodal__panel settings-tags-dialog">
        <div className="settings-tags-submodal__header">
          <h3 id="merge-tags-title">合并标签</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <div className="settings-tags-submodal__body">
          <div className="settings-tags-dialog__notice">
            合并仅影响未删除、未归档任务。已删除或已归档任务上的原标签保持不变。
          </div>
          <div className="form-row settings-tags-dialog__field">
            <label>源标签（要合并掉的）</label>
            <div className="settings-tags__chip-row">
              {sources.map((s) => (
                <span key={s.name} className="settings-tags__chip" style={{ background: `color-mix(in srgb, ${s.color} 16%, transparent)`, color: s.color }}>
                  #{s.name}
                  <button type="button" className="settings-tags__chip-remove" onClick={() => setSources((arr) => arr.filter((x) => x.name !== s.name))} aria-label={`移除 ${s.name}`}>×</button>
                </span>
              ))}
            </div>
            <select
              className="input"
              value=""
              onChange={(e) => {
                const name = e.target.value;
                if (!name) return;
                const found = allActive.find((a) => a.name === name);
                if (found && !sources.some((s) => s.name === found.name) && found.name !== target?.name) {
                  setSources((arr) => [...arr, found]);
                }
              }}
            >
              <option value="">添加源标签…</option>
              {candidates.map((c) => (
                <option key={c.name} value={c.name}>{c.name}（{c.activeCount}）</option>
              ))}
            </select>
          </div>
          <div className="form-row settings-tags-dialog__field">
            <label>目标标签（保留）</label>
            <select
              className="input"
              value={target?.name ?? ''}
              onChange={(e) => {
                const found = allActive.find((a) => a.name === e.target.value);
                setTarget(found ?? null);
              }}
            >
              <option value="">选择目标…</option>
              {candidates
                .filter((c) => !sources.some((s) => s.name === c.name))
                .map((c) => (
                  <option key={c.name} value={c.name}>{c.name}（{c.activeCount}）</option>
                ))}
            </select>
          </div>
          <div className="settings-tags-dialog__summary">
            将影响 <strong>{totalAffected}</strong> 个有效任务。同任务已有源和目标时,合并后只保留目标。
          </div>
        </div>
        <div className="settings-tags-submodal__footer">
          <button type="button" className="btn-secondary" onClick={onClose}>取消</button>
          <button
            type="button"
            className="btn-primary"
            disabled={!target || sources.length === 0 || sources.some((s) => s.name === target.name)}
            onClick={() => void onApply(sources, target!)}
          >
            合并
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

// ----- Cleanup dialog -----

interface CleanupDialogProps {
  preview: CleanupPreview | null;
  loading: boolean;
  onClose(): void;
  onRefresh(): Promise<void>;
  onApply(actions: CleanupActions): Promise<CleanupApplyResult | null>;
}

const CleanupDialog: React.FC<CleanupDialogProps> = ({ preview, loading, onClose, onRefresh, onApply }) => {
  const toast = useToastBus();
  const [retire, setRetire] = useState<Set<string>>(new Set());
  const [merges, setMerges] = useState<Map<string, string>>(new Map()); // groupKey → target
  const [applying, setApplying] = useState(false);

  // Reset tick state whenever a fresh preview lands.
  useEffect(() => {
    setRetire(new Set());
    const m = new Map<string, string>();
    preview?.similar.forEach((g) => m.set(g.key, g.target));
    setMerges(m);
  }, [preview]);

  const toggleRetire = (name: string): void => {
    setRetire((cur) => {
      const next = new Set(cur);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };
  const setTarget = (groupKey: string, targetName: string): void => {
    setMerges((cur) => {
      const next = new Map(cur);
      next.set(groupKey, targetName);
      return next;
    });
  };

  const apply = async (): Promise<void> => {
    setApplying(true);
    try {
      const actions: CleanupActions = {
        retire: Array.from(retire),
        merges: (preview?.similar ?? [])
          .filter((g) => {
            const t = merges.get(g.key);
            return t && g.members.some((m) => m.name === t) && g.members.length >= 2;
          })
          .map((g) => ({
            sources: g.members.filter((m) => m.name !== merges.get(g.key)).map((m) => m.name),
            target: merges.get(g.key)!,
          })),
      };
      const result = await onApply(actions);
      if (result) {
        const skippedMsg = result.skipped.length > 0 ? ` (${result.skipped.length} 已跳过)` : '';
        toast.push({ kind: 'info', message: `清理完成 · 影响 ${result.affectedTodoIds.length} 个任务${skippedMsg}`, ttl: 3000 });
      }
    } finally {
      setApplying(false);
    }
  };

  return createPortal(
    <div className="settings-tags-submodal" role="dialog" aria-modal="true" aria-labelledby="cleanup-tags-title">
      <button className="settings-tags-submodal__backdrop" type="button" onClick={onClose} aria-label="关闭扫描清理窗口" />
      <div className="settings-tags-submodal__panel settings-tags-submodal__panel--wide settings-tags-dialog settings-tags-dialog--cleanup">
        <div className="settings-tags-submodal__header">
          <h3 id="cleanup-tags-title">扫描清理</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <div className="settings-tags-submodal__body">
          <div className="settings-tags-dialog__notice">
            仅影响未删除、未归档任务。已删除或已归档任务的标签保持原样。
          </div>
          {loading && <div className="muted">扫描中…</div>}
          {!loading && preview && (
            <>
              <CleanupSection
                title={`未使用标签（${preview.unused.length}）`}
                hint="活跃但没有任何有效任务使用。停用后从管理列表隐藏；历史任务的标签不变。"
                empty="没有可清理的未使用标签。"
              >
                {preview.unused.map((u) => (
                  <UnusedRow
                    key={u.name}
                    row={u}
                    checked={retire.has(u.name)}
                    onChange={() => toggleRetire(u.name)}
                  />
                ))}
              </CleanupSection>
              <CleanupSection
                title={`相似标签（${preview.similar.length} 组）`}
                hint="大小写 / 重复空格 / 首尾空白差异的标签。合并后只保留目标，原标签上的历史任务不变。"
                empty="没有相似标签。"
              >
                {preview.similar.map((g) => (
                  <SimilarGroupRow
                    key={g.key}
                    group={g}
                    selectedTarget={merges.get(g.key) ?? g.target}
                    onChangeTarget={(t) => setTarget(g.key, t)}
                  />
                ))}
              </CleanupSection>
            </>
          )}
        </div>
        <div className="settings-tags-submodal__footer">
          <button type="button" className="btn-secondary" onClick={() => void onRefresh()} disabled={loading || applying}>
            重新扫描
          </button>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={applying}>取消</button>
          <button
            type="button"
            className="btn-primary"
            disabled={applying || loading || (!retire.size && !Array.from(merges.values()).some((target, i) => {
              const g = preview?.similar[i];
              return g && g.members.some((m) => m.name === target);
            }))}
            onClick={() => void apply()}
          >
            {applying ? '清理中…' : '应用'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

const CleanupSection: React.FC<{ title: string; hint: string; empty: string; children: React.ReactNode }> = ({
  title, hint, empty, children,
}) => {
  const arr = React.Children.toArray(children);
  return (
    <section className="cleanup-section">
      <h4 className="cleanup-section__title">{title}</h4>
      <div className="cleanup-section__hint">{hint}</div>
      {arr.length === 0 ? <div className="cleanup-section__empty">{empty}</div> : children}
    </section>
  );
};

const UnusedRow: React.FC<{ row: CleanupPreviewUnused; checked: boolean; onChange(): void }> = ({ row, checked, onChange }) => (
  <label className="cleanup-row">
    <input type="checkbox" checked={checked} onChange={onChange} />
    <span className="cleanup-row__name">{row.name}</span>
    <span className="cleanup-row__hint">历史任务 {row.historicalCount} 个不受影响</span>
  </label>
);

const SimilarGroupRow: React.FC<{
  group: CleanupPreviewSimilarGroup;
  selectedTarget: string;
  onChangeTarget(t: string): void;
}> = ({ group, selectedTarget, onChangeTarget }) => (
  <div className="cleanup-similar">
    <div className="cleanup-similar__members">
      {group.members.map((m) => (
        <span
          key={m.name}
          className={`cleanup-similar__member${m.name === selectedTarget ? ' is-target' : ''}`}
          title={m.name === selectedTarget ? '目标（保留）' : `合并到 ${selectedTarget}`}
        >
          #{m.name} <span className="muted">×{m.activeCount}</span>
        </span>
      ))}
    </div>
    <label className="cleanup-similar__target">
      <span className="muted">目标:</span>
      <select
        className="input"
        value={selectedTarget}
        onChange={(e) => onChangeTarget(e.target.value)}
      >
        {group.members.map((m) => (
          <option key={m.name} value={m.name}>{m.name}</option>
        ))}
      </select>
    </label>
  </div>
);
