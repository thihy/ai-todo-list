// Task list — left column of the master-detail layout. Renders a pure
// Task tree: every entry is a Task; a Task may have SubTasks (nested via
// parentId). Root tasks (parentId === null) sit at the top; their subtasks
// nest underneath, recursively. There is no longer a separate "Group"
// concept — everything is a Task.
//
// Tree behaviour:
//   - Indentation by nesting depth is owned by the CSS, not by this file:
//     every `.task-branch__children` level shifts itself right via
//     margin-left and draws a tree guide line, so SubTasks (and
//     sub-sub-tasks) form a visible staircase of compact task rows.
//   - Single-click selects; double-click toggles expand/collapse (so you
//     can stay on the same row and drill in). The chevron after the status
//     glyph also toggles.
//   - A Task with SubTasks shows a folder-style glyph instead of the leaf
//     document glyph (same 14×14 stroke family). The subtitle shows the
//     subtask progress ratio (done/total).
//   - Header has collapse-all / expand-all controls (only useful once the
//     tree has branches).
//   - Hover a row to reveal a trash button for quick delete; Delete key on
//     a focused row does the same.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTodos } from '@ai-todo/app-ui';
import type { ListFilter, SortKey } from '@ai-todo/app-ui';
import { ToastHost } from '@ai-todo/app-ui';
import type { ToastBus } from '@ai-todo/app-ui';
import type { Todo, TodoKind, TodoStatus, ULID } from '@ai-todo/contracts';
import { StatusSelect } from '../components/StatusSelect';
import { IconCalendar, IconCheck, IconCollapseBar, IconDoc, IconFolder, IconGripVertical, IconInboxEmpty, IconTrash } from '@ai-todo/app-ui';
import { todayDateKey } from '../components/PlanGuideModal';
import TodayGlyph from '../components/TodayGlyph';
import { ArchiveVisibility, archiveCutoff, TaskStatusTime, type ArchiveRange } from './ArchiveVisibility';
import { PinnedWork, TaskWorkControls, usePinnedWork } from '../components/TaskWork';
import './todo-list-compact.css';

