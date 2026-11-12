import { describe, expect, test } from "bun:test";
import { resolveMobilePullToRefreshIndicatorVisible } from "./mobilePullToRefresh";
import {
  makeSourceLinkId,
  type InstalledSource,
  type LibraryEntry,
  type LocalSourceLink,
} from "@/data/schema";
import {
  applyMobileLatestChapterRefreshAttempt,
  applyMobileLatestChapterRefresh,
  canRefreshInstalledSource,
  findInstalledSourceForLink,
  hasMobileLibraryStaleSourceLinks,
  refreshMobileLibraryLatestChapters,
  getMobileLibraryRefreshLifecycleDecision,
  dispatchMobileLibraryRefresh,
  initialMobileLibraryRefreshState,
  isMobileLibraryRefreshAppActive,
  reduceMobileLibraryRefresh,
  sourceLinkNeedsLatestRefresh,
  type MobileLibraryRefreshEvent,
  type MobileLibraryRefreshState,
} from "./mobileLibraryRefresh";

function installedSource(overrides: Partial<InstalledSource> = {}): InstalledSource {
  return {
    id: "aidoku-community:en.example",
    registryId: "aidoku-community",
    sourceId: "en.example",
    name: "Example",
    version: 1,
    packageUri: "file:///cache/example.aix",
    packageMetadata: {
      sourceId: "en.example",
      name: "Example",
      version: 1,
      listings: [],
      filters: [],
      settings: [],
      hasWasm: true,
    },
    ...overrides,
  };
}

