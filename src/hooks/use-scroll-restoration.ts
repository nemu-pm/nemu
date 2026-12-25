import { useEffect, useRef } from "react";

const SCROLL_KEY_PREFIX = "nemu:scroll:";
// Long enough for cached infinite-scroll pages to lay out after a back
// navigation; the user's own scroll ends the wait sooner.
const RESTORE_TIMEOUT_MS = 2000;

export interface ScrollRestoreEnv {
  scrollHeight: () => number;
  viewportHeight: () => number;
  scrollTo: (y: number) => void;
  requestFrame: (callback: () => void) => number;
  cancelFrame: (handle: number) => void;
  now: () => number;
}

/**
 * Scrolls to `y` once the document is tall enough to reach it, checking every
 * frame up to `timeoutMs`; past that it scrolls as far as the page allows.
 * Returns a cancel function.
 */
export function restoreScrollWhenReachable(
  y: number,
  env: ScrollRestoreEnv,
  timeoutMs = RESTORE_TIMEOUT_MS
): () => void {
  const deadline = env.now() + timeoutMs;
  let handle = 0;
  let cancelled = false;
  const attempt = () => {
    if (cancelled) return;
    const reachable = env.scrollHeight() - env.viewportHeight() >= y;
    if (reachable || env.now() >= deadline) {
      env.scrollTo(y);
    } else {
      handle = env.requestFrame(attempt);
    }
  };
  handle = env.requestFrame(attempt);
  return () => {
    cancelled = true;
    env.cancelFrame(handle);
  };
}

/**
 * Hook to save and restore window scroll position.
 * Works with virtualized lists by waiting for content to render.
 *
 * @param key - Unique key to identify the scroll position (e.g., sourceKey)
 * @param ready - Whether content is ready for scroll restoration (e.g., data loaded)
 */
export function useScrollRestoration(key: string, ready: boolean) {
  const scrollKey = SCROLL_KEY_PREFIX + key;
  const lastScrollRef = useRef(0);
  const hasRestoredRef = useRef(false);

  // Track scroll position continuously (React Router resets scrollY before cleanup)
  useEffect(() => {
    const handleScroll = () => {
      lastScrollRef.current = window.scrollY;
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Save scroll position on unmount
  useEffect(() => {
    return () => {
      if (lastScrollRef.current > 0) {
        sessionStorage.setItem(scrollKey, String(lastScrollRef.current));
      }
    };
  }, [scrollKey]);

  // Restore scroll position after content loads
  useEffect(() => {
    if (!ready || hasRestoredRef.current) return;

    const savedY = sessionStorage.getItem(scrollKey);
    if (!savedY) return;
    hasRestoredRef.current = true;
    sessionStorage.removeItem(scrollKey);

    const cancel = restoreScrollWhenReachable(parseFloat(savedY), {
      scrollHeight: () => document.documentElement.scrollHeight,
      viewportHeight: () => window.innerHeight,
      scrollTo: (y) => window.scrollTo(0, y),
      requestFrame: (callback) => requestAnimationFrame(callback),
      cancelFrame: (handle) => cancelAnimationFrame(handle),
      now: () => performance.now(),
    });
    // The user scrolling first wins over the saved position.
    const userEvents = ["wheel", "touchstart", "keydown"] as const;
    const stop = () => {
      cancel();
      for (const type of userEvents) window.removeEventListener(type, stop);
    };
    for (const type of userEvents) window.addEventListener(type, stop, { passive: true });
    return stop;
  }, [ready, scrollKey]);
}
