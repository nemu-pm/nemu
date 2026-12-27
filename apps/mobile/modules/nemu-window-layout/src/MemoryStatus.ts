import { requireOptionalNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

/** The app's memory headroom in bytes (see `NemuDeviceInfo.memoryStatus`). */
export type NativeMemoryStatus = {
  /** `os_proc_available_memory()`: what the app may still allocate before its limit. */
  available: number;
  /** The task's `phys_footprint`, what the limit is measured against; absent if unreadable. */
  footprint?: number;
};

type NativeModule = {
  memoryStatus?: () => NativeMemoryStatus;
};

const nativeModule = Platform.OS === "ios"
  ? requireOptionalNativeModule<NativeModule>("NemuWindowLayout")
  : null;

/** Reads the headroom now. `null` on Android, web and binaries without the function. */
export function readNativeMemoryStatus(): NativeMemoryStatus | null {
  if (!nativeModule?.memoryStatus) return null;
  try {
    return nativeModule.memoryStatus();
  } catch {
    return null;
  }
}
