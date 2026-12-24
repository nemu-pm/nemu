import { describe, expect, test } from "bun:test";
import { isLibraryCoverBlurred, libraryCoverBlurChoiceAfterToggle } from "./cover-blur";

describe("isLibraryCoverBlurred", () => {
  test("blurs titles from NSFW sources when the setting is on", () => {
    expect(isLibraryCoverBlurred({ blurNsfwSources: true, sourceContentRatings: [0, 2] })).toBe(true);
    expect(isLibraryCoverBlurred({ blurNsfwSources: false, sourceContentRatings: [2] })).toBe(false);
  });

  test("leaves safe, suggestive and unrated sources alone", () => {
    expect(isLibraryCoverBlurred({ blurNsfwSources: true, sourceContentRatings: [0, 1, undefined] })).toBe(false);
    expect(isLibraryCoverBlurred({ blurNsfwSources: true, sourceContentRatings: [] })).toBe(false);
  });

  test("with the setting on, the per-title choice wins either way", () => {
    expect(isLibraryCoverBlurred({ choice: true, blurNsfwSources: true, sourceContentRatings: [0] })).toBe(true);
    expect(isLibraryCoverBlurred({ choice: false, blurNsfwSources: true, sourceContentRatings: [2] })).toBe(false);
  });

  test("with the setting off, nothing is blurred, whatever was chosen for a title", () => {
    expect(isLibraryCoverBlurred({ choice: true, blurNsfwSources: false, sourceContentRatings: [2] })).toBe(false);
  });
});

describe("libraryCoverBlurChoiceAfterToggle", () => {
  test("stores the opposite of what is shown", () => {
    expect(libraryCoverBlurChoiceAfterToggle({ blurred: false, blurredBySetting: false })).toBe(true);
    expect(libraryCoverBlurChoiceAfterToggle({ blurred: true, blurredBySetting: true })).toBe(false);
  });

  test("drops the choice when the setting alone gives the same result", () => {
    expect(libraryCoverBlurChoiceAfterToggle({ blurred: true, blurredBySetting: false })).toBeUndefined();
    expect(libraryCoverBlurChoiceAfterToggle({ blurred: false, blurredBySetting: true })).toBeUndefined();
  });
});