export const TodoListPane: React.FC<{
  filter: ListFilter;
  sort: SortKey;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** 子任务创建成功后拿到新任务 id。**只用于列表高亮，不跳转** ——
   *  行内子任务输入框刻意保留焦点以支持连续创建，跳到详情会打断它。 */
  /** AI 通过 todo_create 建完任务后拿到新任务 id —— 这次**要**跳转详情。 */
  onAiCreated?: (id: string) => void;
  onCompose: (kind?: TodoKind) => void;
  onArrangeToday?: () => void;
  onCollapse?: () => void;
  onSortChange?: (sort: SortKey) => void;
  toastBus: ToastBus;
}> = ({ filter, sort, selectedId, onSelect, onAiCreated, onCompose, onArrangeToday, onCollapse, onSortChange, toastBus }) => {
  const [archiveRange, setArchiveRange] = useState<ArchiveRange>('hidden');
  const archivedSince = useMemo(() => archiveCutoff(archiveRange), [archiveRange]);
  const repoFilter = filter.kind === 'all' && archiveRange !== 'hidden'
    ? { includeArchived: true, archivedSince }
    : filterToRepoFilter(filter);
  const { data, loading, error, refresh } = useTodos(repoFilter);
  const pinnedWork = usePinnedWork();

  // Auto-refresh when a new todo is created outside this list instance.
  // 主进程在 AI 走 todo_create 建完任务后会推 app:todo-created { id }，
  // 这里除了刷新列表，还把 id 抛给 App 去跳转 + 选中新建的任务。
  useEffect(() => {
    const off = window.todoList.on('app:todo-created', (payload) => {
      void refresh();
      if (payload?.id) onAiCreated?.(payload.id);
    });
    return off;
  }, [refresh, onAiCreated]);

  // Expand/collapse state is lifted here (not per-TaskBranch) so the
  // collapse-all / expand-all header buttons can drive the whole tree.
  // Default is EXPANDED (absent key = true), so clearing the map = all
  // expanded; collapse-all seeds every branching task id with false.
  const [expandMap, setExpandMap] = useState<Record<string, boolean>>({});
  const getExpanded = useCallback((id: string) => expandMap[id] ?? true, [expandMap]);
  const toggleExpanded = useCallback((id: string) => {
    setExpandMap((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }));
  }, []);

  // 上半区独立展开态 —— 默认展开（与 expandMap 相同语义），但 key 在自己的
  // 命名空间里。折叠/展开上半区任务树不会影响下半区，反之亦然。否则上
  // 半区收起一个任务，下半区同一个任务也跟着收起 —— 视觉割裂。
  const [plannedExpandMap, setPlannedExpandMap] = useState<Record<string, boolean>>({});
  const getPlannedExpanded = useCallback(
    (id: string) => plannedExpandMap[id] ?? true,
    [plannedExpandMap],
  );
  const togglePlannedExpanded = useCallback((id: string) => {
    setPlannedExpandMap((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }));
  }, []);

  // ids of every task that HAS subtasks — needed for collapse-all (seed
  // them all false) and to decide whether the header controls are useful.
  const branchIds = useMemo(() => {
    const set = new Set<string>();
    for (const t of data) if (t.parentId) set.add(t.parentId);
    return set;
  }, [data]);

  const expandAll = useCallback(() => { setExpandMap({}); setPlannedExpandMap({}); }, []);
  const collapseAll = useCallback(() => {
    const next: Record<string, boolean> = {};
    for (const id of branchIds) next[id] = false;
    setExpandMap(next);
    setPlannedExpandMap(next);
  }, [branchIds]);

  // — Single toggle that replaces the old expand-all / collapse-all pair —
  // One click flips between the two extremes: if every branching task is
  // currently expanded, click collapses all; otherwise click expands all.
  // Tracked separately from branchIds so the button stays "expand-all" while
  // data is still loading (no branching tasks yet → ambiguous). Once any
  // branch is collapsed the next click re-opens everything; once everything
  // is open it folds the tree flat.
  const allExpanded = branchIds.size > 0 && Array.from(branchIds).every((id) =>
    filter.kind === 'today' ? getPlannedExpanded(id) : getExpanded(id));
  const toggleAll = useCallback(() => {
    if (allExpanded) collapseAll();
    else expandAll();
  }, [allExpanded, collapseAll, expandAll]);

  // 创建子任务的入口已迁移到任务列表行尾（hover 行尾的 + 按钮）。这里聚合
  // IPC 调用、强制展开父节点、刷新列表 —— 把"创建后的可见性"问题一次性
  // 在顶层解决，避免每个 TaskBranch 自己持有 expandMap 的引用。
  const onCreateSubtask = useCallback(
    async (parentId: string, title: string, kind: TodoKind): Promise<boolean> => {
      const res = await window.todoList.todo.create({ parentId, title, ...(kind === 'group' ? { kind } : {}) });
      if (!res.ok) return false;
      // 父节点可能处于折叠态；强制展开以展示新子任务，否则用户连"创建成功"
      // 都看不到。refresh 重新拉 data，children ul 同步出现。
      setExpandMap((prev) => ({ ...prev, [parentId]: true }));
      await refresh();
      onSelect(res.data.id);
      return true;
    },
    [refresh, onSelect],
  );

  // In the 归档 view the per-row hover button restores (un-archives) instead
  // of deleting. Restore = clear archived_at; the task drops back into the
  // active list.
  const archivedView = filter.kind === 'archived';
  // 已删除 view: the quick-recovery bin. Rows here are soft-deleted; the
  // per-row action is 恢复 (clear deleted_at on the subtree), not delete.
  const deletedView = filter.kind === 'deleted';
  // 今日 view: 仅显示「今日待办」section（「后续待办」「全部待办」section
  // 隐藏）。来自左侧 Sidebar 切换。等价于把上半区作为唯一视图。
  const todayView = filter.kind === 'today';
  // 后续待办 view: 仅显示「后续待办」section，其他两个隐藏。
  const nonTodayView = filter.kind === 'non-today';
  const allView = filter.kind === 'all';
  const [todayExpanded, setTodayExpanded] = useState(true);
  const [allExpandedInPanel, setAllExpandedInPanel] = useState(true);
  const [todayHeight, setTodayHeight] = useState(38);
  const onRestore = useCallback(async (id: string) => {
    const result = await window.todoList.todo.restore(id);
    if (!result.ok) { toastBus.push({ kind: 'error', message: result.message ?? '恢复失败', ttl: 5000 }); return; }
    await refresh();
    toastBus.push({ kind: 'success', message: '已恢复任务', ttl: 2500 });
  }, [refresh, toastBus]);

  // Quick-recovery: soft-deleting a task from the active list pops a 5s
  // toast with a 撤销 action. No confirmation — the delete is immediate
  // (logical, always undoable).
  //
  // 5 秒 + 可见倒计时：这个 toast 挂在任务列表底部、是常驻可见的浮层，
  // 杵久了会挡住新行、也让人以为应用卡住。倒计时把「还剩多久能撤销」讲
  // 清楚 —— 用户想撤销时不必抢时间，超时后任务仍在「已删除」视图里可找回。
  //
  // 消息只放任务标题，且只占一行：标题可能很长，整句「任务已移至回收站：
  // 「xxx」」会把 toast 撑成两三行，多余部分省略。标题本身是这次操作唯一
  // 的信息，语义由 kind + 撤销按钮承载。
  const onDelete = useCallback(async (id: string) => {
    const todo = data.find((t) => t.id === id);
    const result = await window.todoList.todo.delete(id);
    if (!result.ok) { toastBus.push({ kind: 'error', message: result.message ?? '删除失败', ttl: 5000 }); return; }
    await refresh();
    if (todo) {
      toastBus.push({
        kind: 'info',
        message: todo.title || '(无标题)',
        ttl: 5_000,
        countdown: true,
        action: {
          label: '撤销',
          run: () => {
            void onRestore(id);
          },
        },
      });
    }
  }, [refresh, data, toastBus, onRestore]);

  // —— 今日待办: plan / unplan ——
  // 加进今日：写入 plannedFor = 今天的本地日期串 'YYYY-MM-DD'（tz 稳定，
  // 不依赖 startOfToday 的 ms；跨午夜后旧 stamp 自然不匹配今天）。
  // 从今日剔除：显式 null。两者都走 todo.update 通道，触发
  // broadcastDataChanged，列表 + 详情双向刷新。
  const todayKey = useMemo(() => todayDateKey(), []);
  const onPlanToday = useCallback(
    async (id: string): Promise<void> => {
      await window.todoList.todo.update(id, { plannedFor: todayKey });
      await refresh();
      toastBus.push({ kind: 'success', message: '已加入今日', ttl: 1500 });
    },
    [todayKey, refresh, toastBus],
  );
  const onUnplan = useCallback(
    async (id: string): Promise<void> => {
      await window.todoList.todo.update(id, { plannedFor: null });
      await refresh();
      toastBus.push({ kind: 'success', message: '已从今日剔除', ttl: 1500 });
    },
    [refresh, toastBus],
  );

  // Subtasks nest under visible parents. When a filter excludes a parent
  // (such as a group in a status filter), its matching child remains visible.
  // The repo orders by updated_at DESC, but the user-facing sort (手动排序
  // by default, or 字母顺序 / 创建日期 / 截止日期 / 优先级) is applied here in the
  // renderer because the tree is assembled client-side from the fetched set.
  const rootTasks = useMemo(
    () => {
      const ids = new Set(data.map(t => t.id));
      return sortTodos(data.filter(t => !t.parentId || !ids.has(t.parentId)), sort);
    },
    [data, sort],
  );
  // —— 今日待办 上半区的派生 ——
  // plannedFor 等于今天日期的任务 = 今日叶子；其祖先链（直系 parentId 向上）
  // 必须全部出现在上半区，下半区里同样的祖先节点会再次出现（key 冲突仅在同一
  // <ul> 下发生，两块 <ul> 是独立的）。兄弟任务（同一父下未被安排的子任务）
  // 被折叠到 peer-collapse chip，点击展开。
  const plannedSet = useMemo(() => {
    const set = new Set<string>();
    // 归档任务即使还挂着 plannedFor 也只归「全部任务」（开启归档筛选时才可见），
    // 不再出现在「今日任务」里。
    for (const t of data) if (t.plannedFor === todayKey && !t.archivedAt) set.add(t.id);
    return set;
  }, [data, todayKey]);
  const byId = useMemo(() => {
    const m = new Map<string, Todo>();
    for (const t of data) m.set(t.id, t);
    return m;
  }, [data]);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const startTaskDrag = useCallback((id: string) => setDraggingId(id), []);
  const endTaskDrag = useCallback(() => setDraggingId(null), []);
  const dropTask = useCallback(async (
    draggedId: string,
    targetId: string,
    position: TaskDropPosition,
  ): Promise<void> => {
    const dragged = byId.get(draggedId);
    const target = byId.get(targetId);
    if (!dragged || !target) return;

    let parentId: string | null;
    let beforeId: string | null = null;
    if (position === 'inside') {
      parentId = target.id;
    } else {
      parentId = target.parentId;
      if (position === 'before') {
        beforeId = target.id;
      } else {
        const siblings = sortTodos(
          data.filter((todo) => todo.parentId === target.parentId && todo.id !== draggedId),
          'manual',
        );
        const targetIndex = siblings.findIndex((todo) => todo.id === target.id);
        beforeId = targetIndex >= 0 ? (siblings[targetIndex + 1]?.id ?? null) : null;
      }
    }
    if (isTodoDescendant(data, parentId, draggedId)) return;

    const res = await window.todoList.todo.move(draggedId, parentId, beforeId);
    if (!res.ok) {
      toastBus.push({ kind: 'error', message: res.message ?? '移动失败', ttl: 3000 });
      return;
    }
    if (position === 'inside') {
      setExpandMap((prev) => ({ ...prev, [targetId]: true }));
      setPlannedExpandMap((prev) => ({ ...prev, [targetId]: true }));
    }
    if (sort !== 'manual') onSortChange?.('manual');
    await refresh();
    toastBus.push({
      kind: 'success',
      message: position === 'inside'
        ? `已移入「${target.title || '(无标题)'}」`
        : '已调整任务顺序',
      ttl: 1500,
    });
  }, [byId, data, sort, onSortChange, refresh, toastBus]);
  const shownSet = useMemo(() => {
    if (plannedSet.size === 0) return new Set<string>();
    const set = new Set<string>(plannedSet);
    for (const id of plannedSet) {
      let cur = byId.get(id);
      while (cur?.parentId) {
        set.add(cur.parentId);
        cur = byId.get(cur.parentId);
      }
    }
    return set;
  }, [plannedSet, byId]);
  // 兄弟折叠态 —— 不复用 expandMap（控制"全部子任务可见"），独立 useState。
  // Key = parent id, value = 折叠/展开。仅当对应父下有未计划兄弟时才有意义。
  const [peerCollapseMap, setPeerCollapseMap] = useState<Record<string, boolean>>({});
  const getPeerExpanded = useCallback(
    (id: string) => peerCollapseMap[id] ?? false, // 默认折叠
    [peerCollapseMap],
  );
  const togglePeerExpanded = useCallback((id: string) => {
    setPeerCollapseMap((prev) => ({ ...prev, [id]: !(prev[id] ?? false) }));
  }, []);
  // 曾经这里有「今日待办」「后续待办」「全部待办」三个 section 各自的折叠
  // state。现已移除：这三个视图本来就由 Sidebar 的 今日 / 后续待办 / 全部
  // 三个入口切换，列表内再提供一套折叠是对同一件事做两次控制 —— 而且它
  // 更糟：用户能点掉自己唯一的内容区，却看不到任何"为什么变空了"的线索
  // （Sidebar 上那个入口仍然是激活态）。切换视图请用 Sidebar。
  // 上半区要展示的根任务 = shownSet 里 parentId === null 的任务，按 sort 排序。
  const plannedRoots = useMemo(
    () => rootTasks.filter(t => shownSet.has(t.id)),
    [rootTasks, shownSet],
  );
  // —— 中区「后续待办」派生 ——
  // 根任务自身非今日（plannedFor !== todayKey，包括 null 和未来/过去日期）才会
  // 进入中区。下半区「全部待办」仍会重复展示这些根任务 —— 这与今日任务在
  // 「今日待办」与「全部待办」重复出现的策略一致：用户能从下半区看到完整列表，
  // 再通过中区快速定位"今天不做的"任务。子任务跟随父任务进入中区（TaskBranch
  // 递归展开），通过 shownSet 让祖先行展示今日图标 —— 即便父任务非今日，子任务
  // 里也可能存在今日项。
  const nonTodayRoots = useMemo(
    () => rootTasks.filter(t => t.plannedFor !== todayKey),
    [rootTasks, todayKey],
  );
  // 已删除 view: deletion-roots = deleted tasks whose parent is NOT itself
  // deleted (or has no parent). Because delete() cascades to the subtree, a
  // deleted parent carries its descendants with it; showing only roots avoids
  // listing a child twice and avoids the orphan case where restoring a child
  // alone would leave it dangling under a still-deleted parent. Restoring a
  // root restores the whole subtree (repo.restore cascades). Sorted by
  // deletion time DESC (newest deletion first), per the user's spec.
  const deletedRoots = useMemo(() => {
    if (!deletedView) return [] as Todo[];
    const deletedIds = new Set(data.map((t) => t.id));
    return data
      .filter((t) => !t.parentId || !deletedIds.has(t.parentId))
      .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
  }, [data, deletedView]);
  // —— 空态判定 ——
  // 旧写法只有 `data.length === 0` 一个条件，于是 Sidebar 切到「今日」而今天
  // 一条都没安排时是**纯空白**的：today / non-today / all 三个视图在 repo 层都
  // 取全量 active 任务（见 filterToRepoFilter），data.length 仍然 > 0，但三个
  // section 的渲染条件都要求本视图的行数 > 0 —— 于是一个都不渲染。用户既
  // 看不到"今天确实没安排"，也没有下一步该点哪里的线索，看起来像应用坏了。
  //
  // 所以空态必须按**视图**判定：先算这个视图实际会渲染的行（哪个 section 亮着
  // 就看哪个的行数），行数为 0 才显示空态。data 为空时沿用原来的「暂无任务」。
  const todayEmpty = !loading && !error && todayView && plannedRoots.length === 0;
  const nonTodayEmpty = !loading && !error && nonTodayView && nonTodayRoots.length === 0;
  const allEmpty = !loading && !error && allView && rootTasks.length === 0;
  // 「今日 / 后续待办 / 全部」任一视图为空都给出视图专属空态；allView 不再走
  // data.length 分支，因为它的行就是全部根任务，rootTasks 才是这个视图的真值。
  const viewEmpty = todayEmpty || nonTodayEmpty || allEmpty;
  const isEmpty = !loading && !error && data.length === 0;
  return (
    <section className="task-list task-list--compact" aria-label="任务列表">
      {/* This pane owns the column's visible chrome. The resizable width and
          the right border live on the TaskListPanel shell that wraps it —
          width in particular MUST stay on the wrapper, because that is the
          flex child the PaneDivider drag resizes; this section just
          stretches to fill it. */}
      {pinnedWork.length > 0 && <PinnedWork todos={pinnedWork} onSelect={onSelect} />}
      <header className="task-list__header">
        <button type="button" className="task-list__add-btn" onClick={() => onCompose()}>
          <PlusGlyph /> 新建任务
        </button>
        <div className="task-list__tools">
          <button type="button" className="task-list__tool-btn" onClick={() => onCompose('group')}
            title="新增分组" aria-label="新增分组">
            <IconFolder size={14} />
          </button>
          {branchIds.size > 0 && (
            /* Single toggle replaces the old expand-all / collapse-all pair.
                Glyph + label swap with state: when the tree is fully expanded
                the icon points to the action that FOLDS everything (collapse),
                and vice versa. aria-pressed communicates the current "all
                expanded" state for assistive tech; the visual glyph + title
                text describe the action, not the state, so the user reads it
                as an actionable control. */
            <button
              type="button"
              className="task-list__tool-btn"
              onClick={toggleAll}
              title={allExpanded ? '全部折叠' : '全部展开'}
              aria-label={allExpanded ? '全部折叠' : '全部展开'}
              aria-pressed={allExpanded}
            >
              {allExpanded ? <CollapseAllGlyph /> : <ExpandAllGlyph />}
            </button>
          )}
          {onCollapse && (
            <button
              type="button"
              className="task-list__tool-btn"
              onClick={onCollapse}
              title="收起任务列表"
              aria-label="收起任务列表"
            >
              <IconCollapseBar />
            </button>
          )}
        </div>
      </header>

      {/* 统一视图里两个分区就是全部内容，顶部再放一行「任务」标题是重复的
          chrome；归档筛选只归「全部任务」。单视图没有分区结构，仍由工具栏
          承载标题与数量。 */}
      {!allView && (
        <div className="task-list__view-toolbar">
          <span className="task-list__view-label">{filter.kind === 'today' ? '今日待办' : filter.kind === 'non-today' ? '后续待办' : '当前筛选'}</span>
          <span className="task-list__view-count">{data.filter(t => t.kind !== 'group' &&
            (!todayView || plannedSet.has(t.id)) && (!nonTodayView || !plannedSet.has(t.id))).length}</span>
        </div>
      )}

      <div className={`task-list__body${allView ? ' task-list__body--combined' : ''}`}>
        <>
          {loading && data.length === 0 && (
            <div className="task-loading" role="status" aria-label="加载任务中"><span /><span /><span /></div>
          )}
          {error && <div className="task-load-error" role="alert"><span>任务加载失败：{error}</span><button type="button" onClick={() => void refresh()}>重试</button></div>}
          {isEmpty && !deletedView && !viewEmpty && (
            <div className="task-list__empty">
              <IconInboxEmpty size={28} className="task-list__empty-glyph" />
              <div>暂无任务</div>
              <div className="task-list__empty-hint">
                点击上方「新建任务」创建第一条待办
              </div>
            </div>
          )}
          {isEmpty && deletedView && (
            <div className="task-list__empty">
              <IconTrash size={28} className="task-list__empty-glyph" />
              <div>回收站为空</div>
              <div className="task-list__empty-hint">
                删除的任务会暂存于此，可随时恢复
              </div>
            </div>
          )}
          {/* 视图级空态 —— 本视图一条都没有，但库里仍有其它任务。给出"为什么空"
              和"下一步做什么"，而不是留一片空白。今日视图带一个「添加今日待办」
              主行动：此时打开 Composer 会因 defaultPlannedToday 自动勾选「加入
              今日待办」，新建的任务直接落在这个视图里，不用再手动安排一次。 */}
          {viewEmpty && !allView && (
            <div className="task-list__empty">
              {todayEmpty ? (
                <IconCalendar size={28} className="task-list__empty-glyph" />
              ) : (
                <IconInboxEmpty size={28} className="task-list__empty-glyph" />
              )}
              <div>
                {todayEmpty ? '今天还没有安排任务' : nonTodayEmpty ? '没有后续待办' : '暂无任务'}
              </div>
              <div className="task-list__empty-hint">
                {todayEmpty
                  ? '从已有任务加入今日，或创建新任务。'
                  : nonTodayEmpty
                    ? '所有任务都已安排到今日，或当前列表还没有任务'
                    : '点击上方「新建任务」开始'}
              </div>
              <button type="button" className="btn-primary task-list__empty-action" onClick={() => todayEmpty && onArrangeToday ? onArrangeToday() : onCompose()}>
                {todayEmpty ? <IconCalendar size={16} /> : <PlusGlyph />} {todayEmpty ? '安排今日待办' : '新建任务'}
              </button>
            </div>
          )}

          {deletedView ? (
            deletedRoots.length > 0 && (
              <ul className="task-list__root-tasks">
                {deletedRoots.map((t) => (
                  <DeletedRow
                    key={t.id}
                    todo={t}
                    active={t.id === selectedId}
                    descendantCount={countDescendants(data, t.id)}
                    onSelect={onSelect}
                    onRestore={onRestore}
                  />
                ))}
              </ul>
            )
          ) : allEmpty ? (
            /* 统一视图整体为空：一个居中空态替代上下两个 section，避免
               "空 section + 悬浮拖拽把手 + 无标题的暂无任务"三件套。 */
            <div className="task-list__empty task-list__empty--fill">
              <IconInboxEmpty size={28} className="task-list__empty-glyph" />
              <div>还没有任务</div>
              <div className="task-list__empty-hint">
                点击上方「新建任务」创建第一条待办
              </div>
              <button type="button" className="btn-primary task-list__empty-action" onClick={() => onCompose()}>
                <PlusGlyph /> 新建任务
              </button>
            </div>
          ) : (
            <>
              {/* === 上半区：今日待办 === */}
              {!archivedView && !nonTodayView && (allView || plannedRoots.length > 0) && (
                <section
                  className={`planned-section${allView && !loading && !error && plannedRoots.length === 0 ? ' planned-section--empty' : ''}`}
                  aria-label={allView ? '今日任务' : '今日待办'}
                  style={allView && plannedRoots.length > 0 && todayExpanded && allExpandedInPanel
                    ? { flexGrow: 0, flexBasis: `${todayHeight}%` }
                    : undefined}>
                  {allView ? (
                    <div className="planned-section__header">
                      <button type="button" className="task-list__section-toggle"
                        aria-expanded={todayExpanded} aria-controls="planned-section-list"
                        onClick={() => setTodayExpanded(value => !value)}>
                        <ChevronGlyph open={todayExpanded} />
                        <span className="planned-section__title">今日任务</span>
                        <span className="planned-section__count">{plannedSet.size}</span>
                      </button>
                    </div>
                  ) : !todayView && (
                    <div className="planned-section__header">
                      <span className="planned-section__title">今日待办</span>
                      <span className="planned-section__count">{plannedSet.size}</span>
                    </div>
                  )}
                  <div id="planned-section-list" className="section-collapse" hidden={allView && !todayExpanded}>
                    {allView && !loading && !error && plannedRoots.length === 0 && (
                      <div className="task-list__section-empty">
                        <span>今天还没有安排任务</span>
                        {onArrangeToday && <button type="button" onClick={onArrangeToday}>安排今日待办</button>}
                      </div>
                    )}
                    <ul className="planned-section__list task-list__root-tasks">
                      {plannedRoots.map((t) => (
                        <PlannedBranch
                          key={`planned-${t.id}`}
                          todo={t}
                          depth={0}
                          selectedId={selectedId}
                          onSelect={onSelect}
                          allTodos={data}
                          sort={sort}
                          getExpanded={getPlannedExpanded}
                          toggleExpanded={togglePlannedExpanded}
                          todayKey={todayKey}
                          shownSet={shownSet}
                          getPeerExpanded={getPeerExpanded}
                          togglePeerExpanded={togglePeerExpanded}
                          onCycle={async (next) => {
                            await window.todoList.todo.update(t.id, { status: next });
                            await refresh();
                          }}
                          onDelete={onDelete}
                          onUnplan={onUnplan}
                          onCreateSubtask={onCreateSubtask}
                          draggingId={draggingId}
                          onDragStart={startTaskDrag}
                          onDragEnd={endTaskDrag}
                          onDropAt={dropTask}
                        />
                      ))}
                    </ul>
                  </div>
                </section>
              )}

              {/* === 中区：后续待办 === */}
              {/* 把下半区「全部待办」里的非今日根任务提到这里单独成 section，方便
                  定位后续待办；今日根任务仍保留在「全部待办」section。复用下半区
                  的 expandMap + shownSet，所以子任务的折叠状态、今日图标与下半区
                  同步 —— 不会出现"上/中区展开、下半区折叠"的视觉割裂。单 section
                  view（今日 / 全部）下隐藏中区。 */}
              {!archivedView && nonTodayRoots.length > 0 && !todayView && !allView && (
                <section className="non-today-section" aria-label="后续待办">
                  <div className="non-today-section__header">
                    <span className="non-today-section__title">后续待办</span>
                    <span className="non-today-section__count">{nonTodayRoots.length}</span>
                  </div>
                  <div id="non-today-section-list" className="section-collapse">
                    <ul className="non-today-section__list task-list__root-tasks">
                      {nonTodayRoots.map((t) => (
                        <TaskBranch
                          key={`non-today-${t.id}`}
                          todo={t}
                          depth={0}
                          selectedId={selectedId}
                          onSelect={onSelect}
                          allTodos={data}
                          sort={sort}
                          getExpanded={getExpanded}
                          toggleExpanded={toggleExpanded}
                          archivedView={archivedView}
                          todayKey={todayKey}
                          shownSet={shownSet}
                          onCycle={async (next) => {
                            await window.todoList.todo.update(t.id, { status: next });
                            await refresh();
                          }}
                          onDelete={onDelete}
                          onRestore={onRestore}
                          onCreateSubtask={onCreateSubtask}
                          onPlanToday={onPlanToday}
                          onUnplan={onUnplan}
                          draggingId={draggingId}
                          onDragStart={startTaskDrag}
                          onDragEnd={endTaskDrag}
                          onDropAt={dropTask}
                        />
                      ))}
                    </ul>
                  </div>
                </section>
              )}

              {/* 分隔槽常驻：面板间距不随折叠/展开变化（否则会抖动）。
                  只有两侧都有内容且都展开时才是可拖拽的把手。 */}
              {allView && (
                <SectionDivider
                  resizable={plannedRoots.length > 0 && todayExpanded && allExpandedInPanel}
                  height={todayHeight}
                  onHeightChange={setTodayHeight}
                />
              )}
              {(allView || rootTasks.length > 0) && !todayView && !nonTodayView && (
                <section className="other-section" aria-label={allView ? '全部任务' : '全部待办'}>
                  {allView ? (
                    <div className="other-section__header">
                      <button type="button" className="task-list__section-toggle"
                        aria-expanded={allExpandedInPanel} aria-controls="other-section-list"
                        onClick={() => setAllExpandedInPanel(value => !value)}>
                        <ChevronGlyph open={allExpandedInPanel} />
                        <span className="other-section__title">全部任务</span>
                        <span className="other-section__count">{rootTasks.length}</span>
                      </button>
                      <div className="task-list__section-tools">
                        <ArchiveVisibility value={archiveRange} onChange={setArchiveRange} />
                      </div>
                    </div>
                  ) : (
                    <div className="other-section__header">
                      <span className="other-section__title">{archivedView ? '归档' : '全部待办'}</span>
                      <span className="other-section__count">{rootTasks.length}</span>
                    </div>
                  )}
                  <div id="other-section-list" className="section-collapse" hidden={allView && !allExpandedInPanel}>
                    <ul className="other-section__list task-list__root-tasks">
                      {rootTasks.map((t) => (
                        <TaskBranch
                          key={`other-${t.id}`}
                          todo={t}
                          depth={0}
                          selectedId={selectedId}
                          onSelect={onSelect}
                          allTodos={data}
                          sort={sort}
                          getExpanded={getExpanded}
                          toggleExpanded={toggleExpanded}
                          archivedView={archivedView}
                          todayKey={todayKey}
                          shownSet={shownSet}
                          onCycle={async (next) => {
                            await window.todoList.todo.update(t.id, { status: next });
                            await refresh();
                          }}
                          onDelete={onDelete}
                          onRestore={onRestore}
                          onCreateSubtask={onCreateSubtask}
                          onPlanToday={onPlanToday}
                          onUnplan={onUnplan}
                          draggingId={draggingId}
                          onDragStart={startTaskDrag}
                          onDragEnd={endTaskDrag}
                          onDropAt={dropTask}
                        />
                      ))}
                    </ul>
                  </div>
                </section>
              )}
            </>
          )}
        </>
      </div>

      {/* Toasts anchor to the bottom of this task-list column (stacked upward)
          — not a global bottom-right overlay. The user-avatar chip that used
          to live in a sibling footer has moved out into layout/Sidebar.tsx,
          which now owns the sidebar's bottom chrome. */}
      <ToastHost bus={toastBus} />
    </section>
  );
};

