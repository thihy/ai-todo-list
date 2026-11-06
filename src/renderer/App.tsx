// App shell. The main area is a master-detail layout: task list (left) +
// task detail (right); the resident AI panel sits further right and collapses
// to a rail. Settings is a modal (not a route pane), opened from the bottom-left
// user chip or the 菜单 button. View switching (今日 / 非今日 / 全部) lives in
// the task-list pane's own header tabs — no separate Sidebar rail.

import React, { useEffect, useState, useCallback, Suspense } from 'react';
import { ErrorBoundary } from './ErrorBoundary';
import { Topbar } from './layout/Topbar';
import { Sidebar } from './layout/Sidebar';
import { Statusbar } from './layout/Statusbar';
import { AIPanel } from './layout/AIPanel';
import { useToastBus } from './components/Toast';
import { CommandPaletteHost } from './components/CommandPalette';
// SettingsModal pulls the whole settings UI tree (ModelPane + CustomProviders-
// Editor + the other config panes + useSettings). It's only opened
// occasionally — keep it out of the initial bundle.
const SettingsModal = React.lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })),
);
import {
  PlanGuideModal,
  todayDateKey,
} from './components/PlanGuideModal';
import { Composer, type ExternalAiSubmitDetail } from './components/Composer';
import { DRAWING_AI_SUBMIT_EVENT } from './drawing/annotations';
import { TodoListPane } from './panes/TodoListPane';
import { TaskListPanel } from './layout/TaskListPanel';
import type { Todo, TodoKind } from '../shared/todo-types';
// TodoEditorPane is the task-detail body. Only rendered when the user has
// actually selected a task — split it off so the typical cold-start (no
// selection yet) doesn't pay for its dependencies (MarkdownEditor +
// DocumentsView chains).
const TodoEditorPane = React.lazy(() =>
  import('./panes/TodoEditorPane').then((m) => ({ default: m.TodoEditorPane })),
);
// StatsPane is a separate top-level view; pulling Excalidraw-adjacent
// deps isn't worth it for a route most users only open occasionally.
const StatsPane = React.lazy(() =>
  import('./panes/StatsPane').then((m) => ({ default: m.StatsPane })),
);
// Lazy-load DocumentsView: it statically pulls MarkdownEditor + the mermaid
// dependency tree, which is heavy and only needed in the fullscreen-doc route.
// Splitting it off the entry chunk keeps cold start on the todo-list shell.
const DocumentsView = React.lazy(() =>
  import('./components/DocumentsView').then(m => ({ default: m.DocumentsView })),
);
import { PaneDivider } from './components/PaneDivider';
import { IconCheck, IconChevronRight } from './components/icons';
import { usePaneWidths } from './hooks/usePaneWidths';
import { usePaneVisibility } from './hooks/useResponsiveLayout';
import { parseHash, routeToHash, type Route, type ListFilter, type SortKey } from './router';
import { useAppEvent, useTodo, useSettings } from './hooks/useTodoListApi';
import { emitDataChanged } from './data-bus';
import { IconFullscreenExit } from './components/icons';

const AI_OPEN_KEY = 'todo-list.aiOpen';
const LIST_OPEN_KEY = 'todo-list.listOpen';
const MIGRATION_KEY = 'todo-list.responsiveLayout.migrated.v1';

/**
 * 一次性迁移：旧版响应式布局的折叠语义是"整个面板消失"，用户以为是
 * "关闭"功能，localStorage 大量被存成 "0"。新版折叠 = 折叠成 rail
 * （可逆状态，有视觉入口），默认应该是展开。这两个语义不能直接迁移，
 * 否则老用户启动后看到 AI 和列表始终是折叠态，体验很差。
 *
 * 这个函数本身幂等：标记位 `MIGRATION_KEY` 保证只迁移一次。已迁移过
 * 的用户继续按新语义持久化自己的折叠偏好（手动折叠 = 持久偏好）。
 *
 * 关键：迁移函数必须在 useEffect 里调用（而不是模块顶层），因为 React
 * Fast Refresh 会保留组件 state —— 如果迁移只在模块顶层跑，state 还
 * 是 false，useEffect 又会把 false 写回 localStorage，迁移等于没做。
 */
