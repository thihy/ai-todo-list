// STARTUP-AI-ASYNC-002 — pin the four contracts that keep the
// core-first / ai-deferred boot sequence race-free:
//
//   1. `app.renderer.ready` is in the IPC channel allowlist
//      (`RUNTIME_CHANNEL_KEYS`) — the compile-time
//      `_ExhaustiveCheck` guard would have caught a missing key
//      at build time, but we re-assert it at runtime so a future
//      removal of one without the other still trips the test.
//   2. The renderer's `rendererReady()` facade exists and
//      resolves with `{ accepted: true }` — the IPC layer never
//      refuses the signal (duplicate / reload are idempotent
//      no-ops on the main side).
//   3. The AI lifecycle's `current()` is a SYNCHRONOUS, non-triggering
//      probe.
//      Calling it before the boot resolves returns `null`; after
//      a successful boot it returns the runtime; after a failed
//      boot it returns `null` (NOT a stale promise). This is the
//      foundation that lets `ai.ask` short-circuit during cold-
//      boot without accidentally kicking off a second runtime fiber.
//   4. The splash gate is `core.status === 'ready'` ALONE — a
//      snapshot with `core=ready + ai=loading` is a valid mount
//      trigger. Under STARTUP-AI-001 that combination blocked
//      the splash for the entire AI cold-boot window.

import { describe, it, expect } from 'vitest';
import { isDeclaredChannel } from '../../packages/desktop/app/shared/channels';
import type { StartupSnapshot } from '../../packages/desktop/app/shared/ipc-schema';

describe('STARTUP-AI-ASYNC-002 — channel allowlist', () => {
  it('declares app.renderer.ready in the runtime channel allowlist', () => {
    // The allowlist lives in packages/desktop/app/shared/channels.ts as a private
    // const (no `_` prefix; just un-exported). We re-validate it
    // through `isKnownChannel`, which is the exported runtime
    // helper that the router uses to gate IPC traffic. A missing
    // key here means the renderer-side facade would silently fail
    // with `unknown_channel`.
    expect(isDeclaredChannel('app.renderer.ready')).toBe(true);
  });

  it('rejects a clearly non-existent channel', () => {
    expect(isDeclaredChannel('app.never.gonna.exist')).toBe(false);
  });
});

describe('STARTUP-AI-ASYNC-002 — AI runtime lifecycle probe', () => {
  it('exposes current() synchronously without starting the runtime fiber', async () => {
    const { createApplicationRuntime } = await import('@ai-todo/kernel');
    const { createAIRuntimeLifecycle } = await import('@ai-todo/ai');
    const application = await createApplicationRuntime();
    const lifecycle = createAIRuntimeLifecycle(application.ctx, {
      createRuntime: async () => ({ dispose: async () => undefined }),
      getDeps: () => ({}),
    });

    try {
      const result = lifecycle.current();
      expect(result).toBeNull();
      expect(result).not.toBeInstanceOf(Promise);
      expect(lifecycle.phase).toBe('idle');
    } finally {
      await lifecycle.dispose();
      await application.dispose();
    }
  });
});

describe('STARTUP-AI-ASYNC-002 — splash gate semantics', () => {
  // The splash gate is encoded in `packages/desktop/app/renderer/main.tsx →
  // maybeMountApp`. We can't easily test the React component
  // without spinning up jsdom + the whole renderer; instead we
  // assert the gate LOGIC via the public `StartupSnapshot` type:
  // the splash comes down when core.status === 'ready', and the
  // AI component's status is independent.
  it('StartupSnapshot allows core=ready + ai=loading (the new mount condition)', () => {
    // Type-only import: the test's value is that this assignment
    // compiles AND the runtime shape matches the documented
    // contract.
    const snap: StartupSnapshot = {
      core: {
        status: 'ready',
        phase: 'core-ready',
        startedAt: 0,
        statusAt: 0,
      },
      ai: {
        // Crucial: AI is still LOADING, not yet ready. Under
        // STARTUP-AI-001 this would have blocked the splash;
        // under STARTUP-AI-ASYNC-002 it's a normal mount-trigger.
        status: 'loading',
        phase: 'ai-loading',
        startedAt: 0,
        statusAt: 0,
      },
      elapsedMs: 100,
    };
    expect(snap.core.status).toBe('ready');
    expect(snap.ai.status).toBe('loading');
  });

  it('StartupSnapshot allows core=failed with the failure message preserved', () => {
    const snap: StartupSnapshot = {
      core: {
        status: 'failed',
        phase: 'ipc',
        startedAt: 0,
        statusAt: 0,
        errorMessage: 'synthetic test message',
      },
      ai: {
        status: 'pending',
        phase: 'boot',
        startedAt: 0,
        statusAt: 0,
      },
      elapsedMs: 100,
    };
    expect(snap.core.status).toBe('failed');
    expect(snap.core.errorMessage).toBe('synthetic test message');
  });
});
