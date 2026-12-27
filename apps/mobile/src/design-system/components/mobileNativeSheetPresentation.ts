/**
 * How long a re-presentation waits for the native host to report that the
 * previous presentation finished dismissing before presenting anyway.
 */
export const MOBILE_NATIVE_SHEET_REOPEN_DISMISS_TIMEOUT_MS = 600;
/**
 * After a re-presentation that did not wait for the native dismissal, a
 * dismissal reported this soon is the stale one of the previous presentation.
 */
export const MOBILE_NATIVE_SHEET_STALE_DISMISS_WINDOW_MS = 1500;

/**
 * The native sheet scaffold's presentation (audit sheets.md A): what the
 * native host is told, what the caller's `visible` asked for, and the
 * re-presentation that waits for a dismissal the host may never report. The
 * scaffold keeps one of these in a ref, dispatches, and runs the effects the
 * reducer hands back; the sheet ref, the reopen timer and the native calls
 * stay in the scaffold.
 *
 * - `hidden`: nothing presented; the native host is at index -1.
 * - `presented`: a presentation is up until the host reports its dismissal.
 *   Only that report (`native-dismissed`) frees the sheet; JS visibility
 *   never does.
 * - `closing`: `close()` was sent to the host; the content ignores touches so
 *   a second tap cannot act while the dismissal animates.
 * - `reopen-pending`: the caller wants the sheet up again while a dismissal
 *   is in flight (`visible` came back, or the opening control was tapped
 *   again). The next presentation starts when the host reports the dismissal
 *   or after `MOBILE_NATIVE_SHEET_REOPEN_DISMISS_TIMEOUT_MS`.
 * - `restarting`: an index -1 frame is committed; the next `sync` presents a
 *   new cycle without reporting a close to the caller.
 */
export type MobileNativeSheetPhase =
  | "hidden"
  | "presented"
  | "closing"
  | "reopen-pending"
  | "restarting";

export type MobileNativeSheetPresentationState = {
  phase: MobileNativeSheetPhase;
  /** The caller's `visible`, as last synced by the scaffold's visibility effect. */
  visible: boolean;
  /**
   * A dismissal reported before this time belongs to the presentation the
   * reopen timeout gave up on; it may have taken the new one with it, so the
   * sheet presents again instead of closing.
   */
  staleDismissUntil: number | null;
};

export type MobileNativeSheetPresentationEvent =
  /** The visibility effect ran: the caller's `visible` and whether `presentRequest` moved. */
  | { type: "sync"; visible: boolean; presentRequested: boolean }
  /** The dismiss control or Android Back asked for a close. */
  | { type: "close-requested" }
  /** The native host reported that its presentation finished dismissing. */
  | { type: "native-dismissed"; at: number }
  | { type: "reopen-timeout"; at: number };

export type MobileNativeSheetPresentationEffect =
  /** Send `close()` to the native host. */
  | "close-native"
  /** The sheet is down: tell the caller (`onClose`, then `onDismiss`). */
  | "report-close"
  | "arm-reopen-timeout"
  | "clear-reopen-timeout";

export function initialMobileNativeSheetPresentationState(
  visible: boolean,
): MobileNativeSheetPresentationState {
  return { phase: visible ? "presented" : "hidden", visible, staleDismissUntil: null };
}

/** The value for the native host's index (0 or -1). */
export function isMobileNativeSheetPresented(state: MobileNativeSheetPresentationState): boolean {
  return (
    state.phase === "presented" || state.phase === "closing" || state.phase === "reopen-pending"
  );
}

/**
 * Chrome and content ignore touches and are hidden from accessibility while a
 * close is in flight or the caller no longer wants the sheet up. `visible` is
 * the caller's current prop, which can be ahead of the last sync by a render.
 */
export function isMobileNativeSheetInteractionLocked(
  state: MobileNativeSheetPresentationState,
  visible: boolean,
): boolean {
  return state.phase !== "presented" || !visible;
}

type Transition = {
  state: MobileNativeSheetPresentationState;
  effects: MobileNativeSheetPresentationEffect[];
};

const NO_EFFECTS: MobileNativeSheetPresentationEffect[] = [];

