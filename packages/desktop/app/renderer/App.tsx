// App shell. The main area is a master-detail layout: task list (left) +
// task detail (right); the resident AI panel sits further right and collapses
// to a rail. Settings is a modal (not a route pane), opened from the bottom-left
// user chip or the 菜单 button. View switching (今日 / 非今日 / 全部) lives in
// the task-list pane's own header tabs — no separate Sidebar rail.

import React, { useEffect, useState, useCallback, Suspense } from 'react';
import {
  AppShell,
  DEFAULT_SORT,
  ErrorBoundary,
  PaneDivider,
  TaskListPanel,
  ToolPresentationProvider,
  composeRendererContributions,
  parseHash,
  routeToHash,
  usePaneVisibility,
  usePaneWidths,
  type ListFilter,
  type Route,
  type SortKey,
  allowDocumentEditorExit,
} from '@ai-todo/app-ui';
import type { RendererContributionManifest } from '@ai-todo/contracts';
import { Topbar } from './layout/Topbar';
import { TaskCalendarPane } from '@ai-todo/tasks/renderer';
import { Sidebar } from './layout/Sidebar';
import { Statusbar } from './layout/Statusbar';
import { useToastBus } from './components/Toast';
import { CommandPaletteHost } from './components/CommandPalette';
// SettingsModal pulls the whole settings UI tree (ModelPane + CustomProviders-
// Editor + the other config panes + useSettings). It's only opened
// occasionally — keep it out of the initial bundle.
const SettingsModal = React.lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })),
);
import { PlanGuideModal, todayDateKey } from './components/PlanGuideModal';
import type { ExternalAiSubmitDetail } from './components/Composer';
import { DRAWING_AI_SUBMIT_EVENT } from '@ai-todo/contracts';
import type { Todo, TodoKind } from '../shared/todo-types';
import { IconChevronRight } from './components/icons';
import { useAppEvent, useSettings } from './hooks/useTodoListApi';
import { emitDataChanged } from './data-bus';
import {
  CURRENT_PANE_IDS,
  CURRENT_RENDERER_MANIFESTS,
  findPaneContribution,
} from './contributions/current-renderer-contributions';
import {
  EditorRegistryContext,
  PaneAdapterHost,
  type AppPaneRuntime,
} from './contributions/pane-adapters';
import { useDocumentPluginRuntime } from './contributions/document-plugin-runtime';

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

type View = 'list' | 'stats' | 'calendar';

function deriveView(route: Route): View {
  switch (route.name) {
    case 'calendar':
      return 'calendar';
    case 'stats':
      return 'stats';
    default:
      return 'list'; // home, list, todo, settings, ai
  }
}

export interface AppProps {
  readonly manifests?: readonly RendererContributionManifest[];
}

