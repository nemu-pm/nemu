import { describe, expect, test } from "bun:test";
import { getMobileStrings } from "@/lib/mobileI18n";
import { getMobileReaderOfflineChapterState } from "./mobileReaderOfflineChapter";

describe("reader offline chapter state", () => {
  test("is an error the reader retries on reconnect, in every language", () => {
    for (const language of ["en", "zh", "ja"] as const) {
      const state = getMobileReaderOfflineChapterState(getMobileStrings(language));
      expect(state.status).toBe("error");
      expect(state.title.length).toBeGreaterThan(0);
      expect(state.detail.length).toBeGreaterThan(0);
    }
    expect(getMobileReaderOfflineChapterState(getMobileStrings("en"))).toEqual({
      status: "error",
      title: "Not downloaded",
      detail: "This chapter opens when you're back online.",
    });
  });
});