export function reduceMobileNativeSheetPresentation(
  state: MobileNativeSheetPresentationState,
  event: MobileNativeSheetPresentationEvent,
): Transition {
  switch (event.type) {
    case "sync": {
      const opened = event.visible && !state.visible;
      const synced = event.visible === state.visible ? state : { ...state, visible: event.visible };
      if (!event.visible) {
        switch (state.phase) {
          case "presented":
            return { state: { ...synced, phase: "closing" }, effects: ["close-native"] };
          case "reopen-pending":
            return { state: { ...synced, phase: "closing" }, effects: ["clear-reopen-timeout"] };
          case "restarting":
            // Nothing is presented yet: the cancelled reopen simply ends.
            return { state: { ...synced, phase: "hidden" }, effects: NO_EFFECTS };
          default:
            return { state: synced, effects: NO_EFFECTS };
        }
      }
      switch (state.phase) {
        case "hidden":
          // An opening tap while the sheet is hidden but the caller still says
          // `visible` (it kept `visible` after `onClose`) presents at once.
          if (!opened && !event.presentRequested) return { state: synced, effects: NO_EFFECTS };
          return { state: { ...synced, phase: "presented" }, effects: NO_EFFECTS };
        case "presented":
          // An opening tap while the sheet is already meant to be up: the tap
          // reached the control the sheet should be covering (a presentation
          // left invisible). Close it and present again rather than ignore
          // the tap.
          if (!opened && !event.presentRequested) return { state: synced, effects: NO_EFFECTS };
          return {
            state: { ...synced, phase: "reopen-pending" },
            effects: ["close-native", "arm-reopen-timeout"],
          };
        case "closing":
          // The native host has not reported the previous dismissal yet:
          // present again only once it has, or after the timeout.
          if (!opened && !event.presentRequested) return { state: synced, effects: NO_EFFECTS };
          return { state: { ...synced, phase: "reopen-pending" }, effects: ["arm-reopen-timeout"] };
        case "reopen-pending":
          return { state: synced, effects: NO_EFFECTS };
        case "restarting":
          // The index -1 frame is committed (the dismissal was reported or
          // timed out), so the fresh presentation no longer races the prior
          // platform animation.
          return { state: { ...synced, phase: "presented" }, effects: NO_EFFECTS };
      }
      return { state: synced, effects: NO_EFFECTS };
    }
    case "close-requested":
      if (state.phase !== "presented") return { state, effects: NO_EFFECTS };
      return { state: { ...state, phase: "closing" }, effects: ["close-native"] };
    case "native-dismissed": {
      const stale = state.staleDismissUntil;
      const consumed = stale === null ? state : { ...state, staleDismissUntil: null };
      const closeInFlight = state.phase === "closing" || state.phase === "reopen-pending";
      if (stale !== null && event.at < stale && state.visible && !closeInFlight) {
        // The late dismissal of the presentation the timeout gave up on: it
        // may have taken the new one with it, so present again.
        return { state: { ...consumed, phase: "restarting" }, effects: NO_EFFECTS };
      }
      switch (state.phase) {
        case "reopen-pending":
          // A reopen arrived after native dismissal had already started. Let
          // the completed native close commit an index -1 frame, then present
          // the new visibility cycle without reporting a stale close.
          return {
            state: { ...consumed, phase: "restarting" },
            effects: ["clear-reopen-timeout"],
          };
        case "presented":
        case "closing":
          return { state: { ...consumed, phase: "hidden" }, effects: ["report-close"] };
        default:
          return { state: consumed, effects: NO_EFFECTS };
      }
    }
    case "reopen-timeout":
      // A re-presentation waits for the native dismissal, but never forever:
      // a dismissal that is never reported must not swallow the opening tap.
      if (state.phase !== "reopen-pending") return { state, effects: NO_EFFECTS };
      return {
        state: {
          ...state,
          phase: "restarting",
          staleDismissUntil: event.at + MOBILE_NATIVE_SHEET_STALE_DISMISS_WINDOW_MS,
        },
        effects: NO_EFFECTS,
      };
  }
}

/**
 * Reduces in place on the scaffold's ref and hands back the effects. A module
 * function so the scaffold's dispatch keeps an empty dependency list.
 */
export function dispatchMobileNativeSheetPresentation(
  holder: { current: MobileNativeSheetPresentationState },
  event: MobileNativeSheetPresentationEvent,
): Transition {
  const next = reduceMobileNativeSheetPresentation(holder.current, event);
  holder.current = next.state;
  return next;
}