export const App: React.FC<AppProps> = ({
  manifests = CURRENT_RENDERER_MANIFESTS,
}) => {
  const contributions = React.useMemo(
    () => composeRendererContributions(manifests),
    [manifests],
  );
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash));
  const toast = useToastBus();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [composing, setComposing] = useState<TodoKind | null>(null);
  const [pendingAiSubmits, setPendingAiSubmits] = useState<ExternalAiSubmitDetail[]>([]);
  const [listFilter, setListFilter] = useState<ListFilter>({ kind: 'all' });
  const [listSort, setListSort] = useState<SortKey>(DEFAULT_SORT);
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
    void window.todoList.todo
      .list({})
      .then((res) => {
        if (!res.ok) {
          toast.push({ kind: 'error', message: res.message ?? '读取待办失败，请重试', ttl: 4000 });
          return;
        }
        setPlanCandidates(
          (res.data as Todo[]).filter((t) => t.kind !== 'group' && !t.archivedAt && !t.deletedAt),
        );
        setPlanGuideOpen(true);
      })
      .catch((error) =>
        toast.push({ kind: 'error', message: `读取待办失败：${String(error)}`, ttl: 4000 }),
      );
  };
  useAppEvent('app:plan-guide', openPlanGuide);

  useEffect(() => {
    const onHash = async (event: HashChangeEvent) => {
      const hash = location.hash;
      const allowed = await allowDocumentEditorExit();
      if (location.hash !== hash) return;
      if (!allowed) {
        history.replaceState(history.state, '', event.oldURL);
        return;
      }
      setRoute(parseHash(hash));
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

  const exitFullscreen = useCallback(async () => {
    if (!await allowDocumentEditorExit()) return;
    setFullscreenTodoId(null);
  }, []);

  // Esc drops out of fullscreen doc mode (the inverse of clicking the fullscreen icon).
  useEffect(() => {
    if (!fullscreenTodoId) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        void exitFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenTodoId, exitFullscreen]);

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
      if (pendingDrawingSubmit.current) {
        detail.onRejected?.('上一批标注正在进入 AI 助手，请稍后重试；标注已保留。');
        return;
      }
      pendingDrawingSubmit.current = detail.requestId;
      setPendingAiSubmits((previous) => [
        ...previous,
        {
          ...detail,
          onAdmitted: () => {
            pendingDrawingSubmit.current = null;
            detail.onAdmitted?.();
          },
          onRejected: (message) => {
            pendingDrawingSubmit.current = null;
            detail.onRejected?.(message);
          },
        },
      ]);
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
  const selectTodo = useCallback(
    (id: string) => {
      setComposing(null);
      navigate(routeToHash({ name: 'todo', id }));
    },
    [navigate],
  );
  const selectFilter = useCallback(
    (f: ListFilter) => {
      setListFilter(f);
      location.hash = routeToHash({ name: 'list', filter: f, sort: listSort });
    },
    [listSort],
  );
  const selectSort = useCallback(
    (s: SortKey) => {
      setListSort(s);
      location.hash = routeToHash({ name: 'list', filter: listFilter, sort: s });
    },
    [listFilter],
  );

  const view = deriveView(route);
  const selectedId = route.name === 'todo' ? route.id : null;
  const showFullscreen =
    view === 'list' && fullscreenTodoId !== null && selectedId === fullscreenTodoId;
  const taskListContribution = findPaneContribution(contributions, CURRENT_PANE_IDS.taskList);
  const taskDetailContribution = findPaneContribution(contributions, CURRENT_PANE_IDS.taskDetail);
  const statsContribution = findPaneContribution(contributions, CURRENT_PANE_IDS.stats);
  const aiContribution = findPaneContribution(contributions, CURRENT_PANE_IDS.ai);

  // Per-task selected-doc tab: in-memory map wins (session override). The
  // persisted fallback (todo.selectedDocTab) is merged in the CHILD that
  // owns the todo (TodoEditorPane / FullscreenDoc), because they gate
  // DocumentsView on `todo` loaded — so the persisted value is available
  // synchronously at mount, avoiding a race where DocumentsView's auto-
  // select effect fires before the persisted tab is known and clobbers it.
  const requestedDrawingId = route.name === 'todo' ? route.drawingId : undefined;
  const requestedDocumentName = route.name === 'todo' ? route.documentName : undefined;
  const requestedTabId = requestedDrawingId
    ? `g:${requestedDrawingId}`
    : requestedDocumentName
      ? `d:${requestedDocumentName}`
      : undefined;
  const selectedDocId = requestedTabId
    ? requestedTabId
    : selectedId
      ? (selectedDocByTodo[selectedId] ?? null)
      : null;
  useEffect(() => {
    if (route.name !== 'todo') return;
    // Normalize old drawing links without adding a second history entry.
    const canonical = routeToHash(route);
    if (location.hash !== canonical) history.replaceState(history.state, '', canonical);
    if (!requestedTabId) return;
    setComposing(null);
    setSelectedDocByTodo((previous) => ({ ...previous, [route.id]: requestedTabId }));
    void window.todoList.todo.setSelectedDoc(route.id, requestedTabId);
  }, [route, requestedTabId]);
  const onSelectDoc = useCallback(
    (tabId: string) => {
      if (!selectedId) return;
      setSelectedDocByTodo((m) => ({ ...m, [selectedId]: tabId }));
      // fire-and-forget: persist to task metadata so the tab survives
      // restart. Does not bump updated_at, so no list reorder.
      void window.todoList.todo.setSelectedDoc(selectedId, tabId);
      // A link is an opening intent; it must not pin the user to that tab.
      if (requestedTabId && tabId !== requestedTabId) {
        const next: Route = { name: 'todo', id: selectedId };
        history.replaceState(history.state, '', routeToHash(next));
        setRoute(next);
      }
    },
    [selectedId, requestedTabId],
  );

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    if (location.hash.startsWith('#/settings')) location.hash = '#/';
  }, []);

  // —— Plan guide handlers ——
  // confirm: 逐个 update plannedFor（走 IPC patch 通道），最后写 lastPlanGuideDate。
  // 出错只 toast 提示，不阻止后续 update —— 已经写入的 plannedFor 自然让任务
  // 进入今日区，未写入的留在候选列表。
  const onPlanGuideConfirm = useCallback(
    async (ids: string[]): Promise<void> => {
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
    },
    [todayKey, settings, toast],
  );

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

  const taskListRuntime: AppPaneRuntime['taskList'] = taskListContribution
    ? {
        filter: listFilter,
        sort: listSort,
        onSortChange: selectSort,
        selectedId,
        onSelect: selectTodo,
        onAiCreated: selectTodo,
        onCompose: (kind = 'task') => setComposing(kind),
        onArrangeToday: openPlanGuide,
        onCollapse: toggleList,
        toastBus: toast,
      }
    : undefined;
  const documentPluginRuntime = useDocumentPluginRuntime();
  const editors = documentPluginRuntime.editors;
  const toolPresentations = documentPluginRuntime.toolPresentations;
  const taskDetailRuntime: AppPaneRuntime['taskDetail'] = taskDetailContribution
    ? {
        todoId: selectedId,
        composing,
        fullscreen: showFullscreen,
        onCloseCompose: () => setComposing(null),
        onAiSubmit: (detail) => {
          setPendingAiSubmits((previous) => [...previous, detail]);
          openAi();
        },
        navigate,
        onFullscreen: (todoId) => setFullscreenTodoId(todoId),
        onExitFullscreen: () => void exitFullscreen(),
        selectedDocId,
        onSelectDoc,
        defaultPlannedToday: listFilter.kind === 'today',
      }
    : undefined;
  const aiRuntime: AppPaneRuntime['ai'] = aiContribution
    ? {
        open: aiOpen,
        selectedTodoId: selectedId,
        width: aiWidth,
        onToggle: toggleAi,
        externalSubmit: pendingAiSubmits[0] ?? null,
        onExternalSubmitConsumed: () => setPendingAiSubmits((previous) => previous.slice(1)),
      }
    : undefined;

  return (
    <ErrorBoundary>
      <ToolPresentationProvider components={toolPresentations}>
      <EditorRegistryContext.Provider value={editors}>
      <AppShell
        topbar={
          <Topbar
            onOpenPalette={() => setPaletteOpen(true)}
            listFilter={listFilter}
            onSelectFilter={selectFilter}
            listSort={listSort}
            onSelectSort={selectSort}
          />
        }
        sidebar={
          <Sidebar
            calendarActive={view === 'calendar'}
            onOpenCalendar={() => navigate(routeToHash({ name: 'calendar' }))}
            listFilter={listFilter}
            onSelectFilter={selectFilter}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        }
        mainClassName={view === 'list' ? 'is-master' : ''}
        main={
          <>
            {view === 'list' && showFullscreen && taskDetailContribution && (
              <PaneAdapterHost
                contribution={taskDetailContribution}
                runtime={{ taskDetail: taskDetailRuntime }}
              />
            )}
            {view === 'list' && showFullscreen && !taskDetailContribution && (
              <UnavailableRenderer title="任务详情" />
            )}
            {view === 'list' && !showFullscreen && (
              taskListContribution || taskDetailContribution ? (
                <div className="master-detail">
                  {taskListContribution && (
                    listOpen ? (
                      <TaskListPanel width={listWidth}>
                        <PaneAdapterHost
                          contribution={taskListContribution}
                          runtime={{ taskList: taskListRuntime }}
                        />
                      </TaskListPanel>
                    ) : (
                      <button
                        type="button"
                        className="task-list-rail"
                        onClick={toggleList}
                        aria-label="展开任务列表"
                        aria-expanded={false}
                      >
                        <span className="task-list-rail__label">任务</span>
                        <IconChevronRight size={14} />
                      </button>
                    )
                  )}
                  {taskListContribution && listOpen && (
                    <PaneDivider onDrag={(dx) => setListWidth(listWidth + dx)} />
                  )}
                  {taskDetailContribution ? (
                    <PaneAdapterHost
                      contribution={taskDetailContribution}
                      runtime={{ taskDetail: taskDetailRuntime }}
                    />
                  ) : (
                    <UnavailableRenderer title="任务详情" />
                  )}
                </div>
              ) : (
                <UnavailableRenderer title="任务工作区" />
              )
            )}
            {view === 'calendar' && <TaskCalendarPane onSelectTask={selectTodo} />}
            {view === 'stats' && statsContribution && (
              <PaneAdapterHost contribution={statsContribution} runtime={{}} />
            )}
            {view === 'stats' && !statsContribution && (
              <UnavailableRenderer title="统计" />
            )}
          </>
        }
        auxiliary={
          aiContribution && aiRuntime ? (
            <>
              {aiOpen && <PaneDivider onDrag={(dx) => setAiWidth(aiWidth - dx)} />}
              <PaneAdapterHost
                contribution={aiContribution}
                runtime={{ ai: aiRuntime }}
              />
            </>
          ) : null
        }
        statusbar={<Statusbar route={route} />}
        overlays={
          <>
            <CommandPaletteHost
              open={paletteOpen}
              onClose={() => setPaletteOpen(false)}
              navigate={navigate}
              onCompose={() => {
                setPaletteOpen(false);
                setComposing('task');
              }}
            />
            <Suspense fallback={null}>
              <SettingsModal
                open={settingsOpen}
                onClose={closeSettings}
                contributions={contributions}
              />
            </Suspense>
            <PlanGuideModal
              open={planGuideOpen}
              candidates={planCandidates}
              todayKey={todayKey}
              onConfirm={onPlanGuideConfirm}
              onSkip={onPlanGuideSkip}
              onSnooze={onPlanGuideSnooze}
            />
          </>
        }
      />
      </EditorRegistryContext.Provider>
      </ToolPresentationProvider>
    </ErrorBoundary>
  );
};

const UnavailableRenderer: React.FC<{ readonly title: string }> = ({ title }) => (
  <div className="task-detail task-detail--empty" role="status">
    <div className="task-detail__empty-title">{title}不可用</div>
    <div className="task-detail__empty-hint">
      对应的界面插件未启用，或当前构建没有包含它的适配器。
    </div>
  </div>
);
