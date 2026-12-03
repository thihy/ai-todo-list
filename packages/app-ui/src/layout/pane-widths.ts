import { useCallback, useEffect, useState } from 'react';

const LIST_KEY = 'todo-list.pane.listW';
const AI_KEY = 'todo-list.pane.aiW';

const LIST_DEFAULT = 340;
const AI_DEFAULT = 384;
const LIST_MIN = 240;
const LIST_MAX = 560;
const AI_MIN = 280;
const AI_MAX = 720;
const DESIGN_VIEWPORT_WIDTH = 1280;
const DETAIL_MIN = 360;
const LAYOUT_CHROME_WIDTH = 60;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function readNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? clamp(value, min, max) : fallback;
  } catch {
    return fallback;
  }
}

function readViewport(): number {
  if (typeof window === 'undefined') return DESIGN_VIEWPORT_WIDTH;
  return window.innerWidth || DESIGN_VIEWPORT_WIDTH;
}

export interface PaneWidths {
  listWidth: number;
  aiWidth: number;
  setListWidth: (next: number) => void;
  setAiWidth: (next: number) => void;
}

export function usePaneWidths(): PaneWidths {
  const [listBasis, setListBasis] = useState<number>(() =>
    readNumber(LIST_KEY, LIST_DEFAULT, 1, DESIGN_VIEWPORT_WIDTH),
  );
  const [aiBasis, setAiBasis] = useState<number>(() =>
    readNumber(AI_KEY, AI_DEFAULT, AI_MIN, AI_MAX),
  );
  const [viewportWidth, setViewportWidth] = useState<number>(readViewport);

  useEffect(() => {
    try {
      localStorage.setItem(LIST_KEY, String(listBasis));
    } catch {
      // Storage is optional.
    }
  }, [listBasis]);

  useEffect(() => {
    try {
      localStorage.setItem(AI_KEY, String(aiBasis));
    } catch {
      // Storage is optional.
    }
  }, [aiBasis]);

  useEffect(() => {
    let frame = 0;
    const onResize = (): void => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        setViewportWidth(readViewport());
      });
    };
    window.addEventListener('resize', onResize);
    onResize();
    return () => {
      window.removeEventListener('resize', onResize);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const scale = viewportWidth / DESIGN_VIEWPORT_WIDTH;
  const detailTarget = Math.max(DETAIL_MIN, Math.round(viewportWidth * 0.45));
  const listLimit = Math.max(
    LIST_MIN,
    Math.min(LIST_MAX, viewportWidth - AI_MIN - detailTarget - LAYOUT_CHROME_WIDTH),
  );
  const setListWidth = useCallback(
    (next: number) => {
      setListBasis(clamp(next, LIST_MIN, listLimit) / scale);
    },
    [listLimit, scale],
  );
  const setAiWidth = useCallback((next: number) => {
    setAiBasis(clamp(next, AI_MIN, AI_MAX));
  }, []);

  const listWidth = clamp(Math.round(listBasis * scale), LIST_MIN, listLimit);
  const aiAvailable = viewportWidth - listWidth - detailTarget - LAYOUT_CHROME_WIDTH;
  const aiWidth = Math.min(aiBasis, Math.max(AI_MIN, aiAvailable));

  return { listWidth, aiWidth, setListWidth, setAiWidth };
}
