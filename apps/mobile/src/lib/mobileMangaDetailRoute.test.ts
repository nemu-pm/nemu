import { describe, expect, test } from "bun:test";
import { makeSourceLinkId } from "@/data/schema";
import { resolveHref } from "expo-router/build/link/href";
import { getStateFromPath } from "expo-router/build/fork/getStateFromPath";
import {
  resolveMobileMangaDetailExitAction,
  canSelectMobileMangaDetailSourceTab,
  getMobileMangaDetailRouteIdCandidates,
  getMobileMangaDetailRouteSourceParam,
  mobileMangaDetailHref,
  mobileMangaDetailRouteParam,
  normalizeMobileMangaDetailSourceParam,
  resolveMobileMangaDetailSelectedSourceId,
  shouldRedirectMissingMobileMangaDetailEntry,
} from "./mobileMangaDetailRoute";

const sources = [
  { id: "source-link-1" },
  { id: "source-link-2" },
  { id: "source-link-3" },
];

/** Manga keys real sources use, plus every character a URL treats specially. */
const AWKWARD_MANGA_KEYS = [
  "series:chained-soldier", // Chikari manhwa (novels are bare slugs)
  "shadow-slave",
  "/series/the-legend-of-the-northern-blade",
  "https://example.com/manga/1?lang=en&page=2#top",
  "a b+c",
  "100%",
  "50% off",
  "a%2Fb", // a key that is itself percent-encoded
  "%E0%A4%A", // a malformed escape
  "x?y#z&w=v",
  "semi;colon,comma@at$dollar",
  "tilde~star*bang!quote'paren()",
  "北斗の拳",
  "emoji 🙂",
  "back\\slash",
  "[brackets]{braces}|pipe^caret`tick\"dq<lt>gt",
];

function libraryItemIdFor(mangaKey: string) {
  return `source:${makeSourceLinkId("aidoku-community", "en.chikari", mangaKey)}`;
}

// The app's routes, as far as the library detail is concerned.
const ROUTE_CONFIG = {
  screens: {
    "(tabs)": {
      path: "",
      screens: {
        library: { path: "library", screens: { index: "", "[id]": ":id" } },
      },
    },
  },
};

/** What `useLocalSearchParams` does to every value it returns. */
function hookDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * `router.push(href)` as the detail screen reads it: Expo Router's href
 * builder and path parser, then the hook's decode.
 */
function readPushedParams(href: Parameters<typeof resolveHref>[0]) {
  type ParsedRoute = { params?: Record<string, string>; state?: { routes: ParsedRoute[] } };
  const state = getStateFromPath(resolveHref(href), ROUTE_CONFIG) as
    | { routes: ParsedRoute[] }
    | undefined;
  let route = state?.routes[0];
  while (route?.state) route = route.state.routes.at(-1);
  const params = route?.params ?? {};
  return Object.fromEntries(
    Object.entries(params).map(([key, value]) => [key, hookDecode(value)]),
  );
}

describe("library detail route ids", () => {
  test("a pushed id reaches the screen exactly, whatever the source key holds", () => {
    for (const key of AWKWARD_MANGA_KEYS) {
      const id = libraryItemIdFor(key);
      const zoom = `grid:${id}`;
      const read = readPushedParams(
        mobileMangaDetailHref(id, { zoom: mobileMangaDetailRouteParam(zoom) }),
      );
      expect(read.id).toBe(id);
      expect(read.zoom).toBe(zoom);
      expect(getMobileMangaDetailRouteIdCandidates(read.id)[0]).toBe(id);
    }
  });

  test("an id pushed as is loses its escapes on the way (the Chikari bug)", () => {
    const id = libraryItemIdFor("series:chained-soldier");
    expect(id).toBe("source:aidoku-community:en.chikari:series%3Achained-soldier");
    expect(
      readPushedParams({ pathname: "/library/[id]", params: { id } }).id,
    ).toBe("source:aidoku-community:en.chikari:series:chained-soldier");
  });

  test("links pushed before the fix still find their title", () => {
    for (const key of AWKWARD_MANGA_KEYS) {
      const id = libraryItemIdFor(key);
      const legacy = readPushedParams({ pathname: "/library/[id]", params: { id } });
      expect(getMobileMangaDetailRouteIdCandidates(legacy.id)).toContain(id);
    }
  });

  test("a reader that decodes one time fewer still finds the title", () => {
    for (const key of AWKWARD_MANGA_KEYS) {
      const id = libraryItemIdFor(key);
      expect(
        getMobileMangaDetailRouteIdCandidates(mobileMangaDetailRouteParam(id)),
      ).toContain(id);
    }
  });

  test("ids that are not source titles pass through", () => {
    expect(getMobileMangaDetailRouteIdCandidates("  local-1  ")).toEqual(["local-1"]);
    expect(getMobileMangaDetailRouteIdCandidates(["a/b", "ignored"])).toEqual([
      "a/b",
      "a%2Fb",
    ]);
    expect(getMobileMangaDetailRouteIdCandidates(undefined)).toEqual([]);
  });

  test("a selected source tab survives setParams and the hook's decode", () => {
    const linkIds = AWKWARD_MANGA_KEYS.map((key) =>
      makeSourceLinkId("aidoku-community", "en.chikari", key),
    );
    const tabs = [{ id: "first" }, ...linkIds.map((id) => ({ id }))];
    for (const linkId of linkIds) {
      // setParams puts the value in the route state as is.
      const param = getMobileMangaDetailRouteSourceParam(linkId, tabs)!;
      const read = normalizeMobileMangaDetailSourceParam(hookDecode(param));
      expect(resolveMobileMangaDetailSelectedSourceId(tabs, read, null)).toBe(linkId);
    }
  });
});

