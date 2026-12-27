import { skipMobileLaunchReveal } from "@/lib/mobileLaunchReveal";
import { markMobileLaunchSourceWorkRevealed } from "@/lib/mobileLaunchSourceWork";
import { MOBILE_PERFORMANCE_MARKS, markMobilePerformance } from "@/lib/mobilePerformance";

/**
 * The cold launch, in order. Three modules each own one decision and this is
 * where they meet (audit launch-splash-reveal.md, composite):
 *
 * 1. `mobileSplashScreen.ts` decides *when* the launch screen may go: the
 *    root has laid out, the first screen shows its local snapshot and its
 *    layout has settled. The entry starts a 2.5 s safety cap from JS start.
 * 2. `mobileLaunchReveal.ts` decides *how*: the root claims the hide and runs
 *    the reveal (full stagger on the Library with motion, a cross-fade
 *    otherwise), then `markMobileLaunchSourceWorkRevealed`.
 * 3. `mobileLaunchSourceWork.ts` opens *after*: launch-deferred source work
 *    (cover requests) runs at the first idle period after the reveal, or
 *    5 s after the first caller waits if nothing ever reveals.
 *
 * The cap expiring before the root laid out takes the path below: no reveal
 * (`skipMobileLaunchReveal`, so groups mounted before or after are in place
 * rather than waiting veiled for a reveal that never runs), the launch screen
 * hides, the gate opens. A cap that expires after the root laid out wakes the
 * root instead, which claims the hide and reveals as usual.
 */
export function forceHideMobileLaunchScreen(hideSplash: () => Promise<void>): Promise<void> {
  markMobilePerformance(MOBILE_PERFORMANCE_MARKS.bootSplashHidden, { forced: true });
  skipMobileLaunchReveal();
  return hideSplash()
    .catch(() => undefined)
    .then(markMobileLaunchSourceWorkRevealed);
}
