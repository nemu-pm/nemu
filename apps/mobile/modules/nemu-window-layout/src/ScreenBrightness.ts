import { requireOptionalNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

type NativeModule = {
  screenBrightness?: () => number;
  setScreenBrightness?: (level: number) => Promise<void>;
};

const nativeModule = Platform.OS === "web" ? null : requireOptionalNativeModule<NativeModule>("NemuWindowLayout");

/** This binary can read and set the brightness (false on web and older binaries). */
export const screenBrightnessAvailable = typeof nativeModule?.setScreenBrightness === "function";

/** The brightness now, 0-1; null when it cannot be read. */
export function getScreenBrightness(): number | null {
  const level = nativeModule?.screenBrightness?.();
  return typeof level === "number" && level >= 0 && level <= 1 ? level : null;
}

/**
 * iOS: the screen's own brightness, as Control Center sets it. Android: this
 * window's, over the system's, until `releaseScreenBrightness`.
 */
export function setScreenBrightness(level: number): void {
  void nativeModule?.setScreenBrightness?.(level)?.catch(() => undefined);
}

/** Android: the window follows the system's brightness again. */
export function releaseScreenBrightness(): void {
  if (Platform.OS === "android") setScreenBrightness(-1);
}
