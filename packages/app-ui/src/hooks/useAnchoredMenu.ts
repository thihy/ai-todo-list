import { useLayoutEffect, useState, type RefObject } from 'react';

/** Keep a portalled menu attached to its trigger without leaving the viewport. */
export function useAnchoredMenu(
  open: boolean,
  trigger: RefObject<HTMLElement | null>,
  menu: RefObject<HTMLElement | null>,
) {
  const [position, setPosition] = useState({ top: 0, left: 0 });
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      if (!trigger.current || !menu.current) return;
      const anchor = trigger.current.getBoundingClientRect();
      const bounds = menu.current.getBoundingClientRect();
      const gap = 4;
      const right = anchor.left + anchor.width / 2 > window.innerWidth / 2;
      const left = right ? anchor.right - bounds.width : anchor.left;
      const below = window.innerHeight - anchor.bottom;
      const top = below < bounds.height + gap && anchor.top > below ? anchor.top - bounds.height - gap : anchor.bottom + gap;
      setPosition({
        left: Math.max(gap, Math.min(left, window.innerWidth - bounds.width - gap)),
        top: Math.max(gap, Math.min(top, window.innerHeight - bounds.height - gap)),
      });
    };
    place();
    const observer = new ResizeObserver(place);
    if (menu.current) observer.observe(menu.current);
    if (trigger.current) observer.observe(trigger.current);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { observer.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, trigger, menu]);
  return position;
}
