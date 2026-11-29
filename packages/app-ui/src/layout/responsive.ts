import { useCallback, useEffect, useState } from 'react';

export const BREAKPOINT_AI = 1080;
export const BREAKPOINT_LIST = 820;

export type ResponsiveTier = 'single' | 'list' | 'full';

export interface ResponsiveLayout {
  tier: ResponsiveTier;
  aiOpen: boolean;
  listOpen: boolean;
}

export function computeResponsiveLayout(
  viewportWidth: number,
  prefersAi: boolean,
  prefersList: boolean,
): ResponsiveLayout {
  const widthFitsAi = viewportWidth >= BREAKPOINT_AI;
  const widthFitsList = viewportWidth >= BREAKPOINT_LIST;
  return {
    tier: widthFitsAi ? 'full' : widthFitsList ? 'list' : 'single',
    aiOpen: prefersAi && widthFitsAi,
    listOpen: prefersList && widthFitsList,
  };
}

export function useResponsiveLayout(
  prefersAi: boolean,
  prefersList: boolean,
): ResponsiveLayout & { setViewportWidth: (width: number) => void } {
  const [viewportWidth, setCurrentViewportWidth] = useState<number>(() =>
    typeof window === 'undefined' ? BREAKPOINT_AI : window.innerWidth || BREAKPOINT_AI,
  );

  useEffect(() => {
    let frame = 0;
    const onResize = (): void => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        setCurrentViewportWidth(window.innerWidth || BREAKPOINT_AI);
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const setViewportWidth = useCallback((width: number) => {
    setCurrentViewportWidth(width);
  }, []);

  return {
    ...computeResponsiveLayout(viewportWidth, prefersAi, prefersList),
    setViewportWidth,
  };
}

export function usePaneVisibility(initialAi: boolean, initialList: boolean) {
  const [prefersAi, setPrefersAi] = useState(initialAi);
  const [prefersList, setPrefersList] = useState(initialList);
  const layout = useResponsiveLayout(prefersAi, prefersList);

  const toggleAi = useCallback(() => setPrefersAi((value) => !value), []);
  const toggleList = useCallback(() => setPrefersList((value) => !value), []);
  const openAi = useCallback(() => setPrefersAi(true), []);
  const openList = useCallback(() => setPrefersList(true), []);

  return {
    ...layout,
    prefersAi,
    prefersList,
    setPrefersAi,
    setPrefersList,
    toggleAi,
    toggleList,
    openAi,
    openList,
  };
}