// 统一视图两个面板之间的分隔槽。高度恒定 —— 之前只在"两半都有内容"时渲染
// 把手、其余状态靠 margin 补间距，折叠/展开时 20px ↔ 8px 来回跳。现在空槽
// 也占同样的高度，只是没有把手。
const clampTodayHeight = (value: number) => Math.min(75, Math.max(20, value));

const SectionDivider: React.FC<{
  resizable: boolean;
  height: number;
  onHeightChange: (next: number) => void;
}> = ({ resizable, height, onHeightChange }) => {
  if (!resizable) {
    return <div className="task-list__section-divider is-idle" aria-hidden="true" />;
  }
  return (
    <div className="task-list__section-divider" role="separator" tabIndex={0}
      aria-label="调整今日任务区域高度" aria-orientation="horizontal"
      aria-valuemin={20} aria-valuemax={75} aria-valuenow={height}
      onPointerDown={event => {
        if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const divider = event.currentTarget;
        if (!divider.hasPointerCapture(event.pointerId)) return;
        const bounds = divider.parentElement?.getBoundingClientRect();
        if (bounds?.height) {
          onHeightChange(clampTodayHeight(
            Math.round((event.clientY - bounds.top) * 100 / bounds.height)));
        }
      }}
      onKeyDown={event => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        const step = event.key === 'ArrowUp' ? -5 : 5;
        onHeightChange(clampTodayHeight(height + step));
      }}>
      <span aria-hidden="true">⠿</span>
    </div>
  );
};

