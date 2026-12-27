import { describe, expect, test } from "bun:test";
import {
  MOBILE_NATIVE_SHEET_REOPEN_DISMISS_TIMEOUT_MS,
  MOBILE_NATIVE_SHEET_STALE_DISMISS_WINDOW_MS,
  initialMobileNativeSheetPresentationState,
  isMobileNativeSheetInteractionLocked,
  isMobileNativeSheetPresented,
  reduceMobileNativeSheetPresentation,
  type MobileNativeSheetPresentationEffect,
  type MobileNativeSheetPresentationEvent,
  type MobileNativeSheetPresentationState,
} from "./mobileNativeSheetPresentation";

const show: MobileNativeSheetPresentationEvent = { type: "sync", visible: true, presentRequested: false };
const hide: MobileNativeSheetPresentationEvent = { type: "sync", visible: false, presentRequested: false };
const tap: MobileNativeSheetPresentationEvent = { type: "sync", visible: true, presentRequested: true };
const dismissed = (at: number): MobileNativeSheetPresentationEvent => ({ type: "native-dismissed", at });
const timeout = (at: number): MobileNativeSheetPresentationEvent => ({ type: "reopen-timeout", at });

/** Runs the events in order; returns the final state and every effect in order. */
function run(
  start: MobileNativeSheetPresentationState,
  events: MobileNativeSheetPresentationEvent[],
): { state: MobileNativeSheetPresentationState; effects: MobileNativeSheetPresentationEffect[] } {
  const effects: MobileNativeSheetPresentationEffect[] = [];
  let state = start;
  for (const event of events) {
    const next = reduceMobileNativeSheetPresentation(state, event);
    state = next.state;
    effects.push(...next.effects);
  }
  return { state, effects };
}

const hidden = initialMobileNativeSheetPresentationState(false);
const presented = run(hidden, [show]).state;

