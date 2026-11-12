import { create } from 'zustand';
import {
  DUAL_READ_DEBUG_MAX_EVENTS as MAX_EVENTS,
  DUAL_READ_DEBUG_MAX_QUEUE_PREVIEW as MAX_QUEUE_PREVIEW,
  emptyDualReadDebugSnapshot as emptySnapshot,
  type DualReadDebugEvent,
  type DualReadDebugSnapshot,
} from '@nemu/core/dual-reader';

type DualReadDebugState = {
  snapshot: DualReadDebugSnapshot;
  events: DualReadDebugEvent[];
  setOverlayEnabled: (enabled: boolean) => void;
  clear: () => void;
  pushEvent: (type: string, data?: Record<string, unknown>) => void;
  updateSnapshot: (partial: Partial<DualReadDebugSnapshot>) => void;
  setAlignmentQueuePreview: (runQueue: number[]) => void;
};

export const useDualReadDebugStore = create<DualReadDebugState>((set) => ({
  snapshot: emptySnapshot(),
  events: [],
  setOverlayEnabled: (overlayEnabled) => {
    set((state) => ({ snapshot: { ...state.snapshot, overlayEnabled, ts: Date.now() } }));
  },
  clear: () => {
    set({ snapshot: emptySnapshot(), events: [] });
  },
  pushEvent: (type, data) => {
    const event: DualReadDebugEvent = { ts: Date.now(), type, data };
    set((state) => {
      const next = [...state.events, event];
      if (next.length > MAX_EVENTS) next.splice(0, next.length - MAX_EVENTS);
      return { events: next };
    });
  },
  updateSnapshot: (partial) => {
    set((state) => ({ snapshot: { ...state.snapshot, ...partial, ts: Date.now() } }));
  },
  setAlignmentQueuePreview: (runQueue) => {
    const preview = runQueue.slice(0, MAX_QUEUE_PREVIEW);
    set((state) => ({ snapshot: { ...state.snapshot, alignmentRunQueue: preview, ts: Date.now() } }));
  },
}));


