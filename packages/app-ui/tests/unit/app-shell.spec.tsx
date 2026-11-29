// @vitest-environment happy-dom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { AppShell } from '../../src/index.js';
import { RendererHostProvider, useRendererHost } from '../../src/host-context.js';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement | null = null;

afterEach(() => {
  container?.remove();
  container = null;
});

describe('application shell', () => {
  it('renders the chrome and slot content in the master-detail structure', () => {
    container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <AppShell
          topbar={<header>top</header>}
          sidebar={<nav>side</nav>}
          main={<section>main</section>}
          auxiliary={<aside>aux</aside>}
          statusbar={<footer>status</footer>}
          overlays={<div>overlay</div>}
          mainClassName="is-master"
        />,
      );
    });

    expect(container.querySelector('.app-shell')).not.toBeNull();
    expect(container.querySelector('.app-main.is-master')).not.toBeNull();
    expect(container.querySelector('.app-body')?.children).toHaveLength(3);
    expect(container.textContent).toBe('topsidemainauxstatusoverlay');
    act(() => root.unmount());
  });

  it('provides the public host API to contributed React content', () => {
    container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const host = {
      startup: {
        readSnapshot: async () => ({ ok: false as const, message: 'unused' }),
        subscribe: () => () => undefined,
        rendererReady: async () => ({ ok: true }),
      },
      navigation: {
        current: () => '#/',
        navigate: () => undefined,
        subscribe: () => () => undefined,
      },
    };
    const Probe = (): React.ReactElement => <span>{useRendererHost().navigation.current()}</span>;

    act(() => {
      root.render(
        <RendererHostProvider host={host}>
          <Probe />
        </RendererHostProvider>,
      );
    });

    expect(container.textContent).toBe('#/');
    act(() => root.unmount());
  });
});
