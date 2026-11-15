import type { StartupSnapshot } from '../shared/ipc-schema';
import type { TodoListApi } from '../shared/todo-list-api';
// `window.__splash` 的类型由 src/renderer/global.d.ts 自动合入 Window
// 全局类型空间 —— 不需要也不应该在这里 side-effect import 该声明文件，
// 那样会让 Vite 的 import-analysis 当成运行时模块去解析它并报错。

const SLOW_THRESHOLD_MS = 4000;
const startupWatchStart = Date.now();
let lastPhaseAt = Date.now();

// dev 模式（preload 暴露的 `__DEV__`）给窗口标题加 DEV 后缀。HTML
// `<title>` 在 page load 后会被 BrowserWindow 选项的 title 覆盖一次，
// 但 React mount 期间任何代码改 document.title 都会回写到 BrowserWindow。
// 早设一次让 Alt+Tab / DevTools 看到一致状态。
if (typeof window !== 'undefined' && window.__DEV__ === true) {
  document.title = 'AI待办（DEV）';
}

function showFatal(message: string): void {
  // Splash is the only DOM we can rely on. Render a useful error and let
  // the user reload — do NOT throw, because the static onerror hook in
  // index.html already covers script-level failures.
  try {
    window.__splash.showError(message, true);
  } catch {
    // ignore
  }
}

async function bootstrap(): Promise<void> {
  const bridge: TodoListApi | undefined = window.todoList;
  if (!bridge?.app?.startupGet) {
    showFatal('主进程桥接不可用,请重新加载。');
    return;
  }

  // 1) Snapshot first — avoid the race where core becomes ready between
  //    page-load and event-listener registration.
  let snapshot: StartupSnapshot | undefined;
  try {
    const res = await bridge.app.startupGet();
    if (res?.ok && res.data) snapshot = res.data;
  } catch (err) {
    showFatal(`读取启动状态失败:${(err as Error)?.message ?? '未知错误'}`);
    return;
  }
  if (!snapshot) {
    showFatal('主进程未返回启动状态,请重新加载。');
    return;
  }

  // Paint the latest core phase on the splash so the user sees
  // progress even if we loaded the bundle while core was already on a
  // later phase. We deliberately do NOT also paint the AI phase
  // anymore — under STARTUP-AI-ASYNC-002 the AI component's state is
  // independent of the splash gate; its UI lives in the AIPane once
  // we mount. The `app:startup` subscription below also only paints
  // the core phase.
  window.__splash.setPhase(snapshot.core.phase);

  // 2) Subscribe before doing anything async — events fired during step 3
  //    (e.g. ai-ready) must not be lost. The listener has to be typed as
  //    `(p: StartupSnapshot) => void` because the AppEvent union does not
  //    yet encode the payload shape for `app:startup`.
  bridge.on('app:startup', ((next: StartupSnapshot) => {
    window.__splash.setPhase(next.core.phase);
    void maybeMountApp(next);
  }) as Parameters<TodoListApi['on']>[1]);

  // 3) Try mounting immediately if core is already ready.
  void maybeMountApp(snapshot);
}

let mountPromise: Promise<void> | null = null;
let rendererReadySent = false;

async function maybeMountApp(snap: StartupSnapshot): Promise<void> {
  if (mountPromise) {
    // Someone else is already mounting. Wait for them; this resolves
    // immediately if they've already finished.
    return mountPromise;
  }
  if (snap.core.status === 'failed') {
    showFatal(snap.core.errorMessage ?? '核心数据初始化失败。');
    return;
  }
  if (snap.core.status !== 'ready') {
    // Still loading. Show slow hint if we've been on the same phase for a
    // long time.
    if (Date.now() - lastPhaseAt > SLOW_THRESHOLD_MS) {
      window.__splash.setPhase(snap.core.phase); // re-trigger slow banner
    }
    lastPhaseAt = Date.now();
    return;
  }

  mountPromise = mountApp(snap);
  try {
    await mountPromise;
  } finally {
    // Keep the resolved promise around so subsequent calls observe
    // the "already-mounted" fast-path. We don't null it.
  }
}

async function mountApp(snap: StartupSnapshot): Promise<void> {
  try {
    // Dynamic import keeps the splash chunk small. The App bundle pulls
    // react-dom, the global stylesheet, and the bulk of the app shell.
    const App = location.hash === '#/compact'
      ? (await import('./components/CompactView')).CompactView
      : location.hash.startsWith('#/compact-progress/')
      ? (await import('./components/CompactProgressEditor')).CompactProgressEditor
      : (await import('./App')).App;
    const rootEl = document.getElementById('root');
    if (!rootEl) {
      showFatal('挂载节点不存在,请重新加载。');
      return;
    }
    // Inject the global stylesheet AFTER import so splash CSS isn't
    // overridden before main paint.
    await import('./styles/global.css');

    // Use React's createRoot — pull from the dynamic React module so the
    // entry chunk stays slim.
    const ReactMod = await import('react');
    const ReactDomMod = await import('react-dom/client');
    const root = ReactDomMod.createRoot(rootEl);
    root.render(
      ReactMod.default.createElement(
        ReactMod.default.StrictMode,
        null,
        ReactMod.default.createElement(App, null),
      ),
    );

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.__splash.remove();
        if (!rendererReadySent) {
          rendererReadySent = true;
          void signalRendererReady();
        }
      });
    });
    const aiNote = snap.ai.status === 'failed'
      ? `ai=local-failed (${snap.ai.errorMessage ?? 'no-message'})`
      : snap.ai.status === 'ready'
        ? 'ai=local-ready'
        : 'ai=will-boot-in-background';
    logger.info(`renderer: app mounted after ${Date.now() - startupWatchStart}ms (${aiNote})`);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    showFatal(`加载主界面失败:${reason}`);
    // Reset so a future reload can try again.
    mountPromise = null;
  }
}

async function signalRendererReady(): Promise<void> {
  const bridge: TodoListApi | undefined = window.todoList;
  if (!bridge?.app?.rendererReady) {
    logger.info('app.renderer.ready: bridge missing (older build?) — AI boot stays pending');
    return;
  }
  try {
    const res = await bridge.app.rendererReady();
    if (!res.ok) {
      logger.info(`app.renderer.ready: main declined (${res.code ?? 'unknown'}) — AI boot stays pending`);
    }
  } catch (err) {
    logger.info(`app.renderer.ready: IPC failed (${(err as Error).message}) — AI boot stays pending`);
  }
}

// Lightweight logger — main.tsx lives BEFORE React + the rest of the app
// are loaded, so we can't pull the project logger here. Use console
// directly; the main process's logger file is unrelated.
const logger = {
  info: (msg: string): void => {
    // eslint-disable-next-line no-console
    console.log(`[renderer:startup] ${msg}`);
  },
};

bootstrap().catch((err) => {
  showFatal(`启动失败:${(err as Error)?.message ?? '未知错误'}`);
});
