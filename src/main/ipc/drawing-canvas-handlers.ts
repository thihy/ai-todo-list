// AI 绘图（B 版）的跨进程接线。
//
// 职责边界：
//   - 这里只做「窗口广播 + IPC 登记 + 持有 DrawingCanvasHost 单例」。
//   - 排版在 src/main/drawing/layout.ts（纯函数）。
//   - 握手 / 超时 / 并发在 src/main/drawing/canvas-host.ts（纯编排）。
//   - 真正的 Excalidraw 转换在渲染进程 —— @excalidraw/excalidraw 的运行时
//     入口是浏览器 bundle，main 侧 import 会直接失败（roughjs 解析不了）。

import { BrowserWindow, webContents } from 'electron';
import { register, okResult, failResult } from './router';
import { logger } from '../logger';
import { DrawingCanvasHost } from '../drawing/canvas-host';
import type { DrawingApplyPayload } from '../../shared/drawing-spec';
import { drawingWorkspaceHash } from '../../shared/drawing-route';

let host: DrawingCanvasHost | null = null;

function broadcast(channel: string, payload: unknown): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload);
  }
}

export function getDrawingCanvasHost(): DrawingCanvasHost {
  if (!host) {
    host = new DrawingCanvasHost({
      activeOwner: () => BrowserWindow.getFocusedWindow()?.webContents.id,
      send: (payload: DrawingApplyPayload) => {
        broadcast('app:drawing-apply', payload);
      },
      sendExport: (payload) => broadcast('app:drawing-export', payload),
      sendContext: (payload, ownerId) => {
        const target = webContents.fromId(ownerId);
        if (!target || target.isDestroyed()) throw new Error('实时画布渲染进程不可用');
        target.send('app:drawing-context', payload);
      },
      sendEngine: (payload, ownerId) => {
        const target = webContents.fromId(ownerId);
        if (!target || target.isDestroyed()) throw new Error('实时画布渲染进程不可用');
        target.send('app:drawing-engine', payload);
      },
      // Use the same task-document workspace as manual drawing-tab clicks.
      // App selects the requested tab before the canvas-ready handshake.
      navigate: (todoId, drawingId) => {
        broadcast('app:navigate', { route: drawingWorkspaceHash(todoId, drawingId) });
      },
      log: (msg) => logger.info(`[drawing-canvas] ${msg}`),
    });
  }
  return host;
}

export function registerDrawingCanvasHandlers(): void {
  const h = getDrawingCanvasHost();
  register('drawing.contextResult', (event, req) => { h.contextResult(req, event.sender.id); return okResult(undefined); });
  register('drawing.engineResult', (event, req) => { h.engineResult(req, event.sender.id); return okResult(undefined); });
  register('drawing.exported', (_e, req) => {
    h.exported(req);
    return Promise.resolve(okResult(undefined as never));
  });

  register('drawing.canvasReady', (event, req) => {
    try {
      h.canvasReady({ drawingId: req.drawingId }, event.sender.id);
      return Promise.resolve(okResult(undefined as never));
    } catch (err) {
      return Promise.resolve(failResult('canvas_ready_failed', (err as Error).message));
    }
  });

  register('drawing.canvasGone', (event, req) => {
    try {
      h.canvasGone(req.drawingId, event.sender.id);
      return Promise.resolve(okResult(undefined as never));
    } catch (err) {
      return Promise.resolve(failResult('canvas_gone_failed', (err as Error).message));
    }
  });

  register('drawing.applied', (_e, req) => {
    try {
      h.applied({
        opId: req.opId,
        drawingId: req.drawingId,
        ok: req.ok,
        error: req.error,
      });
      return Promise.resolve(okResult(undefined as never));
    } catch (err) {
      return Promise.resolve(failResult('applied_failed', (err as Error).message));
    }
  });

  logger.info('drawing canvas handshake handlers registered');
}
