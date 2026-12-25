/**
 * Cloudflare bypass dialog state (web)
 *
 * The pure part of `cloudflare-bypass-dialog.tsx`: what the dialog shows for
 * a bypass driven by the Nemu Agent. The agent reports progress for one url
 * in the order opening → waiting → success | failed; any other surface asks
 * to `show` the dialog when a request hits a challenge.
 */

export type CloudflareBypassStatus =
  | "idle" // shown, no bypass reported yet
  | "opening" // the agent is opening the bypass window
  | "waiting" // the agent waits for the user to solve the challenge
  | "success"
  | "failed";

export const CLOUDFLARE_BYPASS_PROGRESS_STATUSES = [
  "opening",
  "waiting",
  "success",
  "failed",
] as const;

export type CloudflareBypassProgressStatus =
  (typeof CLOUDFLARE_BYPASS_PROGRESS_STATUSES)[number];

export interface CloudflareBypassState {
  open: boolean;
  status: CloudflareBypassStatus;
  url: string | null;
}

export type CloudflareBypassEvent =
  | { type: "show"; url: string | null }
  | { type: "hide" }
  | { type: "progress"; status: CloudflareBypassProgressStatus; url: string }
  // The success hold elapsed (1.5 s after `success`).
  | { type: "success-hold-elapsed" };

export const INITIAL_CLOUDFLARE_BYPASS_STATE: CloudflareBypassState = {
  open: false,
  status: "idle",
  url: null,
};

export const CLOUDFLARE_BYPASS_SUCCESS_HOLD_MS = 1500;

export function isCloudflareBypassInFlight(
  status: CloudflareBypassStatus,
): boolean {
  return status === "opening" || status === "waiting";
}

export function isCloudflareBypassProgressStatus(
  value: unknown,
): value is CloudflareBypassProgressStatus {
  return (CLOUDFLARE_BYPASS_PROGRESS_STATUSES as readonly unknown[]).includes(
    value,
  );
}

export function reduceCloudflareBypass(
  state: CloudflareBypassState,
  event: CloudflareBypassEvent,
): CloudflareBypassState {
  switch (event.type) {
    case "show":
      // A second challenged request while the agent is already working keeps
      // the live bypass on screen instead of resetting it to "idle".
      if (state.open && isCloudflareBypassInFlight(state.status)) return state;
      return { open: true, status: "idle", url: event.url };
    case "hide":
      return INITIAL_CLOUDFLARE_BYPASS_STATE;
    case "progress":
      // Progress lands whether or not the dialog is open: a bypass the user
      // dismissed can still succeed, and the browse page reloads on success.
      return event.status === "opening"
        ? { open: true, status: "opening", url: event.url }
        : { ...state, status: event.status };
    case "success-hold-elapsed":
      return state.status === "success"
        ? INITIAL_CLOUDFLARE_BYPASS_STATE
        : state;
  }
}
