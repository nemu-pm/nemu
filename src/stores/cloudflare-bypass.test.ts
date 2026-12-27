import { describe, expect, it } from "bun:test";
import { createCloudflareBypassStore } from "./cloudflare-bypass";

const HOLD_MS = 40;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("cloudflare bypass store", () => {
  it("closes a succeeded dialog after the hold", async () => {
    const store = createCloudflareBypassStore(HOLD_MS);
    store.getState().show("https://a.example/");
    store.getState().reportProgress("opening", "https://a.example/");
    store.getState().reportProgress("waiting", "https://a.example/");
    store.getState().reportProgress("success", "https://a.example/");
    expect(store.getState()).toMatchObject({ open: true, status: "success" });
    await wait(HOLD_MS * 2);
    expect(store.getState()).toMatchObject({
      open: false,
      status: "idle",
      url: null,
    });
  });

  // B5: the 1.5 s close timer had no cleanup; a dialog shown for a second
  // source inside that window was closed by the first success.
  it("does not close a dialog shown for another challenge during the hold", async () => {
    const store = createCloudflareBypassStore(HOLD_MS);
    store.getState().reportProgress("opening", "https://a.example/");
    store.getState().reportProgress("success", "https://a.example/");
    store.getState().show("https://b.example/");
    await wait(HOLD_MS * 2);
    expect(store.getState()).toMatchObject({
      open: true,
      status: "idle",
      url: "https://b.example/",
    });
  });

  it("stays hidden when the user closes it during the hold", async () => {
    const store = createCloudflareBypassStore(HOLD_MS);
    store.getState().reportProgress("opening", "https://a.example/");
    store.getState().reportProgress("success", "https://a.example/");
    store.getState().hide();
    await wait(HOLD_MS * 2);
    expect(store.getState()).toMatchObject({ open: false, status: "idle" });
  });

  // B6: a second challenged request while the agent is working.
  it("keeps a live bypass on screen when another request asks to show", () => {
    const store = createCloudflareBypassStore(HOLD_MS);
    store.getState().reportProgress("opening", "https://a.example/");
    store.getState().reportProgress("waiting", "https://a.example/");
    store.getState().show("https://b.example/");
    expect(store.getState()).toMatchObject({
      open: true,
      status: "waiting",
      url: "https://a.example/",
    });
  });
});