// ----- Task row (with SubTask nesting) -----

/** Count the descendants of `rootId` within `all` (the deleted slice in the
 *  已删除 view). Walks the parent_id tree downward; O(n) per root but n is
 *  the deleted slice, which stays small. Used for the "N 子任务" chip on a
 *  DeletedRow so the user knows restoring a root brings back its branch. */
function countDescendants(all: Todo[], rootId: ULID): number {
  const byParent = new Map<string, Todo[]>();
  for (const t of all) {
    if (!t.parentId) continue;
    const arr = byParent.get(t.parentId);
    if (arr) arr.push(t);
    else byParent.set(t.parentId, [t]);
  }
  let n = 0;
  const stack = [rootId];
  while (stack.length) {
    const pid = stack.pop()!;
    for (const c of byParent.get(pid) ?? []) {
      n++;
      stack.push(c.id);
    }
  }
  return n;
}

// Sort a slice of todos by the user's chosen key. Manual order is persisted
// per parent; older records without displayOrder fall back to creation time.
const PRIORITY_WEIGHT: Record<Todo['priority'], number> = { 'very-high': 5, high: 4, medium: 3, low: 2, 'very-low': 1 };

function sortTodos(todos: Todo[], sort: SortKey): Todo[] {
  // Slice first so we never mutate the hook's cached array.
  const arr = todos.slice();
  switch (sort) {
    case 'manual':
      arr.sort((a, b) =>
        (a.displayOrder ?? 0) - (b.displayOrder ?? 0) ||
        a.createdAt - b.createdAt ||
        a.id.localeCompare(b.id));
      break;
    case 'alpha':
      arr.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'zh-Hans-CN', { numeric: true, sensitivity: 'base' }));
      break;
    case 'created':
      arr.sort((a, b) => b.createdAt - a.createdAt);
      break;
    case 'due':
      // Soonest first; no due date sinks to the bottom of the branch.
      arr.sort((a, b) => {
        if (a.dueAt == null && b.dueAt == null) return 0;
        if (a.dueAt == null) return 1;
        if (b.dueAt == null) return -1;
        return a.dueAt - b.dueAt;
      });
      break;
    case 'priority':
      arr.sort((a, b) =>
        (b.kind === 'group' ? 0 : PRIORITY_WEIGHT[b.priority]) - (a.kind === 'group' ? 0 : PRIORITY_WEIGHT[a.priority]));
      break;
  }
  return arr;
}

type TaskDropPosition = 'before' | 'inside' | 'after' | 'invalid';

function isTodoDescendant(all: Todo[], candidateId: string | null, ancestorId: string): boolean {
  if (!candidateId) return false;
  const byId = new Map(all.map((todo) => [todo.id, todo] as const));
  let current = byId.get(candidateId)?.parentId ?? null;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = byId.get(current)?.parentId ?? null;
  }
  return false;
}

