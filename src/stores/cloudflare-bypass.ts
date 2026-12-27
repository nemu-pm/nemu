/**
 * Cloudflare bypass dialog store (web)
 *
 * One zustand store around `reduceCloudflareBypass`. The store owns the
 * success hold: a succeeded dialog closes itself after
 * CLOUDFLARE_BYPASS_SUCCESS_HOLD_MS unless a later event (a new `show`,
 * `hide`, or more progress) ends the hold first.
 */
import { create, type StoreApi, type UseBoundStore } from "zustand";
import {
  CLOUDFLARE_BYPASS_SUCCESS_HOLD_MS,
  INITIAL_CLOUDFLARE_BYPASS_STATE,
  reduceCloudflareBypass,
  type CloudflareBypassEvent,
  type CloudflareBypassProgressStatus,
  type CloudflareBypassState,
} from "@/lib/sources/cloudflare-bypass";

interface CloudflareBypassStore extends CloudflareBypassState {
  // A request hit a Cloudflare challenge; open the dialog for that url.
  show: (url?: string) => void;
  hide: () => void;
  // Progress reported by the Nemu Agent for a bypass it is running.
  reportProgress: (status: CloudflareBypassProgressStatus, url: string) => void;
}

export type CloudflareBypassStoreApi = UseBoundStore<
  StoreApi<CloudflareBypassStore>
>;

export function createCloudflareBypassStore(
  successHoldMs = CLOUDFLARE_BYPASS_SUCCESS_HOLD_MS,
): CloudflareBypassStoreApi {
  let successHold: ReturnType<typeof setTimeout> | null = null;
  const endSuccessHold = () => {
    if (successHold) clearTimeout(successHold);
    successHold = null;
  };

  return create<CloudflareBypassStore>((set, get) => {
    const dispatch = (event: CloudflareBypassEvent) => {
      const { open, status, url } = get();
      const next = reduceCloudflareBypass({ open, status, url }, event);
      set(next);
      // The hold belongs to one success; any later event ends it (B5: a
      // timer from an earlier success must not close a newly shown dialog).
      endSuccessHold();
      if (next.status === "success") {
        successHold = setTimeout(() => {
          successHold = null;
          dispatch({ type: "success-hold-elapsed" });
        }, successHoldMs);
      }
    };

    return {
      ...INITIAL_CLOUDFLARE_BYPASS_STATE,
      show: (url) => dispatch({ type: "show", url: url ?? null }),
      hide: () => dispatch({ type: "hide" }),
      reportProgress: (status, url) =>
        dispatch({ type: "progress", status, url }),
    };
  });
}

export const useCloudflareBypassStore = createCloudflareBypassStore();
