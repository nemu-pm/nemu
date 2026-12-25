import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { Platform, StyleSheet, useWindowDimensions } from "react-native";
import { isLaunchRevealPending, WindowLayoutObserver } from "../../modules/nemu-window-layout";
import { holdMobileLaunchLayout } from "@/lib/mobileSplashScreen";
import { reportMobileSystemTransition } from "@/lib/mobileTransitionTiming";
import { mobileAdaptiveLayout, type MobileAdaptiveLayout } from "@/lib/mobileAdaptiveLayout";
import type { MobileWindowLayout } from "@/lib/mobileWindowLayout";

const MobileWindowLayoutContext = createContext<MobileWindowLayout | null>(null);

function sameLayout<Layout>(a: Layout | null, b: Layout) {
  return !!a && JSON.stringify(a) === JSON.stringify(b);
}

/**
 * One app-wide observer of the root view's geometry and reserved regions
 * (fold divisions, camera occlusions). Screens read it through
 * `useMobileAdaptiveLayout`; the reader keeps its own local observer because
 * its stage is not the window.
 */
export function MobileWindowLayoutProvider({ children }: { children: ReactNode }) {
  const [layout, setLayout] = useState<MobileWindowLayout | null>(null);
  const onLayoutChange = useCallback((next: MobileWindowLayout) => {
    setLayout((previous) => (sameLayout(previous, next) ? previous : next));
  }, []);
  // Until the observer's first report, screens lay out for the window
  // dimensions alone: no vertical bar, no fold. On the Duo's outer display
  // the tabs are a rail, which arrived only after the launch screen lifted
  // and moved the first page; the launch waits for it.
  const awaitingFirstReport = layout === null;
  useLayoutEffect(() => {
    if (!awaitingFirstReport || !isLaunchRevealPending()) return undefined;
    return holdMobileLaunchLayout();
  }, [awaitingFirstReport]);
  return (
    <MobileWindowLayoutContext.Provider value={layout}>
      <WindowLayoutObserver
        style={StyleSheet.absoluteFill}
        onLayoutChange={onLayoutChange}
        onWillTransition={reportMobileSystemTransition}
      />
      {children}
    </MobileWindowLayoutContext.Provider>
  );
}

/** The observer's own report, or null before its first event (capability decisions must wait for it). */
export function useMobileObservedWindowLayout(): MobileWindowLayout | null {
  return useContext(MobileWindowLayoutContext);
}

/** Raw window geometry; falls back to window dimensions until native geometry arrives. */
export function useMobileWindowLayout(): MobileWindowLayout {
  const observed = useContext(MobileWindowLayoutContext);
  const window = useWindowDimensions();
  // Stable identity: consumers memoize on this object, and render-phase
  // trackers (MobilePoseTransitionProvider) would loop on a fresh fallback.
  const fallback = useMemo<MobileWindowLayout>(() => ({
    width: window.width,
    height: window.height,
    supported: false,
    divisions: [],
    occlusions: [],
  }), [window.height, window.width]);
  return observed ?? fallback;
}

export function useMobileAdaptiveLayout(): MobileAdaptiveLayout {
  const layout = useMobileWindowLayout();
  return useMemo(() => mobileAdaptiveLayout(layout), [layout]);
}

/** A navigation screen's own horizontal geometry (`MobileScreenLayoutProvider`). */
export type MobileScreenLayout = Pick<MobileWindowLayout, "safeAreaInsets" | "minimumLayoutMargins">;

const MobileScreenLayoutContext = createContext<MobileScreenLayout | null>(null);

/**
 * Measures one stack screen from inside it. UIKit extends a container's
 * children's safe area by the container's own bars, and on iPhone Duo those
 * bars (tabs, navigation items) share the vertical bar with the status bar.
 * The window's root sees only the window's insets: the status bar's column,
 * on the screen's right edge. A window on the left of Split View draws its
 * bar on its left edge, away from the status bar, and its pages started under
 * it. iOS only: Android has no vertical bar, and its window insets already
 * cover every edge.
 */
export function MobileScreenLayoutProvider({ children }: { children: ReactNode }) {
  const [layout, setLayout] = useState<MobileScreenLayout | null>(null);
  const onLayoutChange = useCallback((next: MobileWindowLayout) => {
    const screen = { safeAreaInsets: next.safeAreaInsets, minimumLayoutMargins: next.minimumLayoutMargins };
    setLayout((previous) => (sameLayout(previous, screen) ? previous : screen));
  }, []);
  if (Platform.OS !== "ios") return children;
  return (
    <MobileScreenLayoutContext.Provider value={layout}>
      {children}
      {/* After the page: the native header finds the page's scroll view
          through the screen's first subview. */}
      <WindowLayoutObserver style={StyleSheet.absoluteFill} onLayoutChange={onLayoutChange} />
    </MobileScreenLayoutContext.Provider>
  );
}

/** `screenLayout` for a native stack: every screen measures itself. */
export function renderMobileScreenLayout({ children }: { children: ReactElement }): ReactElement {
  return <MobileScreenLayoutProvider>{children}</MobileScreenLayoutProvider>;
}

/** The enclosing stack screen's own report, or null outside one or before its first event. */
export function useMobileScreenLayout(): MobileScreenLayout | null {
  return useContext(MobileScreenLayoutContext);
}