function runLegacyCollapseMigration(): boolean {
  try {
    if (localStorage.getItem(MIGRATION_KEY) === '1') return false;
    localStorage.removeItem(AI_OPEN_KEY);
    localStorage.removeItem(LIST_OPEN_KEY);
    localStorage.setItem(MIGRATION_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

type View = 'list' | 'stats';

function deriveView(route: Route): View {
  switch (route.name) {
    case 'stats':
      return 'stats';
    default:
      return 'list'; // home, list, todo, settings, ai
  }
}

export const App: React.FC = () => {
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash));
  const toast = useToastBus();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [composing, setComposing] = useState<TodoKind | null>(null);
  const [pendingAiSubmits, setPendingAiSubmits] = useState<ExternalAiSubmitDetail[]>([]);
  const [listFilter, setListFilter] = useState<ListFilter>({ kind: 'all' });
  const [listSort, setListSort] = useState<SortKey>('alpha');
  // Fullscreen document mode: hides the task list + basic-info/links/activity
  // chrome, keeps the AI panel. The DocumentsView's tab bar shows an exit
  // button (IconFullscreenExit) so the user can drop back out.
  const [fullscreenTodoId, setFullscreenTodoId] = useState<string | null>(null);
  // Per-task active document tab. Lives in App (not in DocumentsView) because
  // entering fullscreen unmounts the normal-mode DocumentsView and mounts a
  // fresh fullscreen-mode one — without lifting state, every fullscreen
  // toggle snapped the user back to the first tab of the same task. Keyed
  // by todoId so multiple open tasks keep their own selection.
  const [selectedDocByTodo, setSelectedDocByTodo] = useState<Record<string, string>>({});
  // 面板展开的**初始**用户意图（从 localStorage 读）。实际可见性由下面
  // 的 usePaneVisibility 结合视口宽度推导 —— 这里只提供冷启动的起点。
  const [initialAiOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(AI_OPEN_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [initialListOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LIST_OPEN_KEY) !== '0';
    } catch {
      return true;
    }
  });
  // Resizable panes: AI width persists across restarts. The detail pane is
  // flex:1, so it absorbs the remainder. The task list width is fixed at
  // its persisted value (no drag-resize); the previous 16px grip column on
  // its right edge was removed when the collapse affordance moved INTO the
  // panel header (see TodoListPane + AIPane).
  const { listWidth, aiWidth, setListWidth, setAiWidth } = usePaneWidths();
  // —— 每日计划引导 ——
  // 启动时 + 通知点击都可能弹 PlanGuideModal。settings.dailyPlanReminderTime
  // 和 snoozePlanGuideUntil 都在 useSettings() 里读，patch() 写回。
  const settings = useSettings();
  const [planGuideOpen, setPlanGuideOpen] = useState(false);
  // candidates 缓存：modal 打开那一刻拉一次（避免渲染期间 dataVersion 触发
  // 重渲染时 modal 里列表跳变）。Modal 自己 sortCandidates + slice(12)，
  // 所以即使缓存是全集也没问题。
  const [planCandidates, setPlanCandidates] = useState<Todo[]>([]);
  const todayKey = React.useMemo(() => todayDateKey(), []);

  // 启动时根据 settings 决定是否弹引导。
  // 规则（与 plan-reminder.ts 一致）：
  //   - snoozePlanGuideUntil > now  → 跳过
  //   - lastPlanGuideDate === today → 跳过
  //   - today 已 planned 至少一个 → 不必引导，但仍允许用户主动调起
  //   - 其他情况 → 引导一次
  // settings 是 useSettings() 的返回；data 首次为 null 时 effect 不会跑（避免
  // 在 settings 还没拉到时弹），data 一就绪就重跑。
  useEffect(() => {
    if (!settings.data) return;
    const s = settings.data;
    const now = Date.now();
    const snoozed = s.snoozePlanGuideUntil != null && s.snoozePlanGuideUntil > now;
    const resolvedToday = s.lastPlanGuideDate === todayKey;
    if (snoozed || resolvedToday) return;
    // 已经 planned 了不主动弹 —— 但通知点击 / 用户主动调起路径仍能开。
    void window.todoList.todo.list({}).then((res) => {
      if (!res.ok) return;
      const all = res.data as Todo[];
      const alreadyPlannedToday = all.some((t) => t.plannedFor === todayKey);
      if (alreadyPlannedToday) {
        // 仅写 lastPlanGuideDate，避免明天重复判定同一段 loaded 状态。
        // 失败时仅 toast —— 不会让用户卡在引导界面。
        settings.patch({ lastPlanGuideDate: todayKey }).catch((err: unknown) => {
          const reason = err instanceof Error && err.message ? err.message : '未知错误';
          toast.push({ kind: 'error', message: `保存引导状态失败：${reason}`, ttl: 3000 });
        });
        return;
      }
      // 没有任何活跃任务时不弹——"今天安排些什么？"对空库没意义。仍写
      // lastPlanGuideDate 避免当天反复判定同一段空状态。
      const active = all.filter((t) => t.kind !== 'group' && !t.archivedAt && !t.deletedAt);
      if (active.length === 0) {
        settings.patch({ lastPlanGuideDate: todayKey }).catch(() => {
          /* 空库引导抑制失败不影响主流程，静默 */
        });
        return;
      }
      // 全集作为候选 —— modal 自己排序 + 截前 12。
      setPlanCandidates(active);
      setPlanGuideOpen(true);
    });
    // effect 只在 settings.data 首次就绪 + 今日日期变更时跑。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.data, todayKey]);

  // 通知点击触发：从 main 进程推 `app:plan-guide`，App 重新计算候选并打开 modal。
  const openPlanGuide = () => {
    void window.todoList.todo.list({}).then((res) => {
      if (!res.ok) { toast.push({ kind: 'error', message: res.message ?? '读取待办失败，请重试', ttl: 4000 }); return; }
      setPlanCandidates(
        (res.data as Todo[]).filter(
          (t) => t.kind !== 'group' && !t.archivedAt && !t.deletedAt,
        ),
      );
      setPlanGuideOpen(true);
    }).catch(error => toast.push({ kind: 'error', message: `读取待办失败：${String(error)}`, ttl: 4000 }));
  };
  useAppEvent('app:plan-guide', openPlanGuide);

  useEffect(() => {
    const onHash = () => {
      setHighlightId(null);
      setRoute(parseHash(location.hash));
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Sync the list filter + sort from #/list/<path>?sort=<key> deep links.
  useEffect(() => {
    if (route.name === 'list') {
      setListFilter(route.filter);
      setListSort(route.sort);
    }
  }, [route]);

  // Ctrl-K command palette
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    // Sidebar's brand-header search button dispatches this when the topbar's
    // search button is gone — the topbar is now light/transparent and the
    // brand lives down in the sidebar header (see TodoListPane + layout/Topbar).
    const onOpenPalette = () => setPaletteOpen(true);
    window.addEventListener('app:open-palette', onOpenPalette);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('app:open-palette', onOpenPalette);
    };
  }, []);

  // Esc drops out of fullscreen doc mode (the inverse of clicking the fullscreen icon).
  useEffect(() => {
    if (!fullscreenTodoId) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setFullscreenTodoId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenTodoId]);

  // 手动与自动的可见性统一交给 usePaneVisibility：它内部把"用户意图"
  // （prefers*）和"响应式降级"（按视口宽度）合成最终的 aiVisible /
  // listVisible。直接用 aiVisible / listVisible 渲染，不要用 prefers*。
  // AI 助手和任务列表都设计成"可折叠成 rail"的形态，所以响应式自动
  // 折叠 = 面板永远渲染（要么展开，要么折叠成 rail）。usePaneVisibility
  // 把"用户意图"和"响应式自动折叠"合成最终的 aiOpen / listOpen。
  const {
    aiOpen,
    listOpen,
    prefersAi,
    prefersList,
    setPrefersAi,
    setPrefersList,
    openAi,
    toggleAi,
    toggleList,
  } = usePaneVisibility(initialAiOpen, initialListOpen);
  const pendingDrawingSubmit = React.useRef<string | null>(null);
  useEffect(() => {
    const submitDrawing = (event: Event) => {
      const detail = (event as CustomEvent<ExternalAiSubmitDetail>).detail;
      if (!detail || detail.intent !== 'chat' || !detail.requestId) return;
      if (pendingDrawingSubmit.current) { detail.onRejected?.('上一批标注正在进入 AI 助手，请稍后重试；标注已保留。'); return; }
      pendingDrawingSubmit.current = detail.requestId;
      setPendingAiSubmits(previous => [...previous, { ...detail,
        onAdmitted: () => { pendingDrawingSubmit.current = null; detail.onAdmitted?.(); },
        onRejected: message => { pendingDrawingSubmit.current = null; detail.onRejected?.(message); },
      }]);
      openAi();
    };
    window.addEventListener(DRAWING_AI_SUBMIT_EVENT, submitDrawing);
    return () => window.removeEventListener(DRAWING_AI_SUBMIT_EVENT, submitDrawing);
  }, [openAi]);

  // 旧折叠语义迁移：必须在 useEffect 里跑，而不是模块顶层 —— Fast Refresh
  // 保留 state，模块顶层迁移后 useEffect 会把旧 state (false) 又写回
  // localStorage。useEffect 里迁移并显式重置 state 才能真正生效。
  useEffect(() => {
    if (!runLegacyCollapseMigration()) return;
    setPrefersAi(true);
    setPrefersList(true);
  }, []);

  // 持久化的是**用户意图**而不是响应式结果 —— 否则窗口一窄就把
  // "AI 开着"存成 false，下次在宽窗口启动时 AI 莫名其妙是关的。
  useEffect(() => {
    try {
      localStorage.setItem(AI_OPEN_KEY, prefersAi ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [prefersAi]);

  useEffect(() => {
    try {
      localStorage.setItem(LIST_OPEN_KEY, prefersList ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [prefersList]);

  useAppEvent('app:toggle-ai', () => toggleAi());
  useAppEvent('app:navigate', ({ route }) => {
    if (route) location.hash = route.startsWith('#') ? route : `#/${route}`;
  });
  // Bridge main→renderer data-changed pushes (AI tools mutate the DB in the
  // main process) to the renderer data bus, which re-fetches affected hooks.
  useAppEvent('app:data-changed', ({ scope }) => emitDataChanged(scope));

  // Tag catalog mutations also need the data bus to notify hooks
  // reading from tag.activeCatalog / tag.list. The event payload also
  // carries `affectedTodoIds` — we translate that into a 'todos'
  // scope bump so any open TodoListPane / detail refetches those rows
  // (otherwise a rename in the management pane leaves the open list
  // showing the old name until the next refresh).
  useAppEvent('app:tags-changed', (payload) => {
    emitDataChanged('tags');
    if (payload.affectedTodoIds && payload.affectedTodoIds.length > 0) {
      emitDataChanged('todos');
    }
  });

  // 'settings' is a modal: open it when the route matches (deep link / menu).
  useEffect(() => {
    if (route.name === 'settings') setSettingsOpen(true);
  }, [route]);

  // 'ai' route opens the panel but keeps the main area on the list.
  useEffect(() => {
    if (route.name === 'ai') openAi();
  }, [route, openAi]);

  const navigate = useCallback((to: string) => {
    location.hash = to;
  }, []);
  const selectFilter = useCallback((f: ListFilter) => {
    setListFilter(f);
    location.hash = routeToHash({ name: 'list', filter: f, sort: listSort });
  }, [listSort]);
  const selectSort = useCallback((s: SortKey) => {
    setListSort(s);
    location.hash = routeToHash({ name: 'list', filter: listFilter, sort: s });
  }, [listFilter]);

  const view = deriveView(route);
  const selectedId = route.name === 'todo' ? route.id : null;
  // 列表高亮（≠ 路由选中）。子任务在行内创建后需要"看得见自己刚建的
  // 那一行"，但**不能**跳转 —— 行内输入框刻意保留焦点以便连续创建，
  // 跳走会打断这个输入流。所以高亮走独立的 state，不改 hash。
  //
  // 行内创建时短暂突出新节点。导航时清除高亮，恢复显示详情对应的节点。
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const listHighlightId = highlightId ?? selectedId;
  const showFullscreen = view === 'list' && fullscreenTodoId !== null && selectedId === fullscreenTodoId;

  // Per-task selected-doc tab: in-memory map wins (session override). The
  // persisted fallback (todo.selectedDocTab) is merged in the CHILD that
  // owns the todo (TodoEditorPane / FullscreenDoc), because they gate
  // DocumentsView on `todo` loaded — so the persisted value is available
  // synchronously at mount, avoiding a race where DocumentsView's auto-
  // select effect fires before the persisted tab is known and clobbers it.
  const requestedDrawingId = route.name === 'todo' ? route.drawingId : undefined;
  const selectedDocId = requestedDrawingId ? `g:${requestedDrawingId}` : selectedId ? (selectedDocByTodo[selectedId] ?? null) : null;
  useEffect(() => {
    if (route.name !== 'todo') return;
    // Normalize old drawing links without adding a second history entry.
    const canonical = routeToHash(route);
    if (location.hash !== canonical) history.replaceState(history.state, '', canonical);
    if (!route.drawingId) return;
    setComposing(null);
    const tabId = `g:${route.drawingId}`;
    setSelectedDocByTodo(previous => ({ ...previous, [route.id]: tabId }));
    void window.todoList.todo.setSelectedDoc(route.id, tabId);
  }, [route]);
  const onSelectDoc = useCallback(
    (tabId: string) => {
      if (!selectedId) return;
      setSelectedDocByTodo((m) => ({ ...m, [selectedId]: tabId }));
      // fire-and-forget: persist to task metadata so the tab survives
      // restart. Does not bump updated_at, so no list reorder.
      void window.todoList.todo.setSelectedDoc(selectedId, tabId);
      // A link is an opening intent; it must not pin the user to that tab.
      if (requestedDrawingId && tabId !== `g:${requestedDrawingId}`) {
        const next: Route = { name: 'todo', id: selectedId };
        history.replaceState(history.state, '', routeToHash(next));
        setRoute(next);
      }
    },
    [selectedId, requestedDrawingId],
  );

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    if (location.hash.startsWith('#/settings')) location.hash = '#/';
  }, []);

  // —— Plan guide handlers ——
  // confirm: 逐个 update plannedFor（走 IPC patch 通道），最后写 lastPlanGuideDate。
  // 出错只 toast 提示，不阻止后续 update —— 已经写入的 plannedFor 自然让任务
  // 进入今日区，未写入的留在候选列表。
  const onPlanGuideConfirm = useCallback(async (ids: string[]): Promise<void> => {
    for (const id of ids) {
      const res = await window.todoList.todo.update(id, { plannedFor: todayKey });
      if (!res.ok) toast.push({ kind: 'error', message: '添加今日任务失败', ttl: 2000 });
    }
    try {
      await settings.patch({ lastPlanGuideDate: todayKey });
    } catch (err) {
      // The actual task updates already happened; failing only to record
      // the resolved date just means tomorrow's boot may re-prompt. Surface
      // it but don't block the modal from closing.
      const reason = err instanceof Error && err.message ? err.message : '未知错误';
      toast.push({ kind: 'error', message: `保存引导状态失败：${reason}`, ttl: 3000 });
    }
    setPlanGuideOpen(false);
    // 通知 TodoListPane refresh — 已有 app:data-changed { scope: 'todos' }
    // 会驱动 refresh；这里额外 emit 一次以防 race。
    emitDataChanged('todos');
  }, [todayKey, settings, toast]);

  const onPlanGuideSkip = useCallback(async (): Promise<void> => {
    try {
      await settings.patch({ lastPlanGuideDate: todayKey });
    } catch (err) {
      const reason = err instanceof Error && err.message ? err.message : '未知错误';
      toast.push({ kind: 'error', message: `保存引导状态失败：${reason}`, ttl: 3000 });
    }
    setPlanGuideOpen(false);
  }, [todayKey, settings, toast]);

  const onPlanGuideSnooze = useCallback(async (): Promise<void> => {
    // 24h 后再提醒。lastPlanGuideDate 不写 —— 24h 后仍属"未解决"，boot + 通知
    // 都会重新询问。
    try {
      await settings.patch({ snoozePlanGuideUntil: Date.now() + 24 * 60 * 60_000 });
    } catch (err) {
      const reason = err instanceof Error && err.message ? err.message : '未知错误';
      toast.push({ kind: 'error', message: `保存引导状态失败：${reason}`, ttl: 3000 });
    }
    setPlanGuideOpen(false);
  }, [settings, toast]);

  return (
    <ErrorBoundary>
      <div className="app-shell">
        <Topbar
          onOpenPalette={() => setPaletteOpen(true)}
          listFilter={listFilter}
          onSelectFilter={selectFilter}
          listSort={listSort}
          onSelectSort={selectSort}
        />
        <div className="app-body">
          <Sidebar listFilter={listFilter} onSelectFilter={selectFilter} onOpenSettings={() => setSettingsOpen(true)} />
          <main className={`app-main${view === 'list' ? ' is-master' : ''}`}>
            {view === 'list' && showFullscreen && selectedId && (
              <FullscreenDoc
                todoId={selectedId}
                onExit={() => setFullscreenTodoId(null)}
                selectedDocId={selectedDocId}
                onSelectDoc={onSelectDoc}
              />
            )}
            {view === 'list' && !showFullscreen && (
              <div className="master-detail">
                {/* Task list host: flex row, mirrors the AI panel's pattern
                    (open content + 16px grip on the right). When the list
                    is collapsed, swap the whole host for a thin 40px rail
                    with the same [|] expand affordance so the user can
                    pop it back open without hunting through menus. */}
                {listOpen ? (
                  // TaskListPanel owns the task-list column's chrome bands
                  // (top brand tools row) and delegates the actual list
                  // body to TodoListPane. The user-avatar chip that used
                  // to live here has moved out into the left Sidebar rail
                  // (see layout/Sidebar.tsx) — that rail is the proper
                  // home for it.
                  <TaskListPanel width={listWidth}>
                    <TodoListPane
                      filter={listFilter}
                      sort={listSort}
                      selectedId={listHighlightId}
                      onSelect={(id) => {
                        // 用户点了某一行 → 详情以路由为准，同时清掉纯高亮态。
                        setHighlightId(null);
                        navigate(routeToHash({ name: 'todo', id }));
                      }}
                      onSubtaskCreated={setHighlightId}
                      onAiCreated={(id) => {
                        // AI 建完任务：跳转详情 + 选中它（与主表单新建一致）。
                        setHighlightId(null);
                        navigate(routeToHash({ name: 'todo', id }));
                      }}
                      onCompose={(kind = 'task') => setComposing(kind)}
                      onArrangeToday={openPlanGuide}
                      onCollapse={toggleList}
                      toastBus={toast}
                    />
                  </TaskListPanel>
                ) : (
                  // 列表折叠成 rail（不论是响应式自动折叠还是用户手动折叠）。
                  // 面板永远渲染，不会消失 —— 响应式自动折叠与手动折叠语义统一。
                  <button
                    type="button"
                    className="task-list-rail"
                    onClick={toggleList}
                    aria-label="展开任务列表"
                    aria-expanded={false}
                  >
                    {/* No top icon — the rail is the COLLAPSED state, so
                        showing a "collapse" affordance here is semantically
                        redundant. Mirrors the AI rail, whose top icon is
                        the AI brand (IconSparkle), not a collapse glyph;
                        the task rail's "brand" is just the vertical "任务"
                        label. The trailing chevron at the rail's bottom
                        (margin-top: auto on .task-list-rail svg) is the
                        actual expand affordance. */}
                    <span className="task-list-rail__label">任务</span>
                    <IconChevronRight size={14} />
                  </button>
                )}
                {listOpen && <PaneDivider onDrag={(dx) => setListWidth(listWidth + dx)} />}
                <TaskDetail
                  todoId={selectedId}
                  composing={composing}
                  onCloseCompose={() => setComposing(null)}
                  onAiSubmit={(detail) => {
                    setPendingAiSubmits(previous => [...previous, detail]);
                    openAi();
                  }}
                  navigate={navigate}
                  onFullscreen={(todoId) => setFullscreenTodoId(todoId)}
                  selectedDocId={selectedDocId}
                  onSelectDoc={onSelectDoc}
                  // 「今日待办」视图下新建 → 默认加入今日；「后续待办」/
                  // 「全部待办」下新建 → 默认后续办。其它视图（归档/已删除/
                  // 按状态筛选）保持不勾选，因为那里没有"今天做"这层含义。
                  defaultPlannedToday={listFilter.kind === 'today'}
                />
              </div>
            )}
            {view === 'stats' && (
              <Suspense fallback={<div className="ai-panel__loading" role="status" aria-live="polite">加载中…</div>}>
                <StatsPane />
              </Suspense>
            )}
          </main>
          {aiOpen && <PaneDivider onDrag={(dx) => setAiWidth(aiWidth - dx)} />}
          <AIPanel
            open={aiOpen}
            selectedTodoId={selectedId}
            width={aiWidth}
            onToggle={toggleAi}
            externalSubmit={pendingAiSubmits[0] ?? null}
            onExternalSubmitConsumed={() => setPendingAiSubmits(previous => previous.slice(1))}
          />
        </div>
        <Statusbar route={route} />
        <CommandPaletteHost open={paletteOpen} onClose={() => setPaletteOpen(false)} navigate={navigate} onCompose={() => { setPaletteOpen(false); setComposing('task'); }} />
        <Suspense fallback={null}>
          <SettingsModal open={settingsOpen} onClose={closeSettings} />
        </Suspense>
        <PlanGuideModal
          open={planGuideOpen}
          candidates={planCandidates}
          todayKey={todayKey}
          onConfirm={onPlanGuideConfirm}
          onSkip={onPlanGuideSkip}
          onSnooze={onPlanGuideSnooze}
        />
      </div>
    </ErrorBoundary>
  );
};

const TaskDetail: React.FC<{
  todoId: string | null;
  composing: TodoKind | null;
  onCloseCompose: () => void;
  onAiSubmit: (detail: ExternalAiSubmitDetail) => void;
  navigate: (to: string) => void;
  onFullscreen: (todoId: string) => void;
  selectedDocId: string | null;
  onSelectDoc: (tabId: string) => void;
  defaultPlannedToday: boolean;
}> = ({ todoId, composing, onCloseCompose, onAiSubmit, navigate, onFullscreen, selectedDocId, onSelectDoc, defaultPlannedToday }) => {
  if (composing) {
    return (
      <div className="task-detail task-detail--compose">
        <Composer
          key={composing}
          kind={composing}
          onClose={onCloseCompose}
          navigate={navigate}
          onAiSubmit={onAiSubmit}
          defaultPlannedToday={defaultPlannedToday}
        />
      </div>
    );
  }
  if (!todoId) {
    return (
      <div className="task-detail task-detail--empty">
        <IconCheck size={28} className="task-detail__empty-glyph" />
        <div className="task-detail__empty-title">未选择任务</div>
        <div className="task-detail__empty-hint">
          从左侧列表选择一个任务查看详情，或点击上方「新建任务」。
        </div>
      </div>
    );
  }
  return (
    <div className="task-detail">
      <Suspense fallback={<div className="ai-panel__loading" role="status" aria-live="polite">加载任务详情…</div>}>
        <TodoEditorPane
          key={todoId}
          todoId={todoId}
          onFullscreen={() => onFullscreen(todoId)}
          selectedDocId={selectedDocId}
          onSelectDoc={onSelectDoc}
        />
      </Suspense>
    </div>
  );
};

/** FullscreenDoc — the document workspace fills the detail area; the task list
 *  disappears. The AI panel stays so the user can keep asking questions about
 *  whatever they're editing. Esc / the fullscreen-exit button drop back to normal mode. */
const FullscreenDoc: React.FC<{
  todoId: string;
  onExit: () => void;
  selectedDocId: string | null;
  onSelectDoc: (tabId: string) => void;
}> = ({ todoId, onExit, selectedDocId, onSelectDoc }) => {
  const { todo } = useTodo(todoId);
  const taskTitle = todo?.title ?? null;
  return (
    <div className="task-detail task-detail--fullscreen">
      <div className="fullscreen-doc">
        <div className="fullscreen-doc__header">
          <div className="fullscreen-doc__title">{taskTitle ?? '任务'}</div>
          <button
            type="button"
            className="fullscreen-doc__exit"
            onClick={onExit}
            title="退出全屏 (Esc)"
            aria-label="退出全屏"
          >
            <IconFullscreenExit size={16} /> 退出全屏
          </button>
        </div>
        <div className="fullscreen-doc__body">
          <Suspense fallback={<div className="ai-panel__loading" role="status" aria-live="polite">加载中…</div>}>
            <DocumentsView
              todoId={todoId}
              taskTitle={taskTitle}
              isGroup={todo?.kind === 'group'}
              onFullscreen={onExit}
              selectedDocId={selectedDocId ?? todo?.selectedDocTab ?? null}
              onSelectDoc={onSelectDoc}
            />
          </Suspense>
        </div>
      </div>
    </div>
  );
};
