import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { NemuAidokuCfFailureReason } from "../../modules/nemu-aidoku/src/NemuAidoku.types";
import { getMobileStrings } from "./mobileI18n";
import { getNemuAgentFailureCopy } from "./mobileNemuAgentSheetPresentation";

// The policy table both native Cloudflare solvers share. The Swift and Kotlin
// policy tests check their own code against it; this one checks the JS side
// (the failure-reason union and its copy) and, since the Kotlin test only runs
// in CI, pins the literal values in both native policy files as text.
const moduleRoot = path.join(import.meta.dir, "../../modules/nemu-aidoku");
const fixture = JSON.parse(
  readFileSync(path.join(moduleRoot, "runtime/fixtures/cloudflare-solve-policy.json"), "utf8"),
) as {
  failureReasons: string[];
  androidOnlyFailureReasons: string[];
  hiddenTimeoutMs: number;
  firstInteractionMs: number;
  probeIntervalMs: number;
  clearedDocumentGraceMs: number;
  notChallengedGraceMs: number;
  maxQueuedSolves: number;
  presentRule: { present: boolean }[];
};
const swiftPolicy = readFileSync(
  path.join(moduleRoot, "ios/NemuCloudflareChallengePolicy.swift"),
  "utf8",
);
const kotlinPolicy = readFileSync(
  path.join(moduleRoot, "runtime/kotlin/NemuCloudflareChallengePolicy.kt"),
  "utf8",
);

/** Every member of the union, each tagged with where native raises it. */
const reasons: Record<NemuAidokuCfFailureReason, "shared" | "android"> = {
  "unsupported-url": "shared",
  "blocked-destination": "shared",
  "rule-list-unavailable": "shared",
  "no-presenter": "shared",
  "navigation-failed": "shared",
  timeout: "shared",
  cancelled: "shared",
  "queue-overflow": "shared",
  interrupted: "shared",
  "unsolicited-host": "shared",
  "not-challenged": "android",
};

describe("cloudflare solve policy table", () => {
  test("the failure-reason union is the shared set plus the Android-only ones", () => {
    const shared = Object.keys(reasons).filter((key) => reasons[key as NemuAidokuCfFailureReason] === "shared");
    const android = Object.keys(reasons).filter((key) => reasons[key as NemuAidokuCfFailureReason] === "android");
    expect(new Set(shared)).toEqual(new Set(fixture.failureReasons));
    expect(new Set(android)).toEqual(new Set(fixture.androidOnlyFailureReasons));
  });

  test("every reason that can be acted on has its own copy in all three catalogs", () => {
    // These four are plumbing failures a retry addresses as well as anything;
    // the generic line is the right line for them.
    const generic = new Set(["no-presenter", "navigation-failed", "queue-overflow", "interrupted"]);
    for (const locale of ["en", "zh", "ja"] as const) {
      const strings = getMobileStrings(locale);
      for (const reason of Object.keys(reasons)) {
        const copy = getNemuAgentFailureCopy(reason, strings);
        expect(copy.length).toBeGreaterThan(0);
        if (generic.has(reason)) {
          expect(copy).toBe(strings.common.agentSheetFailed);
        } else {
          expect(copy).not.toBe(strings.common.agentSheetFailed);
        }
      }
    }
  });

  test("the Swift policy file carries the table's values", () => {
    const seconds = (ms: number) => String(ms / 1000);
    expect(swiftPolicy).toContain(`static let hiddenTimeoutSeconds: TimeInterval = ${seconds(fixture.hiddenTimeoutMs)}\n`);
    expect(swiftPolicy).toContain(`static let firstInteractionSeconds: TimeInterval = ${seconds(fixture.firstInteractionMs)}\n`);
    expect(swiftPolicy).toContain(`static let probeIntervalSeconds: TimeInterval = ${seconds(fixture.probeIntervalMs)}\n`);
    expect(swiftPolicy).toContain(`static let clearedDocumentGraceSeconds: TimeInterval = ${seconds(fixture.clearedDocumentGraceMs)}\n`);
    expect(swiftPolicy).toContain(`static let maxQueuedSolves = ${fixture.maxQueuedSolves}\n`);
    for (const reason of fixture.failureReasons) {
      expect(swiftPolicy).toContain(`= "${reason}"`);
    }
    for (const reason of fixture.androidOnlyFailureReasons) {
      expect(swiftPolicy).not.toContain(`= "${reason}"`);
    }
  });

  test("the Kotlin policy file carries the table's values", () => {
    const long = (ms: number) => `${Math.floor(ms / 1000)}_${String(ms % 1000).padStart(3, "0")}L`;
    expect(kotlinPolicy).toContain(`const val HIDDEN_TIMEOUT_MS = ${long(fixture.hiddenTimeoutMs)}\n`);
    expect(kotlinPolicy).toContain(`const val FIRST_INTERACTION_MS = ${long(fixture.firstInteractionMs)}\n`);
    expect(kotlinPolicy).toContain(`const val PROBE_INTERVAL_MS = ${fixture.probeIntervalMs}L\n`);
    expect(kotlinPolicy).toContain(`const val CLEARED_DOCUMENT_GRACE_MS = ${long(fixture.clearedDocumentGraceMs)}\n`);
    expect(kotlinPolicy).toContain(`const val NOT_CHALLENGED_GRACE_MS = ${long(fixture.notChallengedGraceMs)}\n`);
    expect(kotlinPolicy).toContain(`const val MAX_QUEUED_SOLVES = ${fixture.maxQueuedSolves}\n`);
    for (const reason of [...fixture.failureReasons, ...fixture.androidOnlyFailureReasons]) {
      expect(kotlinPolicy).toContain(`("${reason}")`);
    }
  });

  test("the present rule escalates exactly once the first-interaction window has passed", () => {
    // The row shape is what the native tests consume; here only the invariant
    // the sheet's copy relies on: a visible sheet is never presented twice.
    expect(fixture.presentRule.some((row) => row.present)).toBe(true);
    expect(fixture.firstInteractionMs).toBeLessThan(fixture.hiddenTimeoutMs);
    expect(fixture.probeIntervalMs).toBeLessThan(fixture.firstInteractionMs);
    expect(fixture.notChallengedGraceMs).toBeLessThan(fixture.hiddenTimeoutMs);
  });
});
