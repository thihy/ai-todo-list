import type React from 'react';
import { createRendererHost } from '@ai-todo/app-ui/host';
import { startRenderer } from '@ai-todo/app-ui/startup';
import type { TodoListApi } from '../shared/todo-list-api';

if (typeof window !== 'undefined' && window.__DEV__ === true) {
  document.title = 'AI待办（DEV）';
}

function showFatal(message: string): void {
  try {
    window.__splash.showError(message, true);
  } catch {
    // The splash is the only DOM guaranteed when this runs.
  }
}

async function loadSurface(): Promise<React.ComponentType> {
  if (location.hash === '#/compact') {
    return (await import('./components/CompactView')).CompactView;
  }
  if (location.hash.startsWith('#/compact-progress/')) {
    return (await import('./components/CompactProgressEditor')).CompactProgressEditor;
  }
  if (location.hash === '#/work-reminder') {
    return (await import('./components/TaskWork')).WorkReminder;
  }
  if (location.hash.startsWith('#/compact-task-menu/')) {
    return (await import('./components/CompactTaskMenu')).CompactTaskMenu;
  }
  if (location.hash === '#/document-window') {
    return (await import('./DocumentWindowApp')).DocumentWindowApp;
  }
  return (await import('./App')).App;
}

async function bootstrap(): Promise<void> {
  const bridge: TodoListApi | undefined = window.todoList;
  if (!bridge?.app?.startupGet) {
    showFatal('主进程桥接不可用,请重新加载。');
    return;
  }

  const host = createRendererHost(bridge);
  await startRenderer({
    host,
    splash: window.__splash,
    async onReady() {
      const Surface = await loadSurface();
      const [{ RendererHostProvider }, ReactModule, ReactDom, _styles] = await Promise.all([
        import('@ai-todo/app-ui/host-context'),
        import('react'),
        import('react-dom/client'),
        import('./styles/global.css'),
      ]);
      void _styles;

      const rootElement = document.getElementById('root');
      if (!rootElement) {
        throw new Error('Mount element is missing.');
      }
      const root = ReactDom.createRoot(rootElement);
      root.render(
        ReactModule.createElement(
          ReactModule.StrictMode,
          null,
          ReactModule.createElement(RendererHostProvider, {
            host,
            children: ReactModule.createElement(Surface),
          }),
        ),
      );
    },
    log(message) {
      console.log(`[renderer:startup] ${message}`);
    },
  });
}

bootstrap().catch((error) => {
  showFatal(`启动失败:${error instanceof Error ? error.message : String(error)}`);
});
