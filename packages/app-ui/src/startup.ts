import type { AppStartupSnapshot } from '@ai-todo/contracts';
import type { RendererHostApi } from './host.js';

export interface RendererSplash {
  setPhase(phase: AppStartupSnapshot['core']['phase']): void;
  showError(message: string, canReload?: boolean): void;
  remove(): void;
}

export interface StartRendererOptions {
  host: RendererHostApi;
  splash: RendererSplash;
  onReady(snapshot: AppStartupSnapshot): Promise<void> | void;
  afterPaint?(): Promise<void>;
  now?(): number;
  log?(message: string): void;
}

const SLOW_THRESHOLD_MS = 4000;

function defaultAfterPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}

export async function startRenderer(options: StartRendererOptions): Promise<() => void> {
  const {
    host,
    splash,
    onReady,
    afterPaint = defaultAfterPaint,
    now = Date.now,
    log = () => undefined,
  } = options;
  const startedAt = now();
  let lastPhaseAt = now();
  let mountPromise: Promise<void> | null = null;
  let rendererReadySent = false;
  let disposed = false;

  const showFatal = (message: string): void => {
    try {
      splash.showError(message, true);
    } catch {
      // The splash is the only DOM guaranteed at this stage.
    }
  };

  const signalRendererReady = async (): Promise<void> => {
    try {
      const result = await host.startup.rendererReady();
      if (!result.ok) {
        log(`app.renderer.ready: main declined (${result.code ?? 'unknown'})`);
      }
    } catch (error) {
      log(`app.renderer.ready: IPC failed (${String(error)})`);
    }
  };

  const mount = async (snapshot: AppStartupSnapshot): Promise<void> => {
    if (disposed) return;
    if (mountPromise) return mountPromise;
    if (snapshot.core.status === 'failed') {
      showFatal(snapshot.core.errorMessage ?? 'Core data initialization failed.');
      return;
    }
    if (snapshot.core.status !== 'ready') {
      if (now() - lastPhaseAt > SLOW_THRESHOLD_MS) {
        splash.setPhase(snapshot.core.phase);
      }
      lastPhaseAt = now();
      return;
    }

    mountPromise = (async () => {
      try {
        await onReady(snapshot);
        if (disposed) return;
        await afterPaint();
        if (disposed) return;
        splash.remove();
        if (!rendererReadySent) {
          rendererReadySent = true;
          await signalRendererReady();
        }
        const aiState =
          snapshot.ai.status === 'failed'
            ? `ai=local-failed (${snapshot.ai.errorMessage ?? 'no-message'})`
            : snapshot.ai.status === 'ready'
              ? 'ai=local-ready'
              : 'ai=will-boot-in-background';
        log(`renderer: app mounted after ${now() - startedAt}ms (${aiState})`);
      } catch (error) {
        mountPromise = null;
        const message = error instanceof Error ? error.message : String(error);
        showFatal(`Failed to load the application: ${message}`);
      }
    })();
    return mountPromise;
  };

  const initial = await host.startup.readSnapshot();
  if (!initial.ok) {
    showFatal(`Failed to read startup state: ${initial.message}`);
    return () => undefined;
  }

  splash.setPhase(initial.snapshot.core.phase);
  const unsubscribe = host.startup.subscribe((next) => {
    splash.setPhase(next.core.phase);
    void mount(next);
  });
  void mount(initial.snapshot);

  return () => {
    disposed = true;
    unsubscribe();
  };
}