/** Walk the allTodos list to find direct subtasks of `parent`. SubTasks are
 *  tasks whose parentId points at `parent`. We filter in renderer code (not
 *  repo) so the entire SubTask subtree is computed from the already-fetched
 *  todo list without an extra round-trip per parent. The result is sorted by
 *  the current sort key (same comparator as root tasks) so a nested branch
 *  reads in the same order as the top-level list. */
function subtasksOf(allTodos: Todo[], parent: ULID, sort: SortKey): Todo[] {
  return sortTodos(allTodos.filter((t) => t.parentId === parent), sort);
}

const TaskBranch: React.FC<{
  todo: Todo;
  depth: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  allTodos: Todo[];
  sort: SortKey;
  getExpanded: (id: string) => boolean;
  toggleExpanded: (id: string) => void;
  archivedView: boolean;
  /** startOfToday() — 传给 TaskRow 用于判断行内是否展示今日图标 */
  todayKey: string;
  /** 上半区节点集合（今日叶子 + 祖先链）；用于祖先任务行内强制展示今日图标 */
  shownSet: Set<string>;
  onCycle: (next: TodoStatus) => Promise<void>;
  onDelete: (id: string) => void;
  onRestore: (id: string) => void;
  /** 创建子任务 —— 返回 true 表示 IPC 成功，调用方已展开父节点 + refresh。
   *  返回 false 表示失败，SubtaskCreateRow 保留 draft 并展示 is-error。 */
  onCreateSubtask: (parentId: string, title: string, kind: TodoKind) => Promise<boolean>;
  /** 下半区行尾 "+ 今日" 按钮（仅下半区 TaskBranch 传；上半区 PlannedBranch 不传） */
  onPlanToday?: (id: string) => Promise<void>;
  /** 下半区把已计划任务的 "+ 今日" 切成"今天不做了"用 */
  onUnplan?: (id: string) => Promise<void>;
  draggingId?: string | null;
  onDragStart?: (id: string) => void;
  onDragEnd?: () => void;
  onDropAt?: (draggedId: string, targetId: string, position: TaskDropPosition) => void;
}> = ({ todo, depth, selectedId, onSelect, allTodos, sort, getExpanded, toggleExpanded, archivedView, todayKey, shownSet, onCycle, onDelete, onRestore, onCreateSubtask, onPlanToday, onUnplan, draggingId, onDragStart, onDragEnd, onDropAt }) => {
  const children = subtasksOf(allTodos, todo.id, sort);
  const hasSubtasks = children.length > 0;
  const trackedChildren = children.filter(c => c.kind !== 'group');
  const doneCount = trackedChildren.filter(c => c.status === 'done').length;
  const expanded = getExpanded(todo.id);

  // —— Inline "add subtask" UI state ——
  // 提升到 TaskBranch：(a) 叶子任务也要能创建子任务，没有 children ul 可挂；
  // (b) creating 时让 TaskRow 知道当前是"展开状态"，CSS 把 + 按钮常驻。
  // (c) 创建后需要保留 creating=true + 清空 draft 让用户连续创建。
  const [creating, setCreating] = useState<TodoKind | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const handleAddClick = useCallback((kind: TodoKind) => {
    if (busy) return;
    setCreating(kind);
    // 如果父节点已经有 children 但被折叠，先展开让 input 行可见。
    if (hasSubtasks && !expanded) toggleExpanded(todo.id);
  }, [busy, hasSubtasks, expanded, toggleExpanded, todo.id]);

  const handleSubmit = useCallback(async (kind: TodoKind): Promise<boolean> => {
    const title = draft.trim();
    if (!title) {
      // 空标题：保留 draft，让 SubtaskCreateRow 闪一下 is-error。
      return false;
    }
    if (busy) return false;
    setBusy(true);
    try {
      const ok = await onCreateSubtask(todo.id, title, kind);
      if (ok) {
        setDraft('');
        // creating 保持 true：input 节点不卸载，焦点自然保留，连续创建无感。
      }
      return ok;
    } finally {
      setBusy(false);
    }
  }, [draft, busy, todo.id, onCreateSubtask]);

  const handleCancel = useCallback(() => {
    setCreating(null);
    setDraft('');
  }, []);

  return (
    <>
      <TaskRow
        todo={todo}
        active={todo.id === selectedId}
        onSelect={onSelect}
        onCycle={onCycle}
        hasSubtasks={hasSubtasks}
        subtaskCount={trackedChildren.length}
        subtaskDoneCount={doneCount}
        subtasksExpanded={expanded}
        onToggleSubtasks={() => toggleExpanded(todo.id)}
        archivedView={archivedView}
        creating={creating}
        onAddSubtask={archivedView ? undefined : handleAddClick}
        onDelete={() => onDelete(todo.id)}
        onRestore={() => onRestore(todo.id)}
        todayKey={todayKey}
        onTogglePlan={() => {
          if (todo.plannedFor === todayKey) {
            if (onUnplan) void onUnplan(todo.id);
          } else if (onPlanToday) {
            void onPlanToday(todo.id);
          }
        }}
        draggingId={draggingId}
        dropDisabled={Boolean(draggingId) && isTodoDescendant(allTodos, todo.id, draggingId!)}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDropAt={onDropAt}
      />
      {((hasSubtasks && expanded) || (!archivedView && creating)) && (
        <ul className="task-branch__children">
          {!archivedView && creating && (
            <SubtaskCreateRow kind={creating} draft={draft} busy={busy} onChange={setDraft}
              onSubmit={handleSubmit} onCancel={handleCancel} />
          )}
          {expanded && children.map((c) => (
            <TaskBranch
              key={c.id}
              todo={c}
              depth={depth + 1}
              selectedId={selectedId}
              onSelect={onSelect}
              allTodos={allTodos}
              sort={sort}
              getExpanded={getExpanded}
              toggleExpanded={toggleExpanded}
              archivedView={archivedView}
              todayKey={todayKey}
              shownSet={shownSet}
              onCycle={async (next) => {
                await window.todoList.todo.update(c.id, { status: next });
              }}
              onDelete={onDelete}
              onRestore={onRestore}
              onCreateSubtask={onCreateSubtask}
              onPlanToday={onPlanToday}
              draggingId={draggingId}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onDropAt={onDropAt}
            />
          ))}
        </ul>
      )}
    </>
  );
};

/** PlannedBranch —— 今日待办上半区的递归组件。
 *
 *  与 TaskBranch 不同：
 *  - children 列表被切两半：shownChildren（已在今日）渲染成正常 TaskBranch，
 *    peerChildren（兄弟里未计划）渲染成 chip。chip 折叠态来自 getPeerExpanded。
 *  - 行尾剔除按钮：仅"本行自身 plannedFor === todayKey"时显示（祖先行不显示，
 *    因为祖先没有 plannedFor —— 它只是因为子被安排了才出现在这里）。
 *  - 不显示"添加子任务"按钮（planning 是上下文行为，不是行内微交互；
 *    用户从下半区添加子任务会更自然）。
 */
