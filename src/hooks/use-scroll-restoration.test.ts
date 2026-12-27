import { describe, expect, test } from "bun:test";
import { restoreScrollWhenReachable, type ScrollRestoreEnv } from "./use-scroll-restoration";

function fakeEnv(viewport = 800) {
  let height = viewport;
  let time = 0;
  let queued: (() => void) | null = null;
  const scrolls: number[] = [];
  const env: ScrollRestoreEnv = {
    scrollHeight: () => height,
    viewportHeight: () => viewport,
    scrollTo: (y) => scrolls.push(y),
    requestFrame: (callback) => {
      queued = callback;
      return 1;
    },
    cancelFrame: () => {
      queued = null;
    },
    now: () => time,
  };
  const frame = (ms = 16) => {
    time += ms;
    const callback = queued;
    queued = null;
    callback?.();
  };
  return { env, scrolls, frame, setHeight: (next: number) => (height = next) };
}

describe("restoreScrollWhenReachable", () => {
  test("waits past ten frames for the list to grow tall enough", () => {
    const { env, scrolls, frame, setHeight } = fakeEnv();
    restoreScrollWhenReachable(3000, env);
    for (let i = 0; i < 30; i += 1) frame();
    expect(scrolls).toEqual([]);
    setHeight(3800);
    frame();
    expect(scrolls).toEqual([3000]);
  });

  test("needs the offset reachable, not just a document taller than it", () => {
    const { env, scrolls, frame, setHeight } = fakeEnv();
    restoreScrollWhenReachable(3000, env);
    setHeight(3200);
    frame();
    expect(scrolls).toEqual([]);
  });

  test("scrolls as far as it can once the wait times out", () => {
    const { env, scrolls, frame } = fakeEnv();
    restoreScrollWhenReachable(3000, env, 100);
    for (let i = 0; i < 10; i += 1) frame(20);
    expect(scrolls).toEqual([3000]);
  });

  test("cancelling stops the restore", () => {
    const { env, scrolls, frame, setHeight } = fakeEnv();
    const cancel = restoreScrollWhenReachable(3000, env);
    frame();
    cancel();
    setHeight(5000);
    frame();
    expect(scrolls).toEqual([]);
  });
});
