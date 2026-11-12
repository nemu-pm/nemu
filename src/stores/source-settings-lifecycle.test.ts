import { describe, expect, it } from "bun:test";
import {
  INITIAL_SOURCE_SETTINGS_LIFECYCLE,
  mergeLoadedSourceSettings,
  reduceSourceSettingsLifecycle,
  type SourceSettingsLifecycle,
  type SourceSettingsLifecycleEvent,
  type SourceSettingsPhase,
} from "./source-settings-lifecycle";

const at = (phase: SourceSettingsPhase, error: string | null = null) =>
  ({ phase, error }) satisfies SourceSettingsLifecycle;

describe("reduceSourceSettingsLifecycle", () => {
  const table: Array<
    [SourceSettingsLifecycle, SourceSettingsLifecycleEvent, SourceSettingsLifecycle]
  > = [
    [at("idle"), { type: "load-start" }, at("loading")],
    [at("loading"), { type: "load-start" }, at("loading")],
    [at("ready"), { type: "load-start" }, at("ready")],
    [at("failed", "Error"), { type: "load-start" }, at("loading")],
    [at("loading"), { type: "load-ok" }, at("ready")],
    [at("idle"), { type: "load-ok" }, at("idle")],
    [at("loading"), { type: "load-failed", error: "Error" }, at("failed", "Error")],
    [at("ready"), { type: "load-failed", error: "Error" }, at("ready")],
    [at("idle"), { type: "cleared" }, at("ready")],
    [at("loading"), { type: "cleared" }, at("ready")],
    [at("failed", "Error"), { type: "cleared" }, at("ready")],
    [at("loading"), { type: "clear-failed" }, at("idle")],
    [at("ready"), { type: "clear-failed" }, at("ready")],
    [at("failed", "Error"), { type: "clear-failed" }, at("failed", "Error")],
    [at("ready"), { type: "retired" }, at("retired")],
    [at("retired"), { type: "load-start" }, at("retired")],
    [at("retired"), { type: "cleared" }, at("retired")],
  ];

  it("starts idle without an error", () => {
    expect(INITIAL_SOURCE_SETTINGS_LIFECYCLE).toEqual(at("idle"));
  });

  it.each(table)("%j + %j → %j", (state, event, next) => {
    expect(reduceSourceSettingsLifecycle(state, event)).toEqual(next);
  });
});

describe("mergeLoadedSourceSettings", () => {
  it("lets live values win and writes nothing when nothing was edited", () => {
    const { values, writes } = mergeLoadedSourceSettings(
      new Map([["a", { token: "persisted", language: "en" }]]),
      new Map([["a", { token: "live" }]]),
      new Map(),
    );
    expect(values).toEqual(new Map([["a", { token: "live", language: "en" }]]));
    expect(writes).toEqual([]);
  });

  it("drops a reset record and persists what was set after the reset", () => {
    const { values, writes } = mergeLoadedSourceSettings(
      new Map([["a", { token: "persisted", language: "en" }]]),
      new Map([["a", { language: "ja" }]]),
      new Map([["a", { reset: true, deletedKeys: new Set() }]]),
    );
    expect(values).toEqual(new Map([["a", { language: "ja" }]]));
    expect(writes).toEqual([
      { kind: "save", sourceKey: "a", values: { language: "ja" } },
    ]);
  });

  it("removes deleted keys from the persisted record and deletes an emptied one", () => {
    const { values, writes } = mergeLoadedSourceSettings(
      new Map([
        ["a", { token: "persisted", language: "en" }],
        ["b", { token: "persisted" }],
      ]),
      new Map(),
      new Map([
        ["a", { reset: false, deletedKeys: new Set(["token"]) }],
        ["b", { reset: false, deletedKeys: new Set(["token"]) }],
      ]),
    );
    expect(values).toEqual(new Map([["a", { language: "en" }]]));
    expect(writes).toEqual([
      { kind: "save", sourceKey: "a", values: { language: "en" } },
      { kind: "delete", sourceKey: "b" },
    ]);
  });
});