const PlannedBranch: React.FC<{
  todo: Todo;
  depth: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  allTodos: Todo[];
  sort: SortKey;
  getExpanded: (id: string) => boolean;
  toggleExpanded: (id: string) => void;
  todayKey: string;
  shownSet: Set<string>;
  getPeerExpanded: (id: string) => boolean;
  togglePeerExpanded: (id: string) => void;
  onCycle: (next: TodoStatus) => Promise<void>;
  onDelete: (id: string) => void;
  onUnplan: (id: string) => Promise<void>;
  onCreateSubtask: (parentId: string, title: string, kind: TodoKind) => Promise<boolean>;
  draggingId?: string | null;
  onDragStart?: (id: string) => void;
  onDragEnd?: () => void;
  onDropAt?: (draggedId: string, targetId: string, position: TaskDropPosition) => void;
}> = ({ todo, depth, selectedId, onSelect, allTodos, sort, getExpanded, toggleExpanded, todayKey, shownSet, getPeerExpanded, togglePeerExpanded, onCycle, onDelete, onUnplan, onCreateSubtask, draggingId, onDragStart, onDragEnd, onDropAt }) => {
  const children = subtasksOf(allTodos, todo.id, sort);
  const shownChildren = children.filter((c) => shownSet.has(c.id));
  const trackedChildren = children.filter(c => c.kind !== 'group');
  const peerChildren = children.filter((c) => !shownSet.has(c.id));
  const hasShownChildren = shownChildren.length > 0;
  const hasPeerChildren = peerChildren.length > 0;

  // 展开/折叠：祖先任务强制展开（让今日叶子可见）；叶子任务 hasShownChildren 永远 false。
  // 如果任务只有"自身被安排"且没有 shown children，整个行就是叶子，不需要 children ul。
  const expanded = getExpanded(todo.id);

  // —— Inline "add subtask" UI state ——
  // 上半区与下半区保持一致：叶子任务也能创建子任务；creating=true 时 + 按钮常驻，
  // SubtaskCreateRow 挂在 TaskRow 下方的子任务列表里（深度 +1）。
  const [creating, setCreating] = useState<TodoKind | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const handleAddClick = useCallback((kind: TodoKind) => {
    if (busy) return;
    setCreating(kind);
    if ((hasShownChildren || hasPeerChildren) && !expanded) toggleExpanded(todo.id);
  }, [busy, hasShownChildren, hasPeerChildren, expanded, toggleExpanded, todo.id]);

  const handleSubmit = useCallback(async (kind: TodoKind): Promise<boolean> => {
    const title = draft.trim();
    if (!title) return false;
    if (busy) return false;
    setBusy(true);
    try {
      const ok = await onCreateSubtask(todo.id, title, kind);
      if (ok) {
        setDraft('');
        if (!getPeerExpanded(todo.id)) togglePeerExpanded(todo.id);
      }
      return ok;
    } finally {
      setBusy(false);
    }
  }, [draft, busy, todo.id, onCreateSubtask, getPeerExpanded, togglePeerExpanded]);

  const handleCancel = useCallback(() => {
    setCreating(null);
    setDraft('');
  }, []);

  // 仅自身今日 = 可剔除；否则仅作为祖先展示。
  return (
    <>
      <TaskRow
        todo={todo}
        active={todo.id === selectedId}
        onSelect={onSelect}
        onCycle={onCycle}
        hasSubtasks={hasShownChildren || hasPeerChildren}
        subtaskCount={trackedChildren.length}
        subtaskDoneCount={trackedChildren.filter(c => c.status === 'done').length}
        subtasksExpanded={expanded}
        onToggleSubtasks={() => toggleExpanded(todo.id)}
        archivedView={false}
        creating={creating}
        onAddSubtask={handleAddClick}
        onDelete={() => onDelete(todo.id)}
        onRestore={() => { /* never used in planned section */ }}
        todayKey={todayKey}
        onTogglePlan={() => {
          if (todo.plannedFor === todayKey) {
            void onUnplan(todo.id);
          }
        }}
        draggingId={draggingId}
        dropDisabled={Boolean(draggingId) && isTodoDescendant(allTodos, todo.id, draggingId!)}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDropAt={onDropAt}
      />
      {(creating || (expanded && hasShownChildren)) && (
        <ul className="task-branch__children">
          {creating && (
            <SubtaskCreateRow kind={creating} draft={draft} busy={busy} onChange={setDraft}
              onSubmit={handleSubmit} onCancel={handleCancel} />
          )}
          {expanded && shownChildren.map((c) => (
            <PlannedBranch
              key={`shown-${c.id}`}
              todo={c}
              depth={depth + 1}
              selectedId={selectedId}
              onSelect={onSelect}
              allTodos={allTodos}
              sort={sort}
              getExpanded={getExpanded}
              toggleExpanded={toggleExpanded}
              todayKey={todayKey}
              shownSet={shownSet}
              getPeerExpanded={getPeerExpanded}
              togglePeerExpanded={togglePeerExpanded}
              onCycle={async (next) => {
                await window.todoList.todo.update(c.id, { status: next });
              }}
              onDelete={onDelete}
              onUnplan={onUnplan}
              onCreateSubtask={onCreateSubtask}
              draggingId={draggingId}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onDropAt={onDropAt}
            />
          ))}
        </ul>
      )}
      {/* 兄弟折叠 chip —— 显示在已展示子任务之后，避免与 children ul 抢占缩进。 */}
      {expanded && hasPeerChildren && (
        <li
          className="task-row task-row__peer-chip-row"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="task-row__peer-chip"
            aria-expanded={getPeerExpanded(todo.id)}
            onClick={() => togglePeerExpanded(todo.id)}
            title={getPeerExpanded(todo.id) ? '收起子任务' : `展开 ${peerChildren.length} 个未计划子任务`}
          >
            <ChevronGlyph open={getPeerExpanded(todo.id)} />
            {getPeerExpanded(todo.id) ? '收起' : `${peerChildren.length} 个子任务`}
          </button>
        </li>
      )}
      {expanded && getPeerExpanded(todo.id) && peerChildren.length > 0 && (
        <ul className="task-branch__children task-branch__children--peers">
          {peerChildren.map((c) => (
            <TaskBranch
              key={`peer-${c.id}`}
              todo={c}
              depth={depth + 1}
              selectedId={selectedId}
              onSelect={onSelect}
              allTodos={allTodos}
              sort={sort}
              getExpanded={getExpanded}
              toggleExpanded={toggleExpanded}
              archivedView={false}
              todayKey={todayKey}
              shownSet={shownSet}
              onCycle={async (next) => {
                await window.todoList.todo.update(c.id, { status: next });
              }}
              onDelete={onDelete}
              onRestore={() => { /* unused */ }}
              onCreateSubtask={onCreateSubtask}
              onPlanToday={async () => { await window.todoList.todo.update(c.id, { plannedFor: todayKey }); }}
              draggingId={draggingId}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onDropAt={onDropAt}
            />
          ))}
        </ul>
      )}
      {/* 上半区不再单独渲染"从今日剔除"按钮 —— 已统一到 TaskRow 行尾的
          + 今日 toggle 按钮（is-active 时实心，aria-label="今天不做了"）。 */}
    </>
  );
};

