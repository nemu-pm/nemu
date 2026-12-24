import { useCallback, useEffect, useRef, useState } from "react";
import { hapticConfirm, hapticError, hapticSelection } from "@/lib/haptics";
import { markMobilePerformance } from "@/lib/mobilePerformance";
import {
  extractMobileCloudflareSolveUrl,
  isMobileCloudflareError,
  validateMobileCloudflareOperationalUrl,
} from "@/lib/mobileSourceErrors";
import {
  initialNemuAgentSheetState,
  isNemuAgentSheetInflightStatus,
  reduceNemuAgentSheet,
  resolveNemuAgentAutoSolveUrl,
  resolveNemuAgentSolveCookieScope,
  resolveNemuAgentSolveKey,
  shouldRetryAfterNemuAgentDismiss,
  type NemuAgentSheetAction,
  type NemuAgentSheetContext,
  type NemuAgentSheetInflightStatus,
  type NemuAgentSheetStatus,
} from "@/lib/nemuAgentSheetReducer";
import type {
  NemuAidokuCfEventsMap,
  NemuAidokuCloudflareSolveOptions,
} from "../../modules/nemu-aidoku/src/NemuAidoku.types";

/**
 * Nemu Agent sheet state machine for Cloudflare-classified failures.
 *
 * Native verification is capability-gated on `supportsCloudflareSolver`. iOS
 * and Android implement it (an explicit, never-inline WebView solve confined to
 * the exact validated challenge host plus Cloudflare's challenge platform), so
 * where the flag is true the sheet is progress UI:
 * `reportError` opens it and immediately starts the solve. Where the flag is
 * false the sheet only explains the blocked source and offers no action.
 *
 * The pure reducer lives in `nemuAgentSheetReducer.ts` (unit-tested without a
 * React host). This hook adds native event subscription, haptics, the
 * post-success auto-dismiss + retry, and the native call itself. It is built
 * by `createUseNemuAgentSheet` over the slice of the native module it uses, so
 * `nemuAgentSheetHook.test.tsx` can drive it with a fake module; the app binds
 * the real one in `useNemuAgentSheet.ts`.
 */

/** The part of `NemuAidoku` the sheet drives. */
export interface NemuAgentSolverModule {
  getHttpClientStatus(): { supportsCloudflareSolver?: boolean | null };
  solveCloudflare(
    url: string,
    options?: NemuAidokuCloudflareSolveOptions | null,
  ): Promise<boolean>;
  cancelCloudflareSolve(): Promise<void>;
  addListener<EventName extends keyof NemuAidokuCfEventsMap>(
    eventName: EventName,
    listener: NemuAidokuCfEventsMap[EventName],
  ): { remove(): void };
}

export type UseNemuAgentSheetOptions = {
  /** Invoked after the sheet auto-dismisses on success so the caller can
   * re-run the source operation that hit the Cloudflare challenge. */
  onSuccess?: () => void;
  /** ms to hold the success state before auto-dismiss + `onSuccess`. */
  successHoldMs?: number;
  /**
   * Whether the screen that owns this sheet is the one the user is looking at.
   * A covered screen stays mounted and its slow requests still fail; it keeps
   * its inline error and opens nothing over the screen on top. Defaults to true.
   */
  focused?: boolean;
};

/**
 * How long a solved check stays answered for its source and host. The caller's
 * retry follows a solve at once, so a challenge inside this window means the
 * site refused the clearance it had just issued: solving again gives the same
 * answer, and doing it unasked would solve, retry and reopen without end. The
 * screen shows its own error and Retry instead.
 */
export const NEMU_AGENT_SOLVED_WINDOW_MS = 60_000;

export type NemuAgentSheetController = {
  visible: boolean;
  status: NemuAgentSheetStatus;
  url?: string;
  /** Machine-readable reason from the last native failure, if any. */
  failureReason?: string;
  /** The solve needed the user (native showed the challenge sheet). */
  interactive: boolean;
  /** The in-flight step the last failure interrupted, if any. */
  failedAt?: NemuAgentSheetInflightStatus;
  /**
   * Feed a source error through; opens the sheet only if it is
   * Cloudflare-classified, and starts the native solve right away when the
   * platform supports it. Returns true when the error was handled here.
   *
   * `context.sourceKey` is the installed source's runtime key — the same
   * string used as the request cookie scope — so a solved clearance cookie
   * lands in the jar the retried operation will read from.
   */
  reportError: (error: unknown, context?: NemuAgentSheetContext) => boolean;
  /** Kick off the on-demand native solve (the "Verify" action). No-op if no
   * challenge url is known or a solve is already in-flight. */
  verify: () => void;
  /** Alias for `verify` — the recovery action from the `failed` state. */
  retry: () => void;
  dismiss: () => void;
};

