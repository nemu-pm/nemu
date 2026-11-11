export const NEMU_LIQUID_GLASS_MIN_IOS_VERSION = 26;

/**
 * iOS reports `Platform.Version` as a string ("26.5"), so a numeric comparison
 * against the whole value is unreliable. Parse the major component instead.
 */
export function supportsNemuLiquidGlassButtonStyle(
  version: string | number | null | undefined,
): boolean {
  const major = Number.parseInt(String(version ?? "").split(".")[0] ?? "", 10);
  return (
    Number.isFinite(major) && major >= NEMU_LIQUID_GLASS_MIN_IOS_VERSION
  );
}

/**
 * The one gate for system Liquid Glass (`glassEffect`) surfaces: reader chrome,
 * the toast pill, and anything that adopts it later. Android and web never get
 * the SwiftUI material and fall back to their own painted/blurred surface.
 */
export function supportsNemuLiquidGlass(
  platformOS: string,
  platformVersion: string | number | null | undefined,
): boolean {
  return (
    platformOS === "ios" && supportsNemuLiquidGlassButtonStyle(platformVersion)
  );
}

/**
 * iOS 26 glass casts a shadow reaching about 30pt below a capsule and 24pt
 * above it. A scroller clipping a row of glass capsules cuts that shadow flat
 * along the row's top and bottom: a hard-edged band that ends just past the
 * last capsule. From iOS 27 the shadow fits the row's own padding.
 */
export function nemuGlassShadowOutgrowsRow(
  platformOS: string,
  platformVersion: string | number | null | undefined,
): boolean {
  const major = Number.parseInt(String(platformVersion ?? "").split(".")[0] ?? "", 10);
  return supportsNemuLiquidGlass(platformOS, platformVersion) && major < 27;
}
