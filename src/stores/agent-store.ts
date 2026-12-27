/**
 * Agent State Store factory
 *
 * `@/stores/agent` creates the app's instance with the real probe and the
 * boot/interval checks; this factory exists so the probe can be injected.
 */

import { create, type StoreApi, type UseBoundStore } from "zustand";
import type { AgentStatus } from "@/lib/agent";

export interface AgentStore {
  /** Current agent status */
  status: AgentStatus;
  /** Whether a status check is in progress */
  checking: boolean;
  /** Timestamp of last status check */
  lastChecked: number | null;
  /** Check agent status (async). Never rejects; one probe at a time. */
  checkStatus: () => Promise<void>;
}

export type AgentStoreApi = UseBoundStore<StoreApi<AgentStore>>;

export function createAgentStore(
  probe: () => Promise<AgentStatus>,
): AgentStoreApi {
  let inFlight: Promise<void> | null = null;

  return create<AgentStore>((set) => ({
    status: { available: false },
    checking: false,
    lastChecked: null,

    checkStatus: () => {
      // Overlapping checks (the 30 s interval and a manual refresh) share
      // one probe, so `status` always comes from the latest probe.
      if (inFlight) return inFlight;
      set({ checking: true });
      inFlight = (async () => {
        try {
          const status = await probe();
          set({ status, lastChecked: Date.now() });
        } catch {
          // A probe that throws means the agent is not reachable.
          set({ status: { available: false }, lastChecked: Date.now() });
        } finally {
          inFlight = null;
          set({ checking: false });
        }
      })();
      return inFlight;
    },
  }));
}
