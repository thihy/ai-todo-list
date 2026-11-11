// AI-pane UI e2e.
//
// The IPC-level AI cases (F1–F6) were removed: they need a configured
// provider, and without one they did not fail loudly — the ask returned
// no_api_key immediately, so even the "cancel" case passed without ever
// exercising the cancellation path. What is left is a pure UI check that
// needs no provider at all.
//
// Run: pnpm build && pnpm e2e ai-suite

import { test, expect } from '@playwright/test';
import { launchApp, openAiPane } from './helpers';

test.setTimeout(180_000);

test('U1 · AIPane opens: header + composer + input + send button visible', async () => {
  const { app, win } = await launchApp();
  try {
    await openAiPane(win);
    await expect(win.locator('.aipane__title')).toBeVisible();
    await expect(win.locator('.aipane__composer')).toBeVisible();
    await expect(win.locator('.aipane__input')).toBeVisible();
    await expect(win.locator('.aipane__send')).toBeVisible();
    // Empty state surfaces before the first turn.
    await expect(win.getByRole('log')).toBeVisible();

    // The textarea itself must not draw a second nested focus border; focus
    // belongs to the outer ChatGPT-style composer card.
    const input = win.locator('.aipane__input');
    await input.focus();
    const focusStyle = await input.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        outlineStyle: style.outlineStyle,
        borderTopWidth: style.borderTopWidth,
        boxShadow: style.boxShadow,
      };
    });
    expect(focusStyle.outlineStyle).toBe('none');
    expect(focusStyle.borderTopWidth).toBe('0px');
    expect(focusStyle.boxShadow).toBe('none');
  } finally {
    await app.close();
  }
});