const TaskRow: React.FC<{
  todo: Todo;
  active: boolean;
  onSelect: (id: string) => void;
  onCycle: (next: TodoStatus) => Promise<void>;
  hasSubtasks: boolean;
  subtaskCount: number;
  subtaskDoneCount: number;
  subtasksExpanded: boolean;
  onToggleSubtasks: () => void;
  archivedView: boolean;
  onDelete: () => void;
  onRestore: () => void;
  creating?: TodoKind | null;
  onAddSubtask?: (kind: TodoKind) => void;
  /** startOfToday() —— 用于判断本行是否今日；上半区祖先任务行强制显示图标 */
  todayKey: string;
  /** 上半区节点（或下半区祖先已被展示）传 true，行内强制显示今日图标 */
  showPlannedIcon?: boolean;
  /** Toggle plan/unplan for THIS row. Provided in both upper and lower
      sections so the unified button below can flip state either way. */
  onTogglePlan?: () => void;
  draggingId?: string | null;
  dropDisabled?: boolean;
  onDragStart?: (id: string) => void;
  onDragEnd?: () => void;
  onDropAt?: (draggedId: string, targetId: string, position: TaskDropPosition) => void;
  /** Hide the SubTask expand/collapse chevron button (and disable the
   *  double-click-to-toggle affordance on the row). The 上半区 "今日待办"
   *  uses this — its descendants are always shown, the chevron would only
   *  be visual noise. The 下半区 keeps the toggle so the user can collapse
   *  a busy branch on demand. */
}> = ({ todo, active, onSelect, onCycle, hasSubtasks, subtaskCount, subtaskDoneCount, subtasksExpanded, onToggleSubtasks, archivedView, onDelete, onRestore, creating, onAddSubtask, todayKey, onTogglePlan, draggingId, dropDisabled, onDragStart, onDragEnd, onDropAt }) => {
  const isGroup = todo.kind === 'group';
  const st = todo.status;
  // Terminal/voided states recede (icon mutes, title strikes); blocked is still
  // active but flagged. Each off-default status gets its own row class so the
  // list reads at a glance: done = cleared, cancelled = voided, blocked = needs attention.
  const recede = st === 'done' || st === 'cancelled';
  const statusCls = st === 'done' ? ' is-done' : st === 'cancelled' ? ' is-cancelled' : st === 'blocked' ? ' is-blocked' : '';
  const creatingCls = creating ? ' is-creating-subtask' : '';
  const isSelfPlanned = todo.plannedFor === todayKey;
  const statusTime = isGroup ? null
    : todo.status === 'done' ? todo.doneAt ?? todo.updatedAt
    : todo.status === 'cancelled' ? todo.cancelledAt ?? todo.updatedAt
    : null;
  // is-planned class is kept off the row (no longer drives a row tint,
  // see CSS — visual grouping is done by the planned-section / other-
  // section headings). The class still lives here in case future styling
  // wants to hook it.
  const plannedCls = '';
  const [dropPosition, setDropPosition] = useState<TaskDropPosition | null>(null);
  const canDrag = !archivedView && !todo.archivedAt && Boolean(onDropAt);
  const canDrop =
    canDrag &&
    Boolean(draggingId) &&
    draggingId !== todo.id &&
    !dropDisabled;
  return (
    <li
      role="button"
      tabIndex={0}
      className={`task-row${active ? ' is-active' : ''}${statusCls}${creatingCls}${plannedCls}${draggingId === todo.id ? ' is-dragging' : ''}${dropPosition ? ' is-drop-target' : ''}`}
      data-priority={isGroup ? undefined : todo.priority || 'very-low'}
      data-drop-position={dropPosition ?? undefined}
      onClick={() => onSelect(todo.id)}
      onDoubleClick={(e) => {
        // Double-click toggles expand/collapse WITHOUT deselecting/navigating
        // away — the first click already selected the row.
        if (hasSubtasks) {
          e.stopPropagation();
          onToggleSubtasks();
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSelect(todo.id);
        // Quick delete: Delete/Backspace on a focused row.
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          onDelete();
        }
      }}
      draggable={canDrag}
      onDragStart={(e) => {
        if (!canDrag) return;
        setDropPosition(null);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', todo.id);
        onDragStart?.(todo.id);
      }}
      onDragEnd={() => {
        setDropPosition(null);
        onDragEnd?.();
      }}
      onDragOver={(e) => {
        if (!draggingId || draggingId === todo.id) return;
        if (dropDisabled) {
          setDropPosition('invalid');
          e.dataTransfer.dropEffect = 'none';
          return;
        }
        if (!canDrop) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const rect = e.currentTarget.getBoundingClientRect();
        const next: TaskDropPosition = e.clientY < rect.top + rect.height / 3
          ? 'before'
          : e.clientY > rect.bottom - rect.height / 3
            ? 'after'
            : 'inside';
        if (next !== dropPosition) setDropPosition(next);
      }}
      onDragLeave={(e) => {
        if (!draggingId) return;
        const next = e.relatedTarget;
        if (next instanceof Node && e.currentTarget.contains(next)) return;
        setDropPosition(null);
      }}
      onDrop={(e) => {
        if (!canDrop || !draggingId || !dropPosition || dropPosition === 'invalid') return;
        e.preventDefault();
        e.stopPropagation();
        const position = dropPosition;
        setDropPosition(null);
        onDropAt?.(draggingId, todo.id, position);
      }}
    >
      <div className="task-row__main">
        <div className="task-row__title-line">
          {canDrag && (
            <span className="task-row__drag-handle" title="拖动调整位置" aria-hidden="true">
              <IconGripVertical size={12} />
            </span>
          )}
          {/* Glyph: leaf tasks get a document icon; tasks WITH subtasks get
              a folder-style icon of the same 14×14 stroke family so the
              tree reads as one icon set. Done tasks mute. */}
          <span className={`task-row__icon${isGroup ? ' task-row__icon--group' : ''}`} role={isGroup ? 'img' : undefined}
            aria-label={isGroup ? '分组' : undefined} title={isGroup ? '分组（不跟踪）' : undefined} aria-hidden={!isGroup}>
            {hasSubtasks || isGroup ? <IconFolder size={14} muted={recede} /> : <TaskGlyph done={recede} />}
          </span>
          <span className="task-row__title" title={todo.title || '(无标题)'}>{todo.title || '(无标题)'}</span>
          {/* 今日状态指示不再在行内以图标方式展示 —— 改为让下方的
              "+ 今日" 按钮同时承担 toggle：实心 = 已加入今日，空心 = 未加入。
              这样上下半区不需要靠一个重复的小绿点区分。 */}
          {hasSubtasks && (
            <button
              type="button"
              className="task-row__toggle"
              aria-label={subtasksExpanded ? '折叠子任务' : '展开子任务'}
              aria-expanded={subtasksExpanded}
              title={subtasksExpanded ? '折叠子任务' : '展开子任务'}
              onClick={(e) => {
                e.stopPropagation();
                onToggleSubtasks();
              }}
            >
              <ChevronGlyph open={subtasksExpanded} />
            </button>
          )}
          {!hasSubtasks && <span className="task-row__toggle-spacer" aria-hidden="true" />}
          {/* 状态选择器推到行尾，margin-left:auto 让标题左侧不被挤。 */}
          {!isGroup && <StatusSelect status={todo.status} onChange={onCycle} variant="icon" />}
          {statusTime !== null && <TaskStatusTime timestamp={statusTime} />}
        </div>
        {/* 第二行：合并旧的 subtitle（优先级/进度/截止/绘图/子任务）+ 行尾
            动作按钮。同一行 flex 布局，左侧元信息（pill 区）、右侧操作。
            pill 区本身可以收缩（min-width:0 + ellipsis），actions 永远
            完整钉在最右。窄行时 pill 区按 fragment 顺序从右向左裁切 —
            优先级、截止日始终排在 fragment 前部，最后才被裁。 */}
        <div className="task-row__meta-line">
          <div className="task-row__meta-pills">
            <Subtitle todo={todo} subtaskCount={subtaskCount} subtaskDoneCount={subtaskDoneCount} />
          </div>
          {(!recede || archivedView) && <div className="task-row__actions">
            {/* 今日 toggle 按钮 —— 上下半区都显示（onTogglePlan 存在时）。
                实心 = 当前已加入今日；空心 = 未加入。
                点击根据当前状态切换：
                  - 未加入 → 加入今日（tooltip 预告下一步 = 切到"今天不做了"）
                  - 已加入 → 从今日剔除（tooltip 预告下一步 = 切到"今天要做的"） */}
            {onTogglePlan && !archivedView && !isGroup && (
              <button
                type="button"
                className={`task-row__action task-row__plan-btn${isSelfPlanned ? ' is-active' : ''}`}
                aria-label={isSelfPlanned ? '今天不做了' : '今天要做的'}
                title={isSelfPlanned ? '今天不做了' : '今天要做的'}
                aria-pressed={isSelfPlanned}
                onClick={(e) => {
                  e.stopPropagation();
                  void onTogglePlan();
                }}
              >
                <TodayGlyph planned={isSelfPlanned} />
              </button>
            )}
            {!recede && onAddSubtask && (
              <button
                type="button"
                className={`task-row__action task-row__add-subtask${creating === 'task' ? ' is-current' : ''}`}
                aria-label="添加子任务"
                title="添加子任务"
                onClick={(e) => {
                  e.stopPropagation();
                  onAddSubtask('task');
                }}
              >
                <PlusGlyph />
              </button>
            )}
            {onAddSubtask && isGroup && (
              <button
                type="button"
                className={`task-row__action task-row__add-subgroup${creating === 'group' ? ' is-current' : ''}`}
                aria-label="新增子分组"
                title="新增子分组"
                onClick={(e) => {
                  e.stopPropagation();
                  onAddSubtask('group');
                }}
              >
                <IconFolder size={14} />
              </button>
            )}
            {/* Per-row action — 在 active 列表是 quick delete；归档视图是 restore。 */}
            {archivedView ? (
              <button
                type="button"
                className="task-row__action task-row__restore"
                aria-label="恢复任务"
                title="恢复（移回归档前）"
                onClick={(e) => {
                  e.stopPropagation();
                  onRestore();
                }}
              >
                <RestoreGlyph />
              </button>
            ) : (
              <button
                type="button"
                className="task-row__action task-row__delete"
                aria-label="删除任务"
                title="删除"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete();
                }}
              >
                <TrashGlyph />
              </button>
            )}
          </div>}
        </div>
      </div>
      <TaskWorkControls todo={todo} />
    </li>
  );
};

/** 行内"添加子任务"输入行 — 渲染成 <li>，与 TaskRow 共用同一套卡片样式。
 *  层级由父级把它放在哪个容器里决定（和未来的子任务同级），本组件不感知深度。
 *  draft/busy 由父级 TaskBranch 持有，本组件只渲染 UI + 转抛事件。
 *  - 首次 mount 自动 focus（useEffect）
 *  - Enter 提交；Escape、× 按钮或焦点离开整行时取消
 *  - 提交成功时父级清空 draft，input 节点不卸载 → 焦点自然保留，连续创建无感
 *  - 提交失败时（IPC res.ok=false 或空标题）父级保留 draft；本组件展示 is-error
 *    红色边框 + 抖动一次，让用户感知原因并立即修改重试 */
const SubtaskCreateRow: React.FC<{
  kind: TodoKind;
  draft: string;
  busy: boolean;
  onChange: (next: string) => void;
  /** 返回 true = 创建成功；false = 失败（draft 保留，触发 is-error） */
  onSubmit: (kind: TodoKind) => Promise<boolean>;
  onCancel: () => void;
}> = ({ kind, draft, busy, onChange, onSubmit, onCancel }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [showError, setShowError] = useState(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, [kind]);

  const submit = (): void => {
    if (busy) return;
    inputRef.current?.focus();
    void onSubmit(kind).then((ok) => {
      if (!ok) {
        setShowError(true);
        window.setTimeout(() => setShowError(false), 400);
      }
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <li
      className={`task-row task-row__subtask-create${showError ? ' is-error' : ''}`}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) onCancel();
      }}
    >
      <div className="task-row__main">
        <div className="task-row__title-line">
          <span className="task-row__toggle-spacer" aria-hidden="true" />
          <span className="task-row__subtask-type-icon" aria-hidden="true">
            {kind === 'group' ? <IconFolder size={14} /> : <PlusGlyph />}
          </span>
          <input
            ref={inputRef}
            className="task-row__subtask-input"
            type="text"
            placeholder={kind === 'group' ? '添加子分组…（回车创建，Esc 取消）' : '添加子任务…（回车创建，Esc 取消）'}
            value={draft}
            readOnly={busy}
            aria-busy={busy}
            onChange={(e) => {
              onChange(e.target.value);
              if (showError) setShowError(false);
            }}
            onKeyDown={handleKeyDown}
          />
          <button type="button" className="task-row__action task-row__subtask-save"
            aria-label={kind === 'group' ? '保存子分组' : '保存子任务'}
            title={kind === 'group' ? '保存子分组' : '保存子任务'}
            disabled={busy || !draft.trim()} onClick={submit}>
            <IconCheck size={14} />
          </button>
          <button
            type="button"
            className="task-row__action task-row__subtask-cancel"
            aria-label="取消"
            title="取消"
            onClick={(e) => {
              e.stopPropagation();
              onCancel();
            }}
          >
            <SubtaskCancelGlyph />
          </button>
        </div>
      </div>
    </li>
  );
};