describe("mobile manga detail route helpers", () => {
  test("normalizes source query params", () => {
    expect(normalizeMobileMangaDetailSourceParam(undefined)).toBeNull();
    expect(normalizeMobileMangaDetailSourceParam("")).toBeNull();
    expect(normalizeMobileMangaDetailSourceParam("  source-link-2  ")).toBe(
      "source-link-2",
    );
    expect(
      normalizeMobileMangaDetailSourceParam([
        " source-link-3 ",
        "source-link-2",
      ]),
    ).toBe("source-link-3");
  });

  test("resolves route source before fallback selection", () => {
    expect(
      resolveMobileMangaDetailSelectedSourceId(
        sources,
        "source-link-3",
        "source-link-2",
      ),
    ).toBe("source-link-3");
  });

  test("falls back to the first source for invalid route source params", () => {
    expect(
      resolveMobileMangaDetailSelectedSourceId(
        sources,
        "deleted-source",
        "source-link-2",
      ),
    ).toBe("source-link-1");
  });

  test("uses the state fallback when no route source is present", () => {
    expect(
      resolveMobileMangaDetailSelectedSourceId(
        sources,
        null,
        "source-link-2",
      ),
    ).toBe("source-link-2");
    expect(
      resolveMobileMangaDetailSelectedSourceId(
        sources,
        null,
        "deleted-source",
      ),
    ).toBe("source-link-1");
  });

  test("keeps first source URLs clean and preserves non-first selections", () => {
    expect(
      getMobileMangaDetailRouteSourceParam("source-link-1", sources),
    ).toBeUndefined();
    expect(
      getMobileMangaDetailRouteSourceParam("source-link-2", sources),
    ).toBe("source-link-2");
    expect(
      getMobileMangaDetailRouteSourceParam("new-source", sources),
    ).toBe("new-source");
    expect(getMobileMangaDetailRouteSourceParam(null, sources)).toBeUndefined();
  });

  test("redirects missing entries only after a successful detail load", () => {
    expect(
      shouldRedirectMissingMobileMangaDetailEntry({
        loading: false,
        error: null,
        hasEntry: false,
      }),
    ).toBe(true);
    expect(
      shouldRedirectMissingMobileMangaDetailEntry({
        loading: true,
        error: null,
        hasEntry: false,
      }),
    ).toBe(false);
    expect(
      shouldRedirectMissingMobileMangaDetailEntry({
        loading: false,
        error: "offline",
        hasEntry: false,
      }),
    ).toBe(false);
    expect(
      shouldRedirectMissingMobileMangaDetailEntry({
        loading: false,
        error: null,
        hasEntry: true,
      }),
    ).toBe(false);
  });

  test("gates selected source tabs as no-op selections", () => {
    expect(
      canSelectMobileMangaDetailSourceTab({
        selected: false,
        disabled: false,
      }),
    ).toBe(true);
    expect(
      canSelectMobileMangaDetailSourceTab({
        selected: true,
        disabled: false,
      }),
    ).toBe(false);
    expect(
      canSelectMobileMangaDetailSourceTab({
        selected: false,
        disabled: true,
      }),
    ).toBe(false);
  });
});

describe("resolveMobileMangaDetailExitAction", () => {
  test("pops back to the screen that pushed the detail instead of stacking a second library", () => {
    expect(
      resolveMobileMangaDetailExitAction({ alreadyExiting: false, canDismiss: true }),
    ).toBe("back");
  });

  test("a detail with nothing beneath it replaces itself with the library", () => {
    expect(
      resolveMobileMangaDetailExitAction({ alreadyExiting: false, canDismiss: false }),
    ).toBe("replace-library");
  });

  test("the removal flow and the missing-entry redirect exit only once", () => {
    expect(
      resolveMobileMangaDetailExitAction({ alreadyExiting: true, canDismiss: true }),
    ).toBe("none");
    expect(
      resolveMobileMangaDetailExitAction({ alreadyExiting: true, canDismiss: false }),
    ).toBe("none");
  });
});