export function supportsNemuAgentSolver(module: NemuAgentSolverModule): boolean {
  try {
    return module.getHttpClientStatus().supportsCloudflareSolver === true;
  } catch {
    return false;
  }
}

export function createUseNemuAgentSheet(
  module: NemuAgentSolverModule,
  now: () => number = Date.now,
) {
  // Shared by every screen's sheet: the clearance a solve adopts belongs to the
  // source, not to the screen that asked for it.
  const solvedAt = new Map<string, number>();
  const wasJustSolved = (key: string | null): boolean => {
    if (key === null) return false;
    const at = solvedAt.get(key);
    if (at === undefined) return false;
    if (now() - at < NEMU_AGENT_SOLVED_WINDOW_MS) return true;
    solvedAt.delete(key);
    return false;
  };

  function useSolverEvent<EventName extends keyof NemuAidokuCfEventsMap>(
    eventName: EventName,
    listener: NemuAidokuCfEventsMap[EventName],
  ): void {
    useEffect(() => {
      const subscription = module.addListener(eventName, listener);
      return () => subscription.remove();
    }, [eventName, listener]);
  }

  return function useNemuAgentSheet(
    options: UseNemuAgentSheetOptions = {},
  ): NemuAgentSheetController {
    const successHoldMs = options.successHoldMs ?? 1200;

    // The reducer state, readable synchronously. `reportError` starts the
    // native solve before React re-renders, and several screens can report in
    // the same tick (or a second host can fail mid-solve), so the state the
    // auto-start gate judges against must already include the `start` the
    // previous report dispatched. The ref is the truth and `state` mirrors it
    // for rendering; in-flight is derived from it, never tracked beside it.
    const stateRef = useRef(initialNemuAgentSheetState);
    const [state, setState] = useState(initialNemuAgentSheetState);
    const dispatch = useCallback((action: NemuAgentSheetAction) => {
      const next = reduceNemuAgentSheet(stateRef.current, action);
      if (next === stateRef.current) return;
      stateRef.current = next;
      setState(next);
    }, []);

    // The source and host the running solve is for.
    const solveKeyRef = useRef<string | null>(null);
    const focusedRef = useRef(options.focused !== false);
    useEffect(() => {
      focusedRef.current = options.focused !== false;
    });

    // Keep the latest onSuccess in a ref (synced in an effect, not during
    // render) so the stable success-timeout effect always calls the current
    // callback without re-arming when its identity changes.
    const onSuccessRef = useRef(options.onSuccess);
    useEffect(() => {
      onSuccessRef.current = options.onSuccess;
    });

    useSolverEvent(
      "nemuAidokuCfSolveStart",
      useCallback(
        (payload: { url?: string } | undefined) => {
          dispatch({ type: "event", event: "nemuAidokuCfSolveStart", url: payload?.url });
        },
        [dispatch],
      ),
    );
    useSolverEvent(
      "nemuAidokuCfWaiting",
      useCallback(
        (payload: { url?: string } | undefined) => {
          dispatch({ type: "event", event: "nemuAidokuCfWaiting", url: payload?.url });
        },
        [dispatch],
      ),
    );
    useSolverEvent(
      "nemuAidokuCfCaptcha",
      useCallback(
        (payload: { url?: string } | undefined) => {
          // Native events reach every mounted screen's sheet; only the one
          // showing the solve speaks for it.
          if (stateRef.current.visible) void hapticSelection();
          dispatch({ type: "event", event: "nemuAidokuCfCaptcha", url: payload?.url });
        },
        [dispatch],
      ),
    );
    useSolverEvent(
      "nemuAidokuCfSuccess",
      useCallback(
        (payload: { url?: string } | undefined) => {
          if (stateRef.current.visible) {
            void hapticConfirm();
            if (solveKeyRef.current !== null) solvedAt.set(solveKeyRef.current, now());
          }
          dispatch({ type: "event", event: "nemuAidokuCfSuccess", url: payload?.url });
        },
        [dispatch],
      ),
    );
    useSolverEvent(
      "nemuAidokuCfFailed",
      useCallback(
        (payload: { url?: string; reason?: string } | undefined) => {
          if (!stateRef.current.visible) return;
          void hapticError();
          // The sheet localizes only a few reasons; keep the raw code in the
          // diagnostics stream so a live failure can be traced.
          markMobilePerformance("mobile.cloudflare.solve.failed", {
            reason: payload?.reason ?? "unknown",
          });
          dispatch({
            type: "event",
            event: "nemuAidokuCfFailed",
            url: payload?.url,
            reason: payload?.reason,
          });
        },
        [dispatch],
      ),
    );

    // Hold the success state briefly so the user sees the confirmation, then
    // auto-dismiss and let the caller retry the blocked source operation with
    // the fresh cf_clearance cookie.
    // One retry per success, whichever path closes the sheet first: the hold
    // timer, or the user dismissing during the hold.
    const successRetriedRef = useRef(false);
    const retryAfterSuccess = useCallback(() => {
      if (successRetriedRef.current) return;
      successRetriedRef.current = true;
      onSuccessRef.current?.();
    }, []);
    useEffect(() => {
      if (state.status !== "success") return;
      successRetriedRef.current = false;
      const id = setTimeout(() => {
        dispatch({ type: "dismiss" });
        retryAfterSuccess();
      }, successHoldMs);
      return () => clearTimeout(id);
    }, [dispatch, retryAfterSuccess, state.status, successHoldMs]);

    const startSolve = useCallback(
      (url: string, context: NemuAgentSheetContext | undefined) => {
        dispatch({ type: "start" });
        solveKeyRef.current = resolveNemuAgentSolveKey(url, context?.sourceKey);
        // Fire-and-forget: native events drive the rest. A rejection (web
        // shim, missing native module) and a synchronous throw (a native build
        // without the method) both surface as failed instead of escaping
        // `reportError`.
        void new Promise<boolean>((resolve) =>
          resolve(
            module.solveCloudflare(url, {
              // The jar native writes into must be the one the retried source
              // request reads from, which is the execution key, not the bare
              // source key the screens report.
              cookieScope: resolveNemuAgentSolveCookieScope(context?.sourceKey),
              userAgent: context?.userAgent ?? null,
            }),
          ),
        ).catch((error: unknown) => {
          markMobilePerformance("mobile.cloudflare.solve.failed", {
            reason: "native-rejected",
            detail: error instanceof Error ? error.message : String(error),
          });
          dispatch({ type: "event", event: "nemuAidokuCfFailed", url });
        });
      },
      [dispatch],
    );

    const reportError = useCallback(
      (error: unknown, context?: NemuAgentSheetContext) => {
        if (!isMobileCloudflareError(error)) return false;
        if (!focusedRef.current) return false;
        const reportedUrl = extractMobileCloudflareSolveUrl(error);
        if (
          reportedUrl !== undefined &&
          wasJustSolved(resolveNemuAgentSolveKey(reportedUrl, context?.sourceKey))
        ) {
          markMobilePerformance("mobile.cloudflare.solve.refused", {});
          return false;
        }
        // Where the solver exists the sheet is progress UI, not a prompt: start
        // immediately rather than waiting for a tap. Every reason not to — a
        // report the reducer itself ignores (including one landing mid-solve
        // or during the success hold), an error with no structured challenge
        // url — is decided by the pure helper, so the hook and the reducer
        // cannot drift apart on it.
        const autoSolveUrl = resolveNemuAgentAutoSolveUrl(stateRef.current, error, {
          solverSupported: supportsNemuAgentSolver(module),
        });
        dispatch({ type: "report-error", error, context });
        if (autoSolveUrl) startSolve(autoSolveUrl, context);
        return true;
      },
      [dispatch, startSolve],
    );

    const verify = useCallback(() => {
      const url = state.url
        ? validateMobileCloudflareOperationalUrl(state.url)
        : undefined;
      if (!url) return;
      if (!supportsNemuAgentSolver(module)) {
        void hapticError();
        dispatch({ type: "event", event: "nemuAidokuCfFailed", url });
        return;
      }
      startSolve(url, { sourceKey: state.sourceKey, userAgent: state.userAgent });
    }, [dispatch, startSolve, state.sourceKey, state.url, state.userAgent]);

    const dismiss = useCallback(() => {
      // Closing the sheet has to tear the native solve down too, otherwise a
      // hidden WebView keeps running the challenge with nothing listening.
      if (isNemuAgentSheetInflightStatus(stateRef.current.status)) {
        // Started inside a promise so a native build that predates this method
        // throws into the catch instead of out of `dismiss`.
        void Promise.resolve()
          .then(() => module.cancelCloudflareSolve())
          .catch(() => {});
      }
      // Closing during the success hold is not a cancel: the clearance is
      // already adopted, so the blocked operation still has to be retried.
      const retry =
        stateRef.current.visible &&
        shouldRetryAfterNemuAgentDismiss(stateRef.current.status);
      dispatch({ type: "dismiss" });
      if (retry) retryAfterSuccess();
    }, [dispatch, retryAfterSuccess]);

    return {
      visible: state.visible,
      status: state.status,
      url: state.url,
      failureReason: state.failureReason,
      interactive: state.interactive === true,
      failedAt: state.failedAt,
      reportError,
      verify,
      retry: verify,
      dismiss,
    };
  };
}