function sourceLink(
  sourceMangaId: string,
  overrides: Partial<LocalSourceLink> = {}
): LocalSourceLink {
  const registryId = "aidoku-community";
  const sourceId = "en.example";
  return {
    id: makeSourceLinkId(registryId, sourceId, sourceMangaId),
    libraryItemId: sourceMangaId,
    registryId,
    sourceId,
    sourceMangaId,
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

function entry(sourceLinks: LocalSourceLink[]): LibraryEntry {
  return {
    item: {
      libraryItemId: sourceLinks[0]?.libraryItemId ?? "item",
      metadata: { title: "Item" },
      inLibrary: true,
      createdAt: 100,
      updatedAt: 100,
    },
    sources: sourceLinks,
  };
}

describe("mobile library refresh", () => {
  test("allows scheduled refresh work only while the app is active", () => {
    expect(isMobileLibraryRefreshAppActive("active")).toBe(true);
    expect(isMobileLibraryRefreshAppActive("inactive")).toBe(false);
    expect(isMobileLibraryRefreshAppActive("background")).toBe(false);
    expect(isMobileLibraryRefreshAppActive("unknown")).toBe(false);
  });

  test("aborts on background and requests an immediate foreground catch-up", () => {
    expect(getMobileLibraryRefreshLifecycleDecision({
      previous: "active",
      next: "background",
      inFlight: true,
    })).toEqual({
      abortCurrent: true,
      refreshNow: false,
      refreshAfterInFlight: false,
    });
    expect(getMobileLibraryRefreshLifecycleDecision({
      previous: "background",
      next: "active",
      inFlight: false,
    })).toEqual({
      abortCurrent: false,
      refreshNow: true,
      refreshAfterInFlight: false,
    });
    expect(getMobileLibraryRefreshLifecycleDecision({
      previous: "inactive",
      next: "active",
      inFlight: true,
    })).toEqual({
      abortCurrent: false,
      refreshNow: false,
      refreshAfterInFlight: true,
    });
  });

  describe("reduceMobileLibraryRefresh (LibraryScreen's lifecycle)", () => {
    const request = (
      overrides: Partial<Extract<MobileLibraryRefreshEvent, { type: "refresh-requested" }>> = {},
    ): MobileLibraryRefreshEvent => ({
      type: "refresh-requested",
      interactive: false,
      force: false,
      loading: false,
      hasEntries: true,
      stale: () => true,
      ...overrides,
    });
    const idle = (overrides: Partial<MobileLibraryRefreshState> = {}): MobileLibraryRefreshState => ({
      ...initialMobileLibraryRefreshState("active"),
      ...overrides,
    });
    const running = (overrides: Partial<MobileLibraryRefreshState> = {}) =>
      idle({ phase: "running", run: 1, spinning: true, ...overrides });
    const finished = { type: "finished", run: 1 } as const;

    test("a launch check before the rows loaded waits; an interactive one does not", () => {
      const waiting = reduceMobileLibraryRefresh(idle(), request({ loading: true }));
      expect(waiting).toEqual({ state: idle({ launchPending: true }), effects: [] });
      expect(reduceMobileLibraryRefresh(idle(), request({ loading: true, interactive: true }))).toEqual({
        state: idle(),
        effects: [],
      });
      // Once the rows are there the idle task asks for the refresh.
      expect(reduceMobileLibraryRefresh(waiting.state, { type: "launch-refresh" })).toEqual({
        state: idle(),
        effects: ["refresh"],
      });
      expect(reduceMobileLibraryRefresh(idle(), { type: "launch-refresh" }).effects).toEqual([]);
    });

    test("starts only when active, idle, focused, with entries, and stale or forced", () => {
      expect(reduceMobileLibraryRefresh(idle(), request())).toEqual({
        state: running(),
        effects: ["start"],
      });
      let staleRead = false;
      expect(reduceMobileLibraryRefresh(idle({ appState: "background" }), request()).effects).toEqual([]);
      expect(reduceMobileLibraryRefresh(running(), request()).effects).toEqual([]);
      expect(reduceMobileLibraryRefresh(idle(), request({ hasEntries: false })).effects).toEqual([]);
      expect(reduceMobileLibraryRefresh(idle({ focused: false }), request()).effects).toEqual([]);
      expect(
        reduceMobileLibraryRefresh(
          idle(),
          request({
            stale: () => {
              staleRead = true;
              return false;
            },
          }),
        ).effects,
      ).toEqual([]);
      expect(staleRead).toBe(true);
      expect(reduceMobileLibraryRefresh(idle(), request({ force: true, stale: () => false })).effects).toEqual([
        "start",
      ]);
    });

    test("a run finishes into idle; a foreground that arrived meanwhile is caught up once", () => {
      expect(reduceMobileLibraryRefresh(running(), finished)).toEqual({
        state: idle({ run: 1 }),
        effects: ["spinner-off"],
      });
      expect(reduceMobileLibraryRefresh(running({ catchupPending: true }), finished)).toEqual({
        state: idle({ run: 1 }),
        effects: ["spinner-off", "catch-up"],
      });
      // Not focused any more (its spinner ended with the blur): the catch-up
      // waits for the next chance.
      expect(
        reduceMobileLibraryRefresh(
          running({ catchupPending: true, focused: false, spinning: false }),
          finished,
        ),
      ).toEqual({ state: idle({ run: 1, catchupPending: true, focused: false }), effects: [] });
      expect(reduceMobileLibraryRefresh(idle(), { type: "finished", run: 0 }).effects).toEqual([]);
    });

    test("blur aborts the run and focus lets the next one start", () => {
      expect(reduceMobileLibraryRefresh(running(), { type: "blurred" })).toEqual({
        state: running({ focused: false, spinning: false }),
        effects: ["abort", "spinner-off"],
      });
      expect(reduceMobileLibraryRefresh(idle(), { type: "blurred" })).toEqual({
        state: idle({ focused: false }),
        effects: ["abort"],
      });
      expect(reduceMobileLibraryRefresh(idle({ focused: false }), { type: "focused" })).toEqual({
        state: idle(),
        effects: [],
      });
    });

    test("app state: background aborts and stops the schedule; foreground refreshes or flags a catch-up", () => {
      expect(reduceMobileLibraryRefresh(running(), { type: "app-state", next: "background" })).toEqual({
        state: running({ appState: "background", spinning: false }),
        effects: ["abort", "spinner-off", "stop-schedule"],
      });
      expect(reduceMobileLibraryRefresh(idle(), { type: "app-state", next: "inactive" })).toEqual({
        state: idle({ appState: "inactive" }),
        effects: ["abort", "stop-schedule"],
      });
      expect(
        reduceMobileLibraryRefresh(idle({ appState: "background" }), { type: "app-state", next: "active" }),
      ).toEqual({ state: idle(), effects: ["refresh", "start-schedule"] });
      expect(
        reduceMobileLibraryRefresh(running({ appState: "inactive" }), { type: "app-state", next: "active" }),
      ).toEqual({ state: running({ catchupPending: true }), effects: ["start-schedule"] });
      // Active to active (a repeated event): the schedule is re-armed only if it stopped.
      expect(reduceMobileLibraryRefresh(idle(), { type: "app-state", next: "active" })).toEqual({
        state: idle(),
        effects: ["start-schedule"],
      });
    });

    test("the screen's dispatch advances its ref and hands back the effects", () => {
      const holder = { current: idle() };
      expect(dispatchMobileLibraryRefresh(holder, request())).toEqual(["start"]);
      expect(holder.current).toEqual(running());
      expect(dispatchMobileLibraryRefresh(holder, finished)).toEqual(["spinner-off"]);
      expect(holder.current).toEqual(idle({ run: 1 }));
    });

    /**
     * The screen's wiring of the lifecycle's run and spinner, as
     * LibraryScreen does it: `start` makes a fresh abort flag and shows the
     * spinner, `abort` flips the current flag, `spinner-off` ends the
     * spinner, and the run's `finally` dispatches `finished` with its id.
     */
    function libraryScreen(onSpinner: (refreshing: boolean) => void) {
      const holder = { current: idle() };
      const abortRef = { current: { aborted: false } };
      const apply = (effects: string[]) => {
        if (effects.includes("abort")) abortRef.current.aborted = true;
        if (effects.includes("spinner-off")) onSpinner(false);
      };
      return {
        get inFlight() {
          return holder.current.phase === "running";
        },
        /** A pull (forced, interactive): the run's flag and id, or null if nothing started. */
        pull() {
          const effects = dispatchMobileLibraryRefresh(holder, request({ force: true, interactive: true }));
          if (!effects.includes("start")) return null;
          const signal = { aborted: false };
          abortRef.current = signal;
          onSpinner(true);
          return { signal, run: holder.current.run };
        },
        blur: () => apply(dispatchMobileLibraryRefresh(holder, { type: "blurred" })),
        focus: () => apply(dispatchMobileLibraryRefresh(holder, { type: "focused" })),
        appState: (next: string) => apply(dispatchMobileLibraryRefresh(holder, { type: "app-state", next })),
        finish: (run: number) => apply(dispatchMobileLibraryRefresh(holder, { type: "finished", run })),
      };
    }

    test("one run at a time; the spinner follows each run", () => {
      const spinner: boolean[] = [];
      const screen = libraryScreen((refreshing) => spinner.push(refreshing));
      expect(screen.inFlight).toBe(false);
      const first = screen.pull();
      expect(first?.signal).toEqual({ aborted: false });
      expect(screen.inFlight).toBe(true);
      expect(screen.pull()).toBeNull();
      screen.finish(first!.run);
      expect(screen.inFlight).toBe(false);
      expect(spinner).toEqual([true, false]);
      const second = screen.pull();
      expect(second?.signal).not.toBe(first!.signal);
      expect(second?.run).not.toBe(first!.run);
      expect(spinner).toEqual([true, false, true]);
    });

    test("leaving the Library ends the spinner at once, not when the slow request returns", () => {
      // A pulled refresh, then a tap on a title while a rate-limited source
      // still holds the run: iOS froze the spinner off-window and the Library
      // came back to it, still, over the grid, until the request settled.
      for (const leave of ["blur", "background"] as const) {
        let refreshing = false;
        const screen = libraryScreen((next) => {
          refreshing = next;
        });
        const indicator = () =>
          resolveMobilePullToRefreshIndicatorVisible({ platform: "ios", refreshing, pulledByUser: true });
        const run = screen.pull()!;
        expect(indicator()).toBe(true);

        if (leave === "blur") screen.blur();
        else screen.appState("background");
        expect(run.signal.aborted).toBe(true);
        expect(indicator()).toBe(false);
        // Back on the Library, the run has not returned: a pull starts no
        // second one on top of it, and the spinner stays off.
        if (leave === "blur") screen.focus();
        else screen.appState("active");
        expect(screen.inFlight).toBe(true);
        expect(screen.pull()).toBeNull();
        expect(indicator()).toBe(false);

        screen.finish(run.run);
        expect(refreshing).toBe(false);
        expect(screen.inFlight).toBe(false);
        expect(screen.pull()).not.toBeNull();
      }
    });

    test("an abort with no run, a second abort or a stale finish changes nothing", () => {
      const spinner: boolean[] = [];
      const screen = libraryScreen((refreshing) => spinner.push(refreshing));
      screen.blur();
      screen.focus();
      expect(spinner).toEqual([]);
      const old = screen.pull()!;
      screen.blur();
      screen.blur();
      screen.focus();
      screen.finish(old.run);
      const current = screen.pull()!;
      screen.finish(old.run);
      expect(screen.inFlight).toBe(true);
      expect(current.signal.aborted).toBe(false);
      expect(spinner).toEqual([true, false, true]);
    });
  });

  test("detects stale source links from latest fetched time", () => {
    expect(sourceLinkNeedsLatestRefresh(sourceLink("missing"), 10_000)).toBe(true);
    expect(
      sourceLinkNeedsLatestRefresh(sourceLink("fresh", { latestFetchedAt: 9_000 }), 10_000, 2_000)
    ).toBe(false);
    expect(
      sourceLinkNeedsLatestRefresh(sourceLink("stale", { latestFetchedAt: 7_000 }), 10_000, 2_000)
    ).toBe(true);
  });

  test("detects whether any library source link is stale", () => {
    expect(
      hasMobileLibraryStaleSourceLinks(
        [entry([sourceLink("fresh", { latestFetchedAt: 9_500 })])],
        10_000,
        2_000
      )
    ).toBe(false);
    expect(
      hasMobileLibraryStaleSourceLinks(
        [entry([sourceLink("fresh", { latestFetchedAt: 9_500 }), sourceLink("missing")])],
        10_000,
        2_000
      )
    ).toBe(true);
  });

  test("ignores stale source links that do not have a refreshable runtime", () => {
    const staleTachiyomi = sourceLink("tachiyomi", {
      registryId: "tachiyomi-local",
      sourceId: "en.mangapill",
      latestFetchedAt: 1_000,
    });

    expect(canRefreshInstalledSource(installedSource())).toBe(true);
    expect(
      canRefreshInstalledSource(
        installedSource({
          id: "tachiyomi-local:en.mangapill",
          registryId: "tachiyomi-local",
          sourceId: "en.mangapill",
          packageUri: undefined,
          packageMetadata: undefined,
        }),
      ),
    ).toBe(false);
    expect(
      hasMobileLibraryStaleSourceLinks(
        [entry([staleTachiyomi])],
        10_000,
        2_000,
        [
          installedSource({
            id: "tachiyomi-local:en.mangapill",
            registryId: "tachiyomi-local",
            sourceId: "en.mangapill",
            packageUri: undefined,
            packageMetadata: undefined,
          }),
        ],
      )
    ).toBe(false);
  });

  test("skips a disabled source and counts it as blocked, not missing", async () => {
    const stale = sourceLink("stale", { latestFetchedAt: 1_000 });
    const off = installedSource({ disabled: true });

    expect(canRefreshInstalledSource(off)).toBe(false);
    expect(
      hasMobileLibraryStaleSourceLinks([entry([stale])], 10_000, 2_000, [off]),
    ).toBe(false);

    const saved: LocalSourceLink[] = [];
    const result = await refreshMobileLibraryLatestChapters({
      entries: [entry([stale])],
      installedSources: [off],
      getSourceSettings: async () => ({}),
      saveSourceLink: async (link) => {
        saved.push(link);
      },
      refreshLatestChapter: async () => {
        throw new Error("must not fetch through a disabled source");
      },
      force: true,
      now: () => 10_000,
    });

    expect(result).toMatchObject({
      checked: 0,
      refreshed: 0,
      blocked: 1,
      skippedMissingSource: 0,
    });
    expect(saved).toEqual([]);
  });

  test("matches installed source records after runtime normalization", () => {
    expect(
      findInstalledSourceForLink(
        [installedSource({ id: "aidoku-community:legacy", sourceId: undefined })],
        sourceLink("manga", { sourceId: "legacy" })
      )
    ).toMatchObject({ id: "aidoku-community:legacy" });
  });

  test("matches source links by registry id when package source ids differ", () => {
    expect(
      findInstalledSourceForLink(
        [
          installedSource({
            id: "aidoku-community:registry-id",
            sourceId: "manifest.id",
          }),
        ],
        sourceLink("manga", { sourceId: "registry-id" }),
      )
    ).toMatchObject({ sourceId: "manifest.id" });
  });

  test("updates latest chapter without acknowledging newer chapters", () => {
    const refreshed = applyMobileLatestChapterRefresh(
      sourceLink("manga", {
        latestChapter: { id: "c3", chapterNumber: 3 },
        updateAckChapter: { id: "c2", chapterNumber: 2 },
        updateAckChapterSortKey: "2",
      }),
      {
        status: "ready",
        runtime: "native-aidoku",
        latestChapter: { id: "c5", chapterNumber: 5 },
        fetchedAt: 500,
      }
    );

    expect(refreshed).toMatchObject({
      latestChapter: { id: "c5", chapterNumber: 5 },
      latestChapterSortKey: "5",
      updateAckChapter: { id: "c2", chapterNumber: 2 },
      updateAckChapterSortKey: "2",
      latestFetchedAt: 500,
      updatedAt: 500,
    });
  });

  test("initializes acknowledgement on first latest chapter refresh", () => {
    expect(
      applyMobileLatestChapterRefresh(sourceLink("manga"), {
        status: "ready",
        runtime: "native-aidoku",
        latestChapter: { id: "c1", chapterNumber: 1 },
        fetchedAt: 500,
      })
    ).toMatchObject({
      latestChapter: { id: "c1", chapterNumber: 1 },
      updateAckChapter: { id: "c1", chapterNumber: 1 },
      latestFetchedAt: 500,
    });
  });

  test("records failed refresh attempts without acknowledging chapters", () => {
    expect(
      applyMobileLatestChapterRefreshAttempt(
        sourceLink("manga", {
          latestChapter: { id: "c3", chapterNumber: 3 },
          latestFetchedAt: 100,
          updateAckChapter: { id: "c2", chapterNumber: 2 },
          updateAckChapterSortKey: "2",
          updatedAt: 50,
        }),
        10_000
      )
    ).toMatchObject({
      latestChapter: { id: "c3", chapterNumber: 3 },
      latestFetchedAt: 10_000,
      updateAckChapter: { id: "c2", chapterNumber: 2 },
      updateAckChapterSortKey: "2",
      updatedAt: 50,
    });
  });

  test("refreshes stale source links and skips fresh or missing packages", async () => {
    const saved: LocalSourceLink[] = [];
    const stale = sourceLink("stale", { latestFetchedAt: 1_000 });
    const fresh = sourceLink("fresh", { latestFetchedAt: 9_500 });
    const missing = sourceLink("missing", { sourceId: "missing", latestFetchedAt: 1_000 });

    const result = await refreshMobileLibraryLatestChapters({
      entries: [entry([stale, fresh, missing])],
      installedSources: [installedSource()],
      saveSourceLink: async (nextSourceLink) => {
        saved.push(nextSourceLink);
      },
      refreshLatestChapter: async (_source, mangaId) => ({
        status: "ready",
        runtime: "native-aidoku",
        latestChapter: { id: `${mangaId}-latest`, chapterNumber: 12 },
        fetchedAt: 10_000,
      }),
      now: () => 10_000,
      intervalMs: 2_000,
    });

    expect(result).toEqual({
      checked: 1,
      refreshed: 1,
      updated: 1,
      skippedFresh: 1,
      skippedMissingSource: 1,
      blocked: 0,
      failed: 0,
    });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      sourceMangaId: "stale",
      latestChapter: { id: "stale-latest", chapterNumber: 12 },
    });
  });

  test("keeps each fetched chapter list warm for the detail screen, at background priority", async () => {
    const stale = sourceLink("stale", { latestFetchedAt: 1_000 });
    const persisted: Array<{ id: string; title: string; count: number; fetchedAt: number }> = [];
    const priorities: unknown[] = [];

    const result = await refreshMobileLibraryLatestChapters({
      entries: [entry([stale])],
      installedSources: [installedSource()],
      saveSourceLink: async () => undefined,
      refreshLatestChapter: async (_source, mangaId, options) => {
        priorities.push(options?.priority);
        return {
          status: "ready",
          runtime: "native-aidoku",
          chapters: [
            { id: `${mangaId}-2`, chapterNumber: 2 },
            { id: `${mangaId}-1`, chapterNumber: 1 },
          ],
          latestChapter: { id: `${mangaId}-2`, chapterNumber: 2 },
          fetchedAt: 10_000,
        };
      },
      persistChapterList: async (link, title, chapters, fetchedAt) => {
        persisted.push({ id: link.id, title, count: chapters.length, fetchedAt });
      },
      now: () => 10_000,
      intervalMs: 2_000,
    });

    expect(result.refreshed).toBe(1);
    expect(priorities).toEqual(["background"]);
    expect(persisted).toEqual([
      { id: stale.id, title: "Item", count: 2, fetchedAt: 10_000 },
    ]);
  });

  test("a failing cache write never fails the update check", async () => {
    const saved: LocalSourceLink[] = [];
    const result = await refreshMobileLibraryLatestChapters({
      entries: [entry([sourceLink("stale", { latestFetchedAt: 1_000 })])],
      installedSources: [installedSource()],
      saveSourceLink: async (link) => {
        saved.push(link);
      },
      refreshLatestChapter: async () => ({
        status: "ready",
        runtime: "native-aidoku",
        chapters: [{ id: "c1" }],
        latestChapter: { id: "c1" },
        fetchedAt: 10_000,
      }),
      persistChapterList: async () => {
        throw new Error("disk full");
      },
      now: () => 10_000,
      intervalMs: 2_000,
    });
    expect(result).toMatchObject({ refreshed: 1, failed: 0 });
    expect(saved[0]?.latestChapter).toEqual({ id: "c1" });
  });

  test("can force fresh source links for manual refresh", async () => {
    const saved: LocalSourceLink[] = [];
    const fresh = sourceLink("fresh", { latestFetchedAt: 9_500 });

    const result = await refreshMobileLibraryLatestChapters({
      entries: [entry([fresh])],
      force: true,
      installedSources: [installedSource()],
      saveSourceLink: async (nextSourceLink) => {
        saved.push(nextSourceLink);
      },
      refreshLatestChapter: async (_source, mangaId) => ({
        status: "ready",
        runtime: "native-aidoku",
        latestChapter: { id: `${mangaId}-latest`, chapterNumber: 12 },
        fetchedAt: 10_000,
      }),
      now: () => 10_000,
      intervalMs: 2_000,
    });

    expect(result).toEqual({
      checked: 1,
      refreshed: 1,
      updated: 1,
      skippedFresh: 0,
      skippedMissingSource: 0,
      blocked: 0,
      failed: 0,
    });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      sourceMangaId: "fresh",
      latestChapter: { id: "fresh-latest", chapterNumber: 12 },
    });
  });

  test("does not invoke latest refresh for unsupported installed sources", async () => {
    const staleTachiyomi = sourceLink("tachiyomi", {
      registryId: "tachiyomi-local",
      sourceId: "en.mangapill",
      latestFetchedAt: 1_000,
    });
    let refreshCalled = false;

    const result = await refreshMobileLibraryLatestChapters({
      entries: [entry([staleTachiyomi])],
      installedSources: [
        installedSource({
          id: "tachiyomi-local:en.mangapill",
          registryId: "tachiyomi-local",
          sourceId: "en.mangapill",
          packageUri: undefined,
          packageMetadata: undefined,
        }),
      ],
      saveSourceLink: async () => {},
      refreshLatestChapter: async () => {
        refreshCalled = true;
        return {
          status: "ready",
          runtime: "native-aidoku",
          latestChapter: { id: "c1", chapterNumber: 1 },
          fetchedAt: 10_000,
        };
      },
      now: () => 10_000,
      intervalMs: 2_000,
    });

    expect(refreshCalled).toBe(false);
    expect(result).toEqual({
      checked: 0,
      refreshed: 0,
      updated: 0,
      skippedFresh: 0,
      skippedMissingSource: 0,
      blocked: 1,
      failed: 0,
    });
  });

  test("records blocked runtime attempts so auto refresh gets a cooldown", async () => {
    const saved: LocalSourceLink[] = [];
    const stale = sourceLink("blocked", { latestFetchedAt: 1_000 });

    const result = await refreshMobileLibraryLatestChapters({
      entries: [entry([stale])],
      installedSources: [installedSource()],
      saveSourceLink: async (nextSourceLink) => {
        saved.push(nextSourceLink);
      },
      refreshLatestChapter: async () => ({
        status: "blocked",
        reason: "runtime",
        detail: "Native bridge unavailable",
      }),
      now: () => 10_000,
      intervalMs: 2_000,
    });

    expect(result).toEqual({
      checked: 1,
      refreshed: 0,
      updated: 0,
      skippedFresh: 0,
      skippedMissingSource: 0,
      blocked: 1,
      failed: 0,
    });
    expect(saved).toEqual([
      expect.objectContaining({
        sourceMangaId: "blocked",
        latestFetchedAt: 10_000,
      }),
    ]);
  });

  test("keeps blocked runtime counters stable when recording the cooldown fails", async () => {
    const stale = sourceLink("blocked", { latestFetchedAt: 1_000 });
    const warn = console.warn;
    console.warn = () => {};

    try {
      const result = await refreshMobileLibraryLatestChapters({
        entries: [entry([stale])],
        installedSources: [installedSource()],
        saveSourceLink: async () => {
          throw new Error("store");
        },
        refreshLatestChapter: async () => ({
          status: "blocked",
          reason: "runtime",
          detail: "Native bridge unavailable",
        }),
        now: () => 10_000,
        intervalMs: 2_000,
      });

      expect(result).toEqual({
        checked: 1,
        refreshed: 0,
        updated: 0,
        skippedFresh: 0,
        skippedMissingSource: 0,
        blocked: 1,
        failed: 0,
      });
    } finally {
      console.warn = warn;
    }
  });

  test("records failed runtime attempts so auto refresh gets a cooldown", async () => {
    const saved: LocalSourceLink[] = [];
    const stale = sourceLink("failed", { latestFetchedAt: 1_000 });
    const warn = console.warn;
    console.warn = () => {};

    try {
      const result = await refreshMobileLibraryLatestChapters({
        entries: [entry([stale])],
        installedSources: [installedSource()],
        saveSourceLink: async (nextSourceLink) => {
          saved.push(nextSourceLink);
        },
        refreshLatestChapter: async () => {
          throw new Error("network");
        },
        now: () => 10_000,
        intervalMs: 2_000,
      });

      expect(result).toEqual({
        checked: 1,
        refreshed: 0,
        updated: 0,
        skippedFresh: 0,
        skippedMissingSource: 0,
        blocked: 0,
        failed: 1,
      });
      expect(saved).toEqual([
        expect.objectContaining({
          sourceMangaId: "failed",
          latestFetchedAt: 10_000,
        }),
      ]);
    } finally {
      console.warn = warn;
    }
  });

  test("aborts between chunks when the signal flips and reports partial work", async () => {
    const saved: LocalSourceLink[] = [];
    const staleLinks = [
      sourceLink("a", { latestFetchedAt: 1_000 }),
      sourceLink("b", { latestFetchedAt: 1_000 }),
      sourceLink("c", { latestFetchedAt: 1_000 }),
      sourceLink("d", { latestFetchedAt: 1_000 }),
    ];
    const signal = { aborted: false };
    let refreshCalls = 0;

    const result = await refreshMobileLibraryLatestChapters({
      entries: [entry(staleLinks)],
      installedSources: [installedSource()],
      saveSourceLink: async (nextSourceLink) => {
        saved.push(nextSourceLink);
      },
      refreshLatestChapter: async (_source, mangaId) => {
        refreshCalls += 1;
        // Flip the abort after the first chunk completes so the run stops
        // before processing the remaining links.
        if (refreshCalls >= 2) {
          signal.aborted = true;
        }
        return {
          status: "ready",
          runtime: "native-aidoku",
          latestChapter: { id: `${mangaId}-latest`, chapterNumber: 1 },
          fetchedAt: 10_000,
        };
      },
      now: () => 10_000,
      intervalMs: 2_000,
      maxConcurrentRequests: 2,
      signal,
    });

    expect(result.aborted).toBe(true);
    expect(result.refreshed).toBeLessThan(staleLinks.length);
    expect(refreshCalls).toBeLessThan(staleLinks.length);
    expect(saved.length).toBeLessThan(staleLinks.length);
  });

  test("does not apply failure cooldown when native HTTP is cancelled on background", async () => {
    const saved: LocalSourceLink[] = [];
    const signal = { aborted: false };
    const result = await refreshMobileLibraryLatestChapters({
      entries: [entry([sourceLink("backgrounded", { latestFetchedAt: 1_000 })])],
      installedSources: [installedSource()],
      saveSourceLink: async (nextSourceLink) => {
        saved.push(nextSourceLink);
      },
      refreshLatestChapter: async () => {
        signal.aborted = true;
        throw new Error("App is not active.");
      },
      now: () => 10_000,
      intervalMs: 2_000,
      signal,
    });

    expect(result.aborted).toBe(true);
    expect(result.failed).toBe(0);
    expect(saved).toEqual([]);
  });

  test("does not start source work when already backgrounded", async () => {
    let refreshCalls = 0;
    let cooldownWrites = 0;
    const result = await refreshMobileLibraryLatestChapters({
      entries: [entry([sourceLink("backgrounded", { latestFetchedAt: 1_000 })])],
      installedSources: [installedSource()],
      saveSourceLink: async () => {
        cooldownWrites += 1;
      },
      refreshLatestChapter: async () => {
        refreshCalls += 1;
        throw new Error("must not run");
      },
      now: () => 10_000,
      intervalMs: 2_000,
      signal: {
        aborted: !isMobileLibraryRefreshAppActive("background"),
      },
    });

    expect(result.aborted).toBe(true);
    expect(result.failed).toBe(0);
    expect(refreshCalls).toBe(0);
    expect(cooldownWrites).toBe(0);
  });

  test("completes fully and omits aborted when the signal never flips", async () => {
    const staleLinks = [
      sourceLink("a", { latestFetchedAt: 1_000 }),
      sourceLink("b", { latestFetchedAt: 1_000 }),
    ];
    const result = await refreshMobileLibraryLatestChapters({
      entries: [entry(staleLinks)],
      installedSources: [installedSource()],
      saveSourceLink: async () => {},
      refreshLatestChapter: async (_source, mangaId) => ({
        status: "ready",
        runtime: "native-aidoku",
        latestChapter: { id: `${mangaId}-latest`, chapterNumber: 1 },
        fetchedAt: 10_000,
      }),
      now: () => 10_000,
      intervalMs: 2_000,
      maxConcurrentRequests: 1,
      signal: { aborted: false },
    });

    expect(result.aborted).toBeUndefined();
    expect(result.refreshed).toBe(2);
  });
});