describe("reduceMobileNativeSheetPresentation", () => {
  test("the caller opens and closes the sheet; the close is reported when the host has dismissed", () => {
    const opened = reduceMobileNativeSheetPresentation(hidden, show);
    expect(opened.state.phase).toBe("presented");
    expect(opened.effects).toEqual([]);
    const closing = reduceMobileNativeSheetPresentation(opened.state, hide);
    expect(closing.state.phase).toBe("closing");
    expect(closing.effects).toEqual(["close-native"]);
    const down = reduceMobileNativeSheetPresentation(closing.state, dismissed(400));
    expect(down.state.phase).toBe("hidden");
    expect(down.effects).toEqual(["report-close"]);
  });

  test("a sheet mounted visible is presented and the first sync does nothing", () => {
    const state = initialMobileNativeSheetPresentationState(true);
    expect(state.phase).toBe("presented");
    expect(reduceMobileNativeSheetPresentation(state, show).state).toBe(state);
  });

  test("the user swipes the sheet away: one close report, and the caller's hide afterwards is inert", () => {
    const swiped = reduceMobileNativeSheetPresentation(presented, dismissed(10));
    expect(swiped.state.phase).toBe("hidden");
    expect(swiped.effects).toEqual(["report-close"]);
    const after = reduceMobileNativeSheetPresentation(swiped.state, hide);
    expect(after.state.phase).toBe("hidden");
    expect(after.effects).toEqual([]);
  });

  test("the dismiss control owns the first close; a second press while the host animates does nothing", () => {
    const first = reduceMobileNativeSheetPresentation(presented, { type: "close-requested" });
    expect(first.state.phase).toBe("closing");
    expect(first.effects).toEqual(["close-native"]);
    const second = reduceMobileNativeSheetPresentation(first.state, { type: "close-requested" });
    expect(second.state).toBe(first.state);
    expect(second.effects).toEqual([]);
    expect(isMobileNativeSheetPresented(first.state)).toBe(true);
    expect(isMobileNativeSheetInteractionLocked(first.state, true)).toBe(true);
  });

  test("a reopen during the close waits for the dismissal, then presents a new cycle without a close report", () => {
    const { state, effects } = run(presented, [hide, show, dismissed(300), show]);
    expect(effects).toEqual(["close-native", "arm-reopen-timeout", "clear-reopen-timeout"]);
    expect(state.phase).toBe("presented");
    expect(state.staleDismissUntil).toBeNull();
    const pending = run(presented, [hide, show]).state;
    expect(pending.phase).toBe("reopen-pending");
    expect(isMobileNativeSheetPresented(pending)).toBe(true);
    expect(isMobileNativeSheetInteractionLocked(pending, true)).toBe(true);
    const restarting = run(presented, [hide, show, dismissed(300)]).state;
    expect(isMobileNativeSheetPresented(restarting)).toBe(false);
  });

  test("a reopen whose dismissal never comes presents after the timeout and opens a stale window", () => {
    const at = 1_000;
    const { state, effects } = run(presented, [hide, show, timeout(at), show]);
    expect(effects).toEqual(["close-native", "arm-reopen-timeout"]);
    expect(state.phase).toBe("presented");
    expect(state.staleDismissUntil).toBe(at + MOBILE_NATIVE_SHEET_STALE_DISMISS_WINDOW_MS);
    expect(MOBILE_NATIVE_SHEET_REOPEN_DISMISS_TIMEOUT_MS).toBe(600);
  });

  test("a late dismissal inside the stale window presents again instead of closing", () => {
    const at = 1_000;
    const reopened = run(presented, [hide, show, timeout(at), show]).state;
    const late = reduceMobileNativeSheetPresentation(reopened, dismissed(at + 900));
    expect(late.state.phase).toBe("restarting");
    expect(late.state.staleDismissUntil).toBeNull();
    expect(late.effects).toEqual([]);
    const again = reduceMobileNativeSheetPresentation(late.state, show);
    expect(again.state.phase).toBe("presented");
    expect(again.effects).toEqual([]);
  });

  test("a late dismissal after the stale window closes the sheet (pinned: the window is the only guess)", () => {
    const at = 1_000;
    const reopened = run(presented, [hide, show, timeout(at), show]).state;
    const late = reduceMobileNativeSheetPresentation(
      reopened,
      dismissed(at + MOBILE_NATIVE_SHEET_STALE_DISMISS_WINDOW_MS),
    );
    expect(late.state.phase).toBe("hidden");
    expect(late.state.staleDismissUntil).toBeNull();
    expect(late.effects).toEqual(["report-close"]);
  });

  test("the stale window does not rescue a close the caller or the user asked for", () => {
    const at = 1_000;
    const reopened = run(presented, [hide, show, timeout(at), show]).state;
    const closing = run(reopened, [hide, dismissed(at + 100)]);
    expect(closing.effects).toEqual(["close-native", "report-close"]);
    expect(closing.state.phase).toBe("hidden");
    expect(closing.state.staleDismissUntil).toBeNull();
  });

  test("a tap on the opening control while the sheet is up closes it and presents it again", () => {
    const first = reduceMobileNativeSheetPresentation(presented, tap);
    expect(first.state.phase).toBe("reopen-pending");
    expect(first.effects).toEqual(["close-native", "arm-reopen-timeout"]);
    const second = reduceMobileNativeSheetPresentation(first.state, tap);
    expect(second.state).toBe(first.state);
    expect(second.effects).toEqual([]);
    const { state, effects } = run(first.state, [dismissed(200), show]);
    expect(effects).toEqual(["clear-reopen-timeout"]);
    expect(state.phase).toBe("presented");
  });

  test("a tap while the host is still closing joins the close already in flight", () => {
    const { state, effects } = run(presented, [{ type: "close-requested" }, tap]);
    expect(state.phase).toBe("reopen-pending");
    expect(effects).toEqual(["close-native", "arm-reopen-timeout"]);
  });

  test("the caller hides the sheet during a pending reopen: the timer is dropped and the close is reported", () => {
    const { state, effects } = run(presented, [hide, show, hide, timeout(700), dismissed(800)]);
    expect(effects).toEqual(["close-native", "arm-reopen-timeout", "clear-reopen-timeout", "report-close"]);
    expect(state.phase).toBe("hidden");
    expect(state.staleDismissUntil).toBeNull();
  });

  test("the caller hides the sheet before the restarted presentation: nothing closes and nothing is reported", () => {
    const { state, effects } = run(presented, [hide, show, dismissed(300), hide]);
    expect(effects).toEqual(["close-native", "arm-reopen-timeout", "clear-reopen-timeout"]);
    expect(state.phase).toBe("hidden");
    expect(isMobileNativeSheetPresented(state)).toBe(false);
    const shown = reduceMobileNativeSheetPresentation(state, show);
    expect(shown.state.phase).toBe("presented");
    expect(shown.effects).toEqual([]);
  });

  test("a tap while hidden but still `visible` presents at once", () => {
    const stayed = run(presented, [dismissed(10)]).state;
    expect(stayed).toMatchObject({ phase: "hidden", visible: true });
    const tapped = reduceMobileNativeSheetPresentation(stayed, tap);
    expect(tapped.state.phase).toBe("presented");
    expect(tapped.effects).toEqual([]);
  });

  test("a timeout or dismissal outside a reopen leaves the state untouched", () => {
    for (const state of [hidden, presented]) {
      expect(reduceMobileNativeSheetPresentation(state, timeout(5)).state).toBe(state);
    }
    expect(reduceMobileNativeSheetPresentation(hidden, dismissed(5)).state).toBe(hidden);
    expect(reduceMobileNativeSheetPresentation(hidden, { type: "close-requested" }).state).toBe(hidden);
  });

  test("the lock follows the caller's prop before the sync catches up", () => {
    expect(isMobileNativeSheetInteractionLocked(presented, true)).toBe(false);
    expect(isMobileNativeSheetInteractionLocked(presented, false)).toBe(true);
    expect(isMobileNativeSheetInteractionLocked(hidden, true)).toBe(true);
  });
});
