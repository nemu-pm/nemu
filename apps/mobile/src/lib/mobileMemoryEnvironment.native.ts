import { AppState } from "react-native";
import { readNativeMemoryStatus } from "../../modules/nemu-window-layout";
import type { MobileMemoryReading } from "./mobileMemoryDiagnostics";

// What mobileMemoryDiagnostics reads on a device: the native headroom (iOS;
// null on Android), AppState's active changes and memory warnings
// (UIApplicationDidReceiveMemoryWarningNotification on iOS).

export function readMobileMemory(): MobileMemoryReading | null {
  return readNativeMemoryStatus();
}

export function isMobileAppActive(): boolean {
  return AppState.currentState === "active";
}

export function onMobileAppActiveChange(listener: (active: boolean) => void): () => void {
  let active = isMobileAppActive();
  const subscription = AppState.addEventListener("change", (state) => {
    const next = state === "active";
    if (next === active) return;
    active = next;
    listener(next);
  });
  return () => subscription.remove();
}

export function onMobileMemoryWarning(listener: () => void): () => void {
  const subscription = AppState.addEventListener("memoryWarning", listener);
  return () => subscription.remove();
}
