// @vitest-environment happy-dom
import React, { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/renderer/ai/ui-tool/tool/components/AskQuestionCard', () => ({ AskQuestionCard: () => null }));

import { ToolRow } from '../../src/renderer/ai/ui-tool/tool/components/ToolRow';
import { conversationT } from '../../src/renderer/ai/conversation-locale';

let element: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  element = document.createElement('div'); document.body.append(element);
});
afterEach(() => { act(() => root.unmount()); element.remove(); });

describe('ToolPayloadDialog survives React StrictMode dev double-invoke', () => {
  it('opens missing-call diagnostics from the right-side icon without expanding the row', () => {
    root = createRoot(element);
    act(() => root.render(<ToolRow t={conversationT} variant="read" icon={null} title="工具调用信息缺失" summary="" state="missing-call" missingInputHint="未记录输入" diagnosticsText={JSON.stringify({ toolName: 'glob', callId: 'orphan-42', argsKnown: false, resultKnown: true, state: 'missing-call' })} />));
    const button = element.querySelector<HTMLButtonElement>('[aria-label="查看工具定位信息"]')!;
    expect(button).not.toBeNull();
    act(() => button.click());
    const dialog = document.querySelector('[role="dialog"][aria-label="定位信息"]');
    expect(dialog?.textContent).toContain('glob');
    expect(dialog?.textContent).toContain('orphan-42');
    expect(dialog?.querySelector('dd')?.textContent).toBe('glob');
    expect(dialog?.textContent).toContain('缺少调用记录');
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="关闭定位信息"]')!.click());
    act(() => button.click());
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(document.querySelector('[role="dialog"][aria-label="定位信息"]')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
  it('inspect button still opens a visible dialog under StrictMode', () => {
    const text = 'not JSON\n'.repeat(200);
    root = createRoot(element);
    act(() => {
      root.render(
        <StrictMode>
          <ToolRow
            t={conversationT}
            variant="read"
            icon={null}
            title="读取文件"
            summary="long.txt"
            bodyRaw={'{"file_path": "long.txt"}'}
            output={null}
            fullOutput={text}
            read={{ label: 'long.txt', lines: text.split('\n'), totalLines: 200, lang: 'plaintext' }}
            showInputWithCard
            state="done"
          />
        </StrictMode>,
      );
    });
    // Expand the row.
    act(() => { element.querySelector('[data-disclosure-header]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(element.querySelector('[aria-label="查看完整输出"]')).not.toBeNull();
    // Click the inspect button. Under StrictMode the Dialog will mount →
    // unmount (cleanup runs node.close()) → the cleanup's close() event
    // bubbles into the React `onClose` handler, which calls setPayload(null)
    // and the StrictMode remount finds payload===null so the dialog stays
    // closed. The user reports the icon "doesn't react".
    act(() => {
      element.querySelector('[aria-label="查看完整输出"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(element.querySelector('dialog[open]')).not.toBeNull();
  });
});
