const DEBUG_KEY = 'nemu:dual-read:debug';

export function isDualReadDebugEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const stored = window.localStorage.getItem(DEBUG_KEY);
    if (stored === '1' || stored === 'true') return true;
  } catch {
    // ignore storage errors
  }

  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('dualReadDebug') === '1';
  } catch {
    return false;
  }
}

/** Shared shape of the web and mobile dual-reader debug HUD stores. */
export type DualReadDebugEvent = {
  ts: number;
  type: string;
  data?: Record<string, unknown>;
};

export type DualReadDebugSnapshot = {
  ts: number;
  sessionKey: string | null;
  overlayEnabled: boolean;
  dualReadEnabled: boolean;

  visiblePageIndices: number[];
  stableVisiblePageIndices: number[];

  // Render plan matching
  lastRenderPlanRunTs: number | null;
  lastRenderPlanSummary: string | null;

  // Alignment scheduling
  lastAlignmentQueueTs: number | null;
  alignmentQueueTotal: number;
  alignmentQueueStable: number;
  alignmentQueueBackfill: number;
  alignmentQueueAvailableSlots: number;
  alignmentPending: number;
  alignmentControllers: number;
  alignmentRunQueue: number[];
};

export const DUAL_READ_DEBUG_MAX_EVENTS = 120;
export const DUAL_READ_DEBUG_MAX_QUEUE_PREVIEW = 80;

export function emptyDualReadDebugSnapshot(): DualReadDebugSnapshot {
  return {
    ts: Date.now(),
    sessionKey: null,
    overlayEnabled: false,
    dualReadEnabled: false,
    visiblePageIndices: [],
    stableVisiblePageIndices: [],
    lastRenderPlanRunTs: null,
    lastRenderPlanSummary: null,
    lastAlignmentQueueTs: null,
    alignmentQueueTotal: 0,
    alignmentQueueStable: 0,
    alignmentQueueBackfill: 0,
    alignmentQueueAvailableSlots: 0,
    alignmentPending: 0,
    alignmentControllers: 0,
    alignmentRunQueue: [],
  };
}
