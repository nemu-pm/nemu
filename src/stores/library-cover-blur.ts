import { create, type StoreApi, type UseBoundStore } from "zustand";

const BLUR_EXPLICIT_COVERS_KEY = "nemu:library-blur-explicit-covers";

function getStoredBlurExplicitCovers(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(BLUR_EXPLICIT_COVERS_KEY) === "true";
  } catch {
    return false;
  }
}

interface LibraryCoverBlurState {
  /** Blur Library covers of titles from sources rated NSFW (`isLibraryCoverBlurred`). */
  blurExplicitCovers: boolean;
  setBlurExplicitCovers: (enabled: boolean) => void;
}

export type LibraryCoverBlurStore = UseBoundStore<StoreApi<LibraryCoverBlurState>>;

export function createLibraryCoverBlurStore(): LibraryCoverBlurStore {
  return create<LibraryCoverBlurState>((set) => ({
    blurExplicitCovers: getStoredBlurExplicitCovers(),

    setBlurExplicitCovers: (enabled) => {
      try {
        localStorage.setItem(BLUR_EXPLICIT_COVERS_KEY, String(enabled));
      } catch {
        // Ignore localStorage errors
      }
      set({ blurExplicitCovers: enabled });
    },
  }));
}

// Singleton instance
export const libraryCoverBlurStore =
  typeof window !== "undefined" ? createLibraryCoverBlurStore() : null;
