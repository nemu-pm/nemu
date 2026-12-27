/**
 * Agent State Store
 *
 * Tracks Nemu Agent connection status and provides reactive updates.
 * The store logic lives in `./agent-store` so the probe can be injected.
 */

import { getAgentStatus } from "@/lib/agent";
import { createAgentStore } from "./agent-store";

export const useAgentStore = createAgentStore(() => getAgentStatus(true));

// Auto-check on app start
if (typeof window !== "undefined") {
  // Initial check after short delay (let app hydrate first)
  setTimeout(() => {
    void useAgentStore.getState().checkStatus();
  }, 500);

  // Re-check periodically (every 30s)
  setInterval(() => {
    void useAgentStore.getState().checkStatus();
  }, 30000);
}