const Subtitle: React.FC<{ todo: Todo; subtaskCount: number; subtaskDoneCount: number }> = ({ todo, subtaskCount, subtaskDoneCount }) => {
  const bits: React.ReactNode[] = [];
  const isGroup = todo.kind === 'group';
  // Priority is rendered as a small colored chip next to the other metadata.
  // We render all 5 tiers — including very-low — so an explicit user choice
  // is always visible. The earlier "default ⇒ suppress" logic was for the old
  // "none" priority (which had no chip and was suppressed). The new default
  // is `low`, which still shows a chip; suppressing `very-low` would hide
  // the user's deliberate "this is unimportant" selection and made them
  // think the change didn't persist.
  if (!isGroup && todo.priority) {
    bits.push(
      <span key="p" className={`task-row__prio task-row__prio--${todo.priority}`} title={`优先级：${PRIORITY_LABEL[todo.priority]}`}>
        <span className="task-row__prio-dot" aria-hidden="true" />
        {PRIORITY_LABEL[todo.priority]}
      </span>,
    );
  }
  // 进度以 "X%" pill 紧跟优先级后，按优先级 pill 的色调淡化。Not-started
  // (0%) 不渲染，避免无意义的 "0%" 噪音。
  if (!isGroup && todo.progress > 0) {
    bits.push(
      <span key="prog" className="task-row__progress" title={`进度 ${todo.progress}%`}>
        {todo.progress}%
      </span>,
    );
  }
  if (!isGroup && todo.dueAt) {
    bits.push(
      <span key="d" className="task-row__due">
        <IconCalendar size={11} className="task-row__due-icon" />
        {formatDate(todo.dueAt)}
      </span>,
    );
  }
  if (todo.tags?.length) {
    todo.tags.slice(0, 3).forEach((tag) => bits.push(<span key={`t-${tag}`} className="task-row__tag">#{tag}</span>));
  }
  const documentCount = Object.entries(todo.documentCounts ?? {})
    .filter(([kind]) => kind !== 'progress' && kind !== 'note_md')
    .reduce((total, [, count]) => total + count, 0);
  if (documentCount > 0) {
    bits.push(
      <span key="documents" className="task-row__drawings">
        <IconDoc size={11} className="task-row__drawings-icon" />
        {documentCount}
      </span>,
    );
  }
  // Subtask progress: "done/total". When all subtasks are done the chip
  // uses the success colour so a glance tells you the branch is clear.
  if (!isGroup && subtaskCount > 0) {
    const allDone = subtaskDoneCount === subtaskCount;
    bits.push(
      <span key="sub" className={allDone ? 'task-row__sub--done' : undefined}>
        {subtaskDoneCount}/{subtaskCount} 子任务
      </span>,
    );
  }
  // 没 metadata 时不渲染任何节点 — 让 meta-line 只显示右边的动作按钮。
  if (bits.length === 0) return null;
  // Subtitle 直接返回 fragment，每个 pill 是 meta-line 的直接子节点：
  //   - flex container 可以正确处理
  //   - container query 选择器直接命中（不需要穿透 wrapper）
  //   - 没有"wrapper 收缩到 0"这个中间层 bug
  return <>{bits}</>;
};

const PRIORITY_LABEL: Record<NonNullable<Todo['priority']>, string> = {
  'very-high': '极高',
  high: '高',
  medium: '中',
  low: '低',
  'very-low': '极低',
};

// ----- Glyphs -----

const ChevronGlyph: React.FC<{ open: boolean }> = ({ open }) => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"
    style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform .12s' }}>
    <path d="M4 2L8 6L4 10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

// TaskGlyph — a document/file glyph. 14×14, fill+stroke pattern (soft accent
// fill, accent stroke, 1px stroke). `done` mutes the glyph so completed
// tasks visually recede.
const TaskGlyph: React.FC<{ done: boolean }> = ({ done }) => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M3.5 1.5h6L12.5 4.5v10a.5.5 0 01-.5.5h-8.5a.5.5 0 01-.5-.5v-12.5a.5.5 0 01.5-.5z"
      fill={done ? 'transparent' : 'var(--accent-primary-soft)'}
      stroke={done ? 'var(--fg-muted)' : 'var(--accent-primary)'}
      strokeWidth="1" />
    <path d="M9 1.5V4.5h3"
      fill="none"
      stroke={done ? 'var(--fg-muted)' : 'var(--accent-primary)'}
      strokeWidth="1" strokeLinejoin="round" />
  </svg>
);

const PlusGlyph: React.FC = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

// TodayGlyph lives in components/TodayGlyph.tsx — shared with TodoEditorPane.

// Cancel — × glyph matching the 14×14 stroke family of PlusGlyph / TrashGlyph.
const SubtaskCancelGlyph: React.FC = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

const TrashGlyph: React.FC = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M3 4.5h10M6.5 4.5V3.2a.5.5 0 01.5-.5h2a.5.5 0 01.5.5v1.3M5 4.5l.6 8.3a.5.5 0 00.5.5h3.8a.5.5 0 00.5-.5L11 4.5"
      stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </svg>
);

// Restore (un-archive) — a box-with-up-arrow, the inverse of archiving.
const RestoreGlyph: React.FC = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M8 11.5V3.8M8 3.8L5 6.8M8 3.8L11 6.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    <path d="M3 10v2.2a.8.8 0 00.8.8h8.4a.8.8 0 00.8-.8V10"
      stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
  </svg>
);

const ExpandAllGlyph: React.FC = () => (
  // Double downward chevron — "open every branch downward".
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M4 5l4 4 4-4M4 9.5l4 4 4-4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const CollapseAllGlyph: React.FC = () => (
  // Double upward chevron — "fold every branch upward".
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M4 11l4-4 4 4M4 6.5l4-4 4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

// DeletedRow — a flat row in the 已删除 recovery bin. Simpler than TaskRow:
// no tree nesting (delete() cascades to the subtree, so only deletion-roots
// are shown), no status-cycle button. The single action is 恢复 (clears
// deleted_at on the whole subtree via repo.restore). Shows a "N 子任务" chip
// when the deleted branch had descendants so the user knows restore brings
// them all back. Reuses task-row styling so the bin reads as the same list.
const DeletedRow: React.FC<{
  todo: Todo;
  active: boolean;
  descendantCount: number;
  onSelect: (id: string) => void;
  onRestore: (id: string) => void;
}> = ({ todo, active, descendantCount, onSelect, onRestore }) => {
  const isGroup = todo.kind === 'group';
  return (
    <li
      role="button"
      tabIndex={0}
      className={`task-row${active ? ' is-active' : ''}`}
      data-priority={isGroup ? undefined : todo.priority || 'very-low'}
      onClick={() => onSelect(todo.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSelect(todo.id);
      }}
    >
      <div className="task-row__main">
        <div className="task-row__title-line">
          <span className={`task-row__icon${isGroup ? ' task-row__icon--group' : ''}`} aria-hidden="true">
            {isGroup ? <IconFolder size={14} /> : <TaskGlyph done={false} />}
          </span>
          <span className="task-row__title">{todo.title || '(无标题)'}</span>
          <span className="task-row__deleted-time">{formatDateTime(todo.deletedAt)}</span>
        </div>
        <div className="task-row__meta-line">
          {descendantCount > 0 && (
            <span className="task-row__sub--done">{descendantCount} 子任务</span>
          )}
          <div className="task-row__actions">
            <button
              type="button"
              className="task-row__action task-row__restore task-row__restore--bin"
              aria-label="恢复任务"
              title="恢复（移回列表）"
              onClick={(e) => {
                e.stopPropagation();
                onRestore(todo.id);
              }}
            >
              <RestoreGlyph />
            </button>
          </div>
        </div>
      </div>
    </li>
  );
};

function filterToRepoFilter(f: ListFilter): Parameters<typeof window.todoList.todo.list>[0] {
  switch (f.kind) {
    case 'all': return {};
    // 'today' / 'non-today' 是 UI 层的视图选择（基于 plannedFor 与今日日期的
    // 比较），不参与 repo 层 query —— 这里返回 {} 让 repo 返回所有 active
    // 任务，由本组件按 filter.kind 在派生数据时分桶渲染。
    case 'today': return {};
    case 'non-today': return {};
    case 'archived': return { archivedOnly: true };
    case 'deleted': return { deletedOnly: true };
    case 'status': return { status: [f.status as TodoStatus] };
    case 'priority': return { priority: [f.priority as Todo['priority']] };
    default:
      // Exhaustive — future filter kinds should land here.
      return {};
  }
}

function formatDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
/** Full timestamp for the 已删除 bin — the deletion moment matters (sorted
 *  by it), so show date + HH:MM, not just the M/D used for due dates. */
function formatDateTime(ms: number | null): string {
  if (!ms) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
