// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { PendingApprovalCard } from '../../src/renderer/ai/PendingApprovalCard';

let root: Root;
let host: HTMLDivElement;
const session = vi.fn().mockResolvedValue({ ok: true });
const always = vi.fn().mockResolvedValue({ ok: true });
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  (window as unknown as { todoList: unknown }).todoList = { aiUserApproval: { grantSession: session, grantAlways: always } };
  session.mockClear(); always.mockClear();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

it('offers only request-scoped approval inside the modal', async () => {
  const allow = vi.fn();
  const reject = vi.fn();
  act(() => root.render(<PendingApprovalCard toolName="pwsh" reason="Auto 未能判断" reqId="request" conversationId="conversation"
    preview={JSON.stringify({ command: 'Get-ChildItem -LiteralPath .', workingDirectory: 'D:\\workspace', timeout: 10 })}
    onAllow={allow} onReject={reject} />));
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog).not.toBeNull();
  const button = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === '本次允许')!;
  expect(dialog.textContent).not.toContain('本次会话允许');
  expect(dialog.textContent).not.toContain('始终允许');
  expect(dialog.textContent).toContain('运行 PowerShell');
  expect(dialog.textContent).toContain('Auto 未能判断');
  expect(dialog.textContent).toContain('D:\\workspace');
  expect(dialog.querySelector('pre')?.textContent).toBe('Get-ChildItem -LiteralPath .');
  expect(dialog.textContent).toContain('"timeout": 10');
  expect(button).toBeDefined();
  expect(button.disabled).toBe(false);
  act(() => dialog.parentElement!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
  expect(reject).not.toHaveBeenCalled();
  expect(allow).not.toHaveBeenCalled();
  expect(session).not.toHaveBeenCalled(); expect(always).not.toHaveBeenCalled();
  await act(async () => button.click());
  expect(allow).toHaveBeenCalledOnce();
  expect(session).not.toHaveBeenCalled();
  expect(always).not.toHaveBeenCalled();
});
