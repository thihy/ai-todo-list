import React, { useEffect, useMemo, useState } from 'react';
import type {
  Priority,
  SearchFilters,
  SearchHit,
  SearchResultKind,
  SearchScope,
  TaskSearchResult,
  TodoPatch,
  TodoStatus,
} from '@ai-todo/contracts';
import './search-palette.css';

type Selection = Set<string>;

const STATUS_LABELS: Record<TodoStatus, string> = {
  next: '待办',
  doing: '进行中',
  done: '已完成',
  cancelled: '已取消',
  blocked: '受阻',
};

const PRIORITY_LABELS: Record<Priority, string> = {
  'very-low': '极低',
  low: '低',
  medium: '中',
  high: '高',
  'very-high': '极高',
};

const SCOPE_LABELS: Record<SearchScope, string> = {
  active: '活跃任务',
  archived: '已归档',
  all: '全部',
};

const KIND_LABELS: Record<SearchResultKind, string> = {
  task: '任务',
  document: '文档',
  link: '链接',
  attachment: '附件',
};

const RESULT_KINDS: SearchResultKind[] = ['task', 'document', 'link', 'attachment'];
const DEFAULT_FILTERS: SearchFilters = { scope: 'all' };

export const CommandPaletteHost: React.FC<{
  open: boolean;
  onClose: () => void;
  navigate: (to: string) => void;
  onCompose: () => void;
  onUseAsAiContext?: (todoIds: string[]) => void;
}> = ({ open, onClose, navigate, onCompose, onUseAsAiContext }) => {
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState<SearchFilters>(DEFAULT_FILTERS);
  const [activeKind, setActiveKind] = useState<SearchResultKind | 'all'>('all');
  const [result, setResult] = useState<TaskSearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selection>(new Set());
  const [busy, setBusy] = useState(false);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setFilters(DEFAULT_FILTERS);
    setActiveKind('all');
    setResult(null);
    setSelected(new Set());
    setActionErr(null);
    setSearchErr(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      window.todoList.todo.search(q, 80, filters).then((res) => {
        if (!alive) return;
        if (res.ok) {
          setResult(res.data);
          setSearchErr(null);
        } else {
          setResult(null);
          setSearchErr(res.message || '搜索失败');
        }
        setSearching(false);
      }).catch((error: Error) => {
        if (!alive) return;
        setResult(null);
        setSearchErr(error.message);
        setSearching(false);
      });
    }, q ? 160 : 0);

    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [open, q, filters, reloadToken]);

  const cmds = useMemo(() => [
    { label: '新建 TODO', run: () => onCompose() },
    { label: '未完成', run: () => navigate('#/list/status/next') },
    { label: '全部 TODO', run: () => navigate('#/') },
    { label: '统计', run: () => navigate('#/stats') },
    { label: '设置', run: () => navigate('#/settings') },
    { label: 'AI 助手', run: () => navigate('#/ai') },
  ], [navigate, onCompose]);

  const filteredCmds = cmds.filter((command) =>
    command.label.toLowerCase().includes(q.toLowerCase()),
  );
  const hits = result?.hits ?? [];
  const facets = result?.facets;
  const groups = result?.groups ?? [];
  const kindCounts = new Map(groups.map((group) => [group.kind, group.count]));
  const activeKindExists = activeKind === 'all' || groups.some((group) => group.kind === activeKind);
  const effectiveActiveKind = activeKindExists ? activeKind : 'all';
  const visibleGroups = effectiveActiveKind === 'all'
    ? groups
    : groups.filter((group) => group.kind === activeKind);
  const scopeFacets = (facets?.scope ?? []).filter((facet) => (
    facet.count > 0 || (filters.scope ?? 'all') === facet.value
  ));
  const statusFacets = (facets?.status ?? []).filter((facet) => (
    facet.count > 0 || filters.status?.includes(facet.value as TodoStatus)
  ));
  const priorityFacets = (facets?.priority ?? []).filter((facet) => (
    facet.count > 0 || filters.priority?.includes(facet.value as Priority)
  ));
  const tagFacets = (facets?.tags ?? []).filter((facet) => (
    facet.count > 0 || filters.tags?.includes(facet.value)
  ));
  const showTypeTabs = q.trim().length > 0;
  const selectedTodos = hits.filter((hit) => hit.kind === 'task' && selected.has(hit.todo.id));
  const hasSelectedGroup = selectedTodos.some((hit) => hit.todo.kind === 'group');

  const toggleSelected = (id: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleValue = (
    key: 'status' | 'priority' | 'tags',
    value: TodoStatus | Priority | string,
  ): void => {
    setFilters((prev) => {
      const current = prev[key] ?? [];
      const next = current.includes(value as never)
        ? current.filter((item) => item !== value)
        : [...current, value];
      return { ...prev, [key]: next };
    });
  };

  const setScope = (scope: SearchScope): void => {
    setFilters((prev) => ({ ...prev, scope }));
  };

  const clearFilters = (): void => {
    setFilters(DEFAULT_FILTERS);
  };

  const applyBatch = async (patch: TodoPatch, label: string): Promise<void> => {
    if (selected.size === 0 || hasSelectedGroup) return;
    setBusy(true);
    setActionErr(null);
    try {
      const res = await window.todoList.todo.batchUpdate(Array.from(selected), patch);
      if (!res.ok) {
        setActionErr(`${label}失败：${res.message}`);
        return;
      }
      setSelected(new Set());
      setReloadToken((value) => value + 1);
    } catch (error) {
      setActionErr(`${label}失败：${(error as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const todayLocal = (): string => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
      date.getDate(),
    ).padStart(2, '0')}`;
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="任务搜索"
      className="search-palette"
      onClick={onClose}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="search-palette__dialog" onClick={(event) => event.stopPropagation()}>
        <div className="search-palette__header">
          <input
            autoFocus
            aria-label="搜索任务"
            placeholder="搜索标题、标签、元数据和文档内容…"
            value={q}
            onChange={(event) => setQ(event.target.value)}
          />
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭搜索">
            ✕
          </button>
        </div>

        <div className="search-palette__body">
          <aside className="search-palette__facets" aria-label="搜索切面">
            <div className="search-palette__facets-heading">
              <span>筛选</span>
              <button
                type="button"
                onClick={clearFilters}
                disabled={!hasActiveFilters(filters)}
              >
                清除
              </button>
            </div>

            {scopeFacets.length > 0 && (
              <FacetGroup title="范围">
                {scopeFacets.map((facet) => {
                  const value = facet.value as SearchScope;
                  return (
                    <FacetChip
                      key={value}
                      selected={(filters.scope ?? 'all') === value}
                      onClick={() => setScope(value)}
                      label={SCOPE_LABELS[value]}
                      count={facet.count}
                    />
                  );
                })}
              </FacetGroup>
            )}

            {statusFacets.length > 0 && (
              <FacetGroup title="状态">
                {statusFacets.map((facet) => (
                  <FacetChip
                    key={facet.value}
                    selected={filters.status?.includes(facet.value as TodoStatus) ?? false}
                    onClick={() => toggleValue('status', facet.value)}
                    label={STATUS_LABELS[facet.value as TodoStatus] ?? facet.value}
                    count={facet.count}
                  />
                ))}
              </FacetGroup>
            )}

            {priorityFacets.length > 0 && (
              <FacetGroup title="优先级">
                {priorityFacets.map((facet) => (
                  <FacetChip
                    key={facet.value}
                    selected={filters.priority?.includes(facet.value as Priority) ?? false}
                    onClick={() => toggleValue('priority', facet.value)}
                    label={PRIORITY_LABELS[facet.value as Priority] ?? facet.value}
                    count={facet.count}
                  />
                ))}
              </FacetGroup>
            )}

            {tagFacets.length > 0 && (
              <FacetGroup title="标签">
                {tagFacets.map((facet) => (
                  <FacetChip
                    key={facet.value}
                    selected={filters.tags?.includes(facet.value) ?? false}
                    onClick={() => toggleValue('tags', facet.value)}
                    label={facet.value}
                    count={facet.count}
                  />
                ))}
              </FacetGroup>
            )}
          </aside>

          <section className="search-palette__results" aria-live="polite">
            <div className="search-palette__summary">
              <strong>
                {searching
                  ? '搜索中…'
                  : `${hits.length} 条结果${result?.total ? ` · 来自 ${result.total} 个任务` : ''}`}
              </strong>
              {hasActiveFilters(filters) && (
                <span className="search-palette__filter-note">已应用筛选</span>
              )}
            </div>

            {showTypeTabs && (
              <div className="search-kind-tabs" role="tablist" aria-label="结果类型">
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveActiveKind === 'all'}
                  className={`search-kind-tab${effectiveActiveKind === 'all' ? ' is-selected' : ''}`}
                  onClick={() => setActiveKind('all')}
                >
                  全部
                  <span className="search-kind-tab__count">{hits.length}</span>
                </button>
                {RESULT_KINDS.map((kind) => {
                  const count = kindCounts.get(kind) ?? 0;
                  return (
                    <button
                      key={kind}
                      type="button"
                      role="tab"
                      aria-selected={effectiveActiveKind === kind}
                      className={`search-kind-tab${effectiveActiveKind === kind ? ' is-selected' : ''}`}
                      onClick={() => setActiveKind(kind)}
                      disabled={count === 0}
                    >
                      {KIND_LABELS[kind]}
                      <span className="search-kind-tab__count">{count}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {searchErr && <div className="notice notice--error">{searchErr}</div>}

            {visibleGroups.map((group) => (
              <div key={group.kind} className="search-result-group">
                {effectiveActiveKind === 'all' && (
                  <div className="search-result-group__title">
                    <span>{KIND_LABELS[group.kind]}</span>
                    <span className="search-result-group__count">{group.count}</span>
                  </div>
                )}
                <div className="search-results">
                  {hits.filter((hit) => hit.kind === group.kind).map((hit, hitIndex) => {
                    const kind = hit.kind ?? 'task';
                    const primary = kind === 'task'
                      ? (hit.todo.title || '(无标题)')
                      : (hit.sourceTitle || '(未命名)');
                    const isTask = kind === 'task';
                    const selectable = isTask;
                    const isSelected = isTask && selected.has(hit.todo.id);
                    const snippetIsPrimary = plainText(hit.snippet) === plainText(primary);
                    const openTask = () => {
                      navigate(`#/todo/${hit.todo.id}`);
                      onClose();
                    };
                    const openContent = () => {
                      void openSearchHitContent(hit, navigate, onClose);
                    };
                    return (
                      <SelectableItem
                        key={`${kind}:${hit.todo.id}:${hit.sourceTitle ?? ''}:${hitIndex}`}
                        selected={isSelected}
                        onToggle={selectable ? () => toggleSelected(hit.todo.id) : undefined}
                      >
                        {isTask ? (
                          <button
                            type="button"
                            className="search-hit__open search-hit__open--task"
                            onClick={openTask}
                          >
                            <span className="search-hit__title-row">
                              <strong title={plainText(primary)}>{highlighted(primary)}</strong>
                              {hit.todo.archivedAt !== null && (
                                <span className="search-hit__badge">已归档</span>
                              )}
                              {hit.documentName && (
                                <span className="search-hit__source" title={hit.documentName}>
                                  <span>文档</span>
                                  {hit.documentName}
                                </span>
                              )}
                              {hit.linkHit && (
                                <span
                                  className="search-hit__source search-hit__source--link"
                                  title={hit.linkName ?? undefined}
                                >
                                  <span>链接</span>
                                  {hit.linkName}
                                </span>
                              )}
                            </span>
                            <span className="search-hit__detail-row">
                              <span className="search-hit__meta">
                                <span>{STATUS_LABELS[hit.todo.status]}</span>
                                <span>{PRIORITY_LABELS[hit.todo.priority]}</span>
                                {hit.todo.tags.slice(0, 3).map((tag) => (
                                  <span key={tag}>{tag}</span>
                                ))}
                                {hit.todo.dueAt !== null && (
                                  <span>{new Date(hit.todo.dueAt).toLocaleDateString('zh-CN')}</span>
                                )}
                              </span>
                            </span>
                            {hit.snippet && !snippetIsPrimary && (
                              <span className="search-hit__snippet">{highlighted(hit.snippet)}</span>
                            )}
                          </button>
                        ) : (
                          <div className="search-hit__resource">
                            <button
                              type="button"
                              className="search-hit__open search-hit__open--content"
                              onClick={openContent}
                              aria-label={`打开${KIND_LABELS[kind]} ${plainText(primary)}`}
                            >
                              <span className="search-hit__title-row">
                                <strong title={plainText(primary)}>{highlighted(primary)}</strong>
                                {hit.todo.archivedAt !== null && (
                                  <span className="search-hit__badge">已归档</span>
                                )}
                              </span>
                            </button>
                            <span className="search-hit__detail-row">
                              <span className="search-hit__meta">
                                <button
                                  type="button"
                                  className="search-hit__task-context"
                                  onClick={openTask}
                                  title={`打开工作项：${hit.todo.title || '(无标题)'}`}
                                >
                                  {hit.todo.title || '(无标题)'}
                                </button>
                                <span>{STATUS_LABELS[hit.todo.status]}</span>
                                <span>{PRIORITY_LABELS[hit.todo.priority]}</span>
                                {hit.todo.tags.slice(0, 3).map((tag) => (
                                  <span key={tag}>{tag}</span>
                                ))}
                                {hit.todo.dueAt !== null && (
                                  <span>{new Date(hit.todo.dueAt).toLocaleDateString('zh-CN')}</span>
                                )}
                              </span>
                            </span>
                            {hit.snippet && !snippetIsPrimary && (
                              <button
                                type="button"
                                className="search-hit__snippet-button"
                                onClick={openContent}
                                aria-label={`打开${KIND_LABELS[kind]} ${plainText(primary)}`}
                              >
                                <span className="search-hit__snippet">{highlighted(hit.snippet)}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </SelectableItem>
                    );
                  })}
                </div>
              </div>
            ))}

            {q && filteredCmds.length > 0 && (
              <Section title="命令">
                {filteredCmds.map((command, index) => (
                  <Item
                    key={index}
                    onClick={() => {
                      command.run();
                      onClose();
                    }}
                  >
                    {command.label}
                  </Item>
                ))}
              </Section>
            )}

            {!searching && !searchErr && hits.length === 0 && !(q && filteredCmds.length > 0) && (
              <div className="search-palette__empty">
                <strong>{q ? '没有匹配结果' : '输入关键词开始搜索'}</strong>
                {q && hasActiveFilters(filters) && (
                  <button type="button" onClick={clearFilters}>清除筛选后重试</button>
                )}
              </div>
            )}
          </section>
        </div>

        {selected.size > 0 && (
          <div className="search-palette__actions">
            <span className="muted">{selected.size} 个已选：</span>
            {!hasSelectedGroup && (
              <>
                <ActionButton disabled={busy} onClick={() => void applyBatch({ status: 'doing' as TodoStatus }, '状态 → doing')}>
                  → doing
                </ActionButton>
                <ActionButton disabled={busy} onClick={() => void applyBatch({ status: 'done' as TodoStatus }, '状态 → done')}>
                  → done
                </ActionButton>
                <ActionButton disabled={busy} onClick={() => void applyBatch({ priority: 'high' as Priority }, '优先级 → 高')}>
                  优先级 → 高
                </ActionButton>
                <ActionButton disabled={busy} onClick={() => void applyBatch({ plannedFor: todayLocal() }, '加入今日')}>
                  加入今日
                </ActionButton>
              </>
            )}
            {onUseAsAiContext && (
              <ActionButton
                disabled={busy}
                onClick={() => {
                  onUseAsAiContext(Array.from(selected));
                  onClose();
                }}
              >
                作为 AI 上下文
              </ActionButton>
            )}
            <ActionButton
              disabled={busy}
              onClick={() => {
                navigate(`#/todo/${Array.from(selected)[0]}`);
                onClose();
              }}
            >
              打开
            </ActionButton>
          </div>
        )}

        {actionErr && <div className="notice notice--error">{actionErr}</div>}
      </div>
    </div>
  );
};

function hasActiveFilters(filters: SearchFilters): boolean {
  return Boolean(
    filters.scope && filters.scope !== 'all' ||
    filters.status?.length ||
    filters.priority?.length ||
    filters.tags?.length,
  );
}

function highlighted(text: string): React.ReactNode[] {
  return text.split(/<\/?mark>/).map((part, index) => (
    index % 2 === 1
      ? <mark key={index}>{part}</mark>
      : <React.Fragment key={index}>{part}</React.Fragment>
  ));
}

function plainText(text: string): string {
  return text.replace(/<\/?mark>/g, '');
}

const FacetGroup: React.FC<{ title: string; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <div className="search-facet__group">
    <div className="search-facet__title">{title}</div>
    <div className="search-facet__values">{children}</div>
  </div>
);

const FacetChip: React.FC<{
  label: string;
  count: number;
  selected?: boolean;
  onClick: () => void;
}> = ({ label, count, selected, onClick }) => (
  <button
    type="button"
    className={`search-facet__chip${selected ? ' is-selected' : ''}`}
    onClick={onClick}
    aria-pressed={selected}
  >
    <span>{label}</span>
    <span className="search-facet__count">{count}</span>
  </button>
);

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="search-palette__section">
    <div className="search-palette__section-title">{title}</div>
    {children}
  </div>
);

const Item: React.FC<{ children: React.ReactNode; onClick: () => void }> = ({ children, onClick }) => (
  <button type="button" className="search-command__item" onClick={onClick}>
    {children}
  </button>
);

const SelectableItem: React.FC<{
  selected: boolean;
  onToggle?: () => void;
  children: React.ReactNode;
}> = ({ selected, onToggle, children }) => (
  <div className={`search-hit${selected ? ' is-selected' : ''}`}>
    {onToggle && (
      <input
        type="checkbox"
        checked={selected}
        onChange={onToggle}
        onClick={(event) => event.stopPropagation()}
        aria-label="选择"
      />
    )}
    {children}
  </div>
);

async function openSearchHitContent(
  hit: SearchHit,
  navigate: (to: string) => void,
  onClose: () => void,
): Promise<void> {
  if (hit.kind === 'document' && hit.documentName) {
    navigate(`#/todo/${hit.todo.id}?doc=${encodeURIComponent(hit.documentName)}`);
    onClose();
    return;
  }

  if (hit.kind === 'link' && hit.linkId && hit.linkUrl) {
    const result = hit.linkOpensApp
      ? await window.todoList.link.openApp(hit.linkId)
      : /^file:/i.test(hit.linkUrl)
        ? await window.todoList.link.openLocal(hit.linkId, 'open')
        : await window.todoList.link.openWeb(hit.linkUrl);
    if (!result.ok) {
      window.alert(result.message ?? '打开链接失败');
      return;
    }
    onClose();
    return;
  }

  if (hit.kind === 'attachment' && hit.attachmentId) {
    const result = await window.todoList.inbox.read({ id: hit.attachmentId });
    if (!result.ok) {
      window.alert(result.message ?? '打开附件失败');
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = result.data.dataUrl;
    anchor.download = hit.attachmentName ?? hit.sourceTitle ?? '附件';
    anchor.click();
    onClose();
    return;
  }

  navigate(`#/todo/${hit.todo.id}`);
  onClose();
}

const ActionButton: React.FC<{
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}> = ({ children, onClick, disabled }) => (
  <button type="button" className="btn-secondary" onClick={onClick} disabled={disabled}>
    {children}
  </button>
);
