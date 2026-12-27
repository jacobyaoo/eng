import { useEffect, useRef } from 'react';

/** Count visible time only. Take the sample before any storage or feedback latency. */
export function useAnswerTimer() {
  const elapsed = useRef(0);
  const start = useRef<number | null>(null);
  useEffect(() => {
    const update = () => {
      const now = performance.now();
      if (start.current !== null) elapsed.current += now - start.current;
      start.current = document.hidden ? null : now;
    };
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return () =>
    Math.round(elapsed.current + (start.current === null ? 0 : performance.now() - start.current));
}

export function vibrateOnMiss() {
  // Optional browser feedback must never block advancing after a successful save.
  try {
    navigator.vibrate?.(30);
  } catch {
    // Unsupported or blocked by browser policy.
  }
}
