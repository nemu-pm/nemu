import { afterAll, afterEach, describe, expect, mock, test } from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";
import { Window } from "happy-dom";

import type { ChapterSummary } from "@/data/schema";
import type { MobileReaderPage, MobileReaderPagesRefresh } from "@/sources/mobileSourcePages";
import { readerStripSessionKey, useReaderChapterStrip, type ReaderStripSegmentData } from "./useReaderChapterStrip";

// renderHook needs a DOM. Bun runs every test file in one process, so the
// globals go back afterwards for the tests that expect no `window`.
const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const windowInstance = new Window();
globalThis.window = windowInstance as unknown as typeof globalThis.window;
globalThis.document = windowInstance.document as unknown as typeof globalThis.document;
(globalThis as { __DEV__?: boolean }).__DEV__ = false;

afterEach(() => cleanup());

afterAll(() => {
  globalThis.window = originalWindow;
  globalThis.document = originalDocument;
  void windowInstance.happyDOM.close();
});

/** Newest first, as the reader keeps its index. */
const chapters: ChapterSummary[] = [{ id: "c3" }, { id: "c2" }, { id: "c1" }];

function pages(chapterId: string, count: number): MobileReaderPage[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${chapterId}-p${index + 1}`,
  })) as unknown as MobileReaderPage[];
}

function segment(chapterId: string, count: number): ReaderStripSegmentData {
  return { chapter: { id: chapterId }, pages: pages(chapterId, count), fetchedAt: 1 };
}

type Deferred = {
  resolve: (value: MobileReaderPagesRefresh | null) => void;
  promise: Promise<MobileReaderPagesRefresh | null>;
};

function deferred(): Deferred {
  let resolve!: Deferred["resolve"];
  const promise = new Promise<MobileReaderPagesRefresh | null>((settle) => {
    resolve = settle;
  });
  return { resolve, promise };
}

function ready(chapter: ChapterSummary, count: number, dispose = mock(() => {})) {
  return {
    status: "ready",
    chapter,
    pages: pages(chapter.id, count),
    pageProcessor: { dispose },
    fetchedAt: 2,
  } as unknown as MobileReaderPagesRefresh;
}

/** The open chapter, its pages and where the reader is; one fetch per call. */
function setup(input: { currentLocalIndex: number; canSplice?: () => boolean }) {
  const fetches: { chapter: ChapterSummary; deferred: Deferred }[] = [];
  const loadChapter = (chapter: ChapterSummary) => {
    const entry = { chapter, deferred: deferred() };
    fetches.push(entry);
    return entry.deferred.promise;
  };
  const canSplice = input.canSplice ?? (() => true);
  const current = segment("c2", 5);
  const hook = renderHook(
    (props: { enabled: boolean; currentLocalIndex: number }) =>
      useReaderChapterStrip({
        enabled: props.enabled,
        current,
        sessionKey: readerStripSessionKey("c2", 1),
        chapters,
        currentLocalIndex: props.currentLocalIndex,
        loadChapter,
        isHeadRemovalOffscreen: () => true,
        canPrepend: () => true,
        canSplicePrevious: canSplice,
      }),
    { initialProps: { enabled: true, currentLocalIndex: input.currentLocalIndex } },
  );
  return { hook, fetches };
}

const settle = () => act(async () => {});

describe("useReaderChapterStrip", () => {
  test("in the last pages the next chapter is fetched and joins; a stale fetch is dropped whole", async () => {
    const { hook, fetches } = setup({ currentLocalIndex: 4 });
    await settle();
    expect(fetches.map((fetch) => fetch.chapter.id)).toEqual(["c3"]);
    expect(hook.result.current.edges.next).toEqual({ chapterId: "c3", status: "loading" });

    // The list closes (the mode turned off) while the fetch is in flight.
    hook.rerender({ enabled: false, currentLocalIndex: 4 });
    await settle();
    const dispose = mock(() => {});
    await act(async () => {
      fetches[0]!.deferred.resolve(ready({ id: "c3" }, 4, dispose));
    });
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(hook.result.current.strip).toBeNull();

    // Back on: a fresh list, which fetches again and takes this result.
    hook.rerender({ enabled: true, currentLocalIndex: 4 });
    await settle();
    expect(fetches.map((fetch) => fetch.chapter.id)).toEqual(["c3", "c3"]);
    await act(async () => {
      fetches[1]!.deferred.resolve(ready({ id: "c3" }, 4));
    });
    expect(hook.result.current.segments.map((entry) => entry.chapter.id)).toEqual(["c2", "c3"]);
    expect(hook.result.current.edges.next).toBeNull();
    expect(hook.result.current.strip?.tail).toEqual({ kind: "end" });
  });

  test("a failed next chapter shows on the tail; retryNext fetches it again; a one-page chapter never joins", async () => {
    const { hook, fetches } = setup({ currentLocalIndex: 4 });
    await settle();
    await act(async () => {
      fetches[0]!.deferred.resolve(null);
    });
    expect(hook.result.current.edges.next).toEqual({ chapterId: "c3", status: "failed" });
    expect(hook.result.current.strip?.tail).toEqual({ kind: "next", chapter: { id: "c3" }, status: "failed" });

    act(() => hook.result.current.retryNext());
    await settle();
    expect(fetches).toHaveLength(2);
    const dispose = mock(() => {});
    await act(async () => {
      fetches[1]!.deferred.resolve(ready({ id: "c3" }, 1, dispose));
    });
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(hook.result.current.edges.next).toEqual({ chapterId: "c3", status: "failed" });
    expect(hook.result.current.segments.map((entry) => entry.chapter.id)).toEqual(["c2"]);
  });

  test("a fetched previous chapter is held until the splice is safe, then joins above", async () => {
    let safe = false;
    const { hook, fetches } = setup({ currentLocalIndex: 0, canSplice: () => safe });
    await settle();
    expect(fetches.map((fetch) => fetch.chapter.id)).toEqual(["c1"]);
    await act(async () => {
      fetches[0]!.deferred.resolve(ready({ id: "c1" }, 3));
    });
    // Deferred: the edge still says loading, nothing joined.
    expect(hook.result.current.edges.previous).toEqual({ chapterId: "c1", status: "loading" });
    expect(hook.result.current.segments.map((entry) => entry.chapter.id)).toEqual(["c2"]);
    let flushed = false;
    act(() => {
      flushed = hook.result.current.flushPrevious();
    });
    expect(flushed).toBe(false);

    safe = true;
    act(() => {
      flushed = hook.result.current.flushPrevious();
    });
    expect(flushed).toBe(true);
    expect(hook.result.current.segments.map((entry) => entry.chapter.id)).toEqual(["c1", "c2"]);
    expect(hook.result.current.strip?.currentIndex).toBe(1);
    expect(hook.result.current.edges.previous).toBeNull();
    // Rechecks do not fetch it again.
    act(() => hook.result.current.recheckPrevious());
    await settle();
    expect(fetches).toHaveLength(1);
  });
});
