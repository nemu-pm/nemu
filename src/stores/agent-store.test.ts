import { describe, expect, it } from "bun:test";
import type { AgentStatus } from "@/lib/agent";
import { createAgentStore } from "./agent-store";

describe("agent store checkStatus", () => {
  it("records a resolved probe and clears checking", async () => {
    const store = createAgentStore(async () => ({
      available: true,
      version: "1.2.3",
    }));
    const check = store.getState().checkStatus();
    expect(store.getState().checking).toBe(true);
    await check;
    expect(store.getState()).toMatchObject({
      checking: false,
      status: { available: true, version: "1.2.3" },
    });
    expect(store.getState().lastChecked).not.toBeNull();
  });

  // B7: a rejected probe left `checking: true` for the session and the
  // timer callers dropped an unhandled rejection.
  it("treats a rejected probe as unavailable and never rejects", async () => {
    const store = createAgentStore(async () => {
      throw new Error("network");
    });
    store.setState({ status: { available: true, version: "old" } });
    await expect(store.getState().checkStatus()).resolves.toBeUndefined();
    expect(store.getState()).toMatchObject({
      checking: false,
      status: { available: false },
    });
    expect(store.getState().lastChecked).not.toBeNull();
  });

  it("shares one probe between overlapping checks", async () => {
    let probes = 0;
    let release!: (status: AgentStatus) => void;
    const store = createAgentStore(() => {
      probes += 1;
      return new Promise<AgentStatus>((resolve) => {
        release = resolve;
      });
    });
    const first = store.getState().checkStatus();
    const second = store.getState().checkStatus();
    expect(second).toBe(first);
    release({ available: true });
    await first;
    expect(probes).toBe(1);
    expect(store.getState().checking).toBe(false);

    // A later check after the first settled probes again.
    const third = store.getState().checkStatus();
    expect(third).not.toBe(first);
    release({ available: false });
    await third;
    expect(probes).toBe(2);
    expect(store.getState().status).toEqual({ available: false });
  });
});
