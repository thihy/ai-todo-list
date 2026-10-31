import { useEffect, useRef, useState } from 'react';

export function useThrottledVisualUpdate<T>(value: T): T {
  const [committed, setCommitted] = useState(value);
  const pending = useRef<T>(value);
  const raf = useRef<number | null>(null);
  // Mirror the latest into `pending` on every render — no state read needed.
  pending.current = value;
  useEffect(() => {
    if (raf.current !== null) return;
    raf.current = requestAnimationFrame(() => {
      setCommitted(pending.current);
      raf.current = null;
    });
    return () => {
      if (raf.current !== null) {
        cancelAnimationFrame(raf.current);
        raf.current = null;
      }
    };
  }, [value]);
  return committed;
}
