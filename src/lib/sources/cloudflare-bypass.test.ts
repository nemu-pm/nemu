import { describe, expect, it } from "bun:test";
import {
  INITIAL_CLOUDFLARE_BYPASS_STATE,
  isCloudflareBypassProgressStatus,
  reduceCloudflareBypass,
  type CloudflareBypassEvent,
  type CloudflareBypassState,
  type CloudflareBypassStatus,
} from "./cloudflare-bypass";

const at = (
  status: CloudflareBypassStatus,
  open = true,
  url: string | null = "https://a.example/",
): CloudflareBypassState => ({ open, status, url });

describe("reduceCloudflareBypass", () => {
  const table: Array<
    [string, CloudflareBypassState, CloudflareBypassEvent, CloudflareBypassState]
  > = [
    [
      "show opens idle",
      INITIAL_CLOUDFLARE_BYPASS_STATE,
      { type: "show", url: "https://a.example/" },
      at("idle"),
    ],
    [
      "show without a url",
      INITIAL_CLOUDFLARE_BYPASS_STATE,
      { type: "show", url: null },
      at("idle", true, null),
    ],
    // B6: a second challenged request must not reset a live bypass.
    [
      "show during opening keeps the live bypass",
      at("opening"),
      { type: "show", url: "https://b.example/" },
      at("opening"),
    ],
    [
      "show during waiting keeps the live bypass",
      at("waiting"),
      { type: "show", url: "https://b.example/" },
      at("waiting"),
    ],
    [
      "show after success starts a new session",
      at("success"),
      { type: "show", url: "https://b.example/" },
      at("idle", true, "https://b.example/"),
    ],
    [
      "show after failure starts a new session",
      at("failed"),
      { type: "show", url: "https://b.example/" },
      at("idle", true, "https://b.example/"),
    ],
    [
      "show while hidden with a stale in-flight status starts fresh",
      at("waiting", false),
      { type: "show", url: "https://b.example/" },
      at("idle", true, "https://b.example/"),
    ],
    ["hide resets", at("waiting"), { type: "hide" }, INITIAL_CLOUDFLARE_BYPASS_STATE],
    [
      "opening progress opens the dialog for that url",
      INITIAL_CLOUDFLARE_BYPASS_STATE,
      { type: "progress", status: "opening", url: "https://a.example/" },
      at("opening"),
    ],
    [
      "waiting progress follows opening",
      at("opening"),
      { type: "progress", status: "waiting", url: "https://a.example/" },
      at("waiting"),
    ],
    [
      "success progress lands even when hidden",
      at("waiting", false),
      { type: "progress", status: "success", url: "https://a.example/" },
      at("success", false),
    ],
    [
      "failed progress",
      at("waiting"),
      { type: "progress", status: "failed", url: "https://a.example/" },
      at("failed"),
    ],
    [
      "the success hold closes a succeeded dialog",
      at("success"),
      { type: "success-hold-elapsed" },
      INITIAL_CLOUDFLARE_BYPASS_STATE,
    ],
    // B5: a hold timer that outlived its session must not close a new one.
    [
      "the success hold leaves any other status alone",
      at("idle", true, "https://b.example/"),
      { type: "success-hold-elapsed" },
      at("idle", true, "https://b.example/"),
    ],
  ];

  it.each(table)("%s", (_name, state, event, next) => {
    expect(reduceCloudflareBypass(state, event)).toEqual(next);
  });
});

describe("isCloudflareBypassProgressStatus", () => {
  it("accepts only the four agent progress statuses", () => {
    expect(isCloudflareBypassProgressStatus("opening")).toBe(true);
    expect(isCloudflareBypassProgressStatus("success")).toBe(true);
    expect(isCloudflareBypassProgressStatus("idle")).toBe(false);
    expect(isCloudflareBypassProgressStatus("solved")).toBe(false);
    expect(isCloudflareBypassProgressStatus(undefined)).toBe(false);
  });
});
