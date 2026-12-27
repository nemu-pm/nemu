// Base (non-native) memory environment: nothing to read. Metro resolves
// `mobileMemoryEnvironment.native.ts` on iOS/Android; bun's test runner and
// Expo web resolve this file.
import type { MobileMemoryReading } from "./mobileMemoryDiagnostics";

export function readMobileMemory(): MobileMemoryReading | null {
  return null;
}

export function isMobileAppActive(): boolean {
  return true;
}

export function onMobileAppActiveChange(_listener: (active: boolean) => void): () => void {
  return () => {};
}

export function onMobileMemoryWarning(_listener: () => void): () => void {
  return () => {};
}
