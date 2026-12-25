import { describe, expect, mock, test } from "bun:test";
import type { ReactNativeOptions } from "@sentry/react-native";

type ErrorEvent = Parameters<NonNullable<ReactNativeOptions["beforeSend"]>>[0];

const calls: string[] = [];
let options: ReactNativeOptions | undefined;
let choice: string | null = null;

mock.module("@sentry/react-native", () => ({
  init: (next: ReactNativeOptions) => {
    calls.push("init");
    options = next;
  },
  setUser: (user: unknown) => calls.push(`setUser ${JSON.stringify(user)}`),
  close: async () => {
    calls.push("close");
  },
  reactNativeTracingIntegration: () => ({ name: "ReactNativeTracing" }),
  wrap: <T,>(root: T) => root,
  wrapExpoRouterErrorBoundary: <T,>(boundary: T) => boundary,
}));
mock.module("./mobileCrashReportsStorage", () => ({
  readMobileCrashReportsChoiceText: () => choice,
  writeMobileCrashReportsChoiceText: (text: string) => {
    choice = text;
  },
  removeSentryInstallationFile: () => calls.push("removeInstallationFile"),
}));

(globalThis as { __DEV__?: boolean }).__DEV__ = false;
process.env.EXPO_PUBLIC_SENTRY_DSN = "https://key@o1.ingest.us.sentry.io/2";

const { setMobileCrashReportsEnabled, startMobileCrashReporting } = await import(
  "./mobileCrashReporting"
);

const event = (): ErrorEvent => ({ type: undefined, message: "x" });

// One launch, in order: the module keeps its state for the process.
describe("crash reporting launch", () => {
  test("removes the installation file before the SDK starts, then tracks sessions", () => {
    expect(startMobileCrashReporting()).toBe(true);
    expect(calls).toEqual(["removeInstallationFile", "init", "setUser {}"]);
    expect(options?.enableAutoSessionTracking).toBe(true);
    expect(options?.sendDefaultPii).toBe(false);
    expect(options?.beforeSend!(event(), {})).not.toBeNull();
  });

  test("opting out drops events at once, closes the SDK, then removes the file", async () => {
    calls.length = 0;
    setMobileCrashReportsEnabled(false);
    expect(choice).toBe("off");
    expect(options?.beforeSend!(event(), {})).toBeNull();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual(["close", "removeInstallationFile"]);
  });

  test("an opted-out launch only removes the file", () => {
    calls.length = 0;
    expect(startMobileCrashReporting()).toBe(false);
    expect(calls).toEqual(["removeInstallationFile"]);
  });
});
