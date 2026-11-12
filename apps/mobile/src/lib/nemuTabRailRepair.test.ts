import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const iosDir = path.join(import.meta.dir, "../../modules/nemu-window-layout/ios");
const moduleSwift = readFileSync(path.join(iosDir, "NemuWindowLayoutModule.swift"), "utf8");
const gateSwift = readFileSync(path.join(iosDir, "NemuOrientationGate.swift"), "utf8");

function section(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  expect(from).toBeGreaterThanOrEqual(0);
  return source.slice(from, source.indexOf(end, from));
}

// iOS 27.2 leaves the tab group out of the iPhone Duo vertical bar when the tab
// bar controller first appears with the bar already up (inner display,
// landscape cold launch). The repair replays the bar going away and coming back.
describe("tab bar rail repair (iPhone Duo, iOS 27.2)", () => {
  const repair = section(moduleSwift, "enum NemuTabRailRepair", "\n#endif");

  test("is installed at launch, before any tab bar controller appears", () => {
    const launch = section(gateSwift, "didFinishLaunchingWithOptions", "return true");
    expect(launch).toContain("NemuTabRailRepair.install()");
    expect(launch).toContain("#if NEMU_SDK_27_1");
  });

  test("runs only on iOS 27.2+, from UITabBarController's viewDidAppear", () => {
    const install = section(repair, "static func install()", "static func repairIfNeeded");
    expect(install).toContain("#available(iOS 27.2, *)");
    expect(install).toContain("UITabBarController.self");
    expect(install).toContain("viewDidAppear(_:)");
    // The original appearance runs first.
    expect(install.indexOf("original(controller, selector, animated)")).toBeLessThan(
      install.indexOf("repairIfNeeded(tabs)"),
    );
  });

  test("toggles the bar on a controller's first appearance, only when a vertical bar is up", () => {
    const body = section(repair, "static func repairIfNeeded", "private final class Toggle");
    expect(body).toContain("verticalBarEdge != .unspecified");
    expect(body).toContain("guard objc_getAssociatedObject(controller, &appearedKey) == nil else { return }");
    expect(body.indexOf("objc_setAssociatedObject(controller, &appearedKey")).toBeLessThan(
      body.indexOf("verticalBarEdge != .unspecified"),
    );
    expect(body).toContain("NemuVerticalBarOverride.acquire(path: path)");
  });

  test("marks the end of UIKit's walk, not the tab bar controller (it forwards to its selected tab)", () => {
    const body = section(repair, "static func repairIfNeeded", "private final class Toggle");
    expect(body).toMatch(/while let child = leaf\.childForPreferredVerticalBarBehavior/);
    expect(body).toContain("var path: [UIViewController] = [leaf]");
  });

  test("turns the bar back on only once UIKit has taken it away, or after a cap", () => {
    const body = section(repair, "static func repairIfNeeded", "private final class Toggle");
    // Released from the controller's own bar-edge traits, a turn after they report no bar.
    const handler = section(body, "registerForTraitChanges(UITraitCollection.systemTraitsAffectingVerticalBarEdge)", "\n    }\n");
    expect(handler).toContain("verticalBarEdge == .unspecified");
    expect(handler).toContain("DispatchQueue.main.async");
    expect(handler).toContain('toggle.release("bar off")');
    expect(body).toMatch(/asyncAfter\(deadline: \.now\(\) \+ releaseCap\)[^\n]*toggle\.release\("cap"\)/);
    const toggle = section(repair, "private final class Toggle", "\n  }\n}");
    expect(toggle).toContain("guard !released else { return }");
    expect(toggle).toContain("unregisterForTraitChanges");
    expect(toggle).toContain("NemuVerticalBarOverride.release(path: path");
  });

  // The off-and-on round trip shows (tabs at the bottom, then the rail), and
  // at a cold launch the tab bar controller first appears just before the
  // launch screen lifts.
  test("is unanimated, and the bar comes back at once, not after the reader's transition grace", () => {
    const body = section(repair, "static func repairIfNeeded", "private final class Toggle");
    expect(body).toMatch(/UIView\.performWithoutAnimation \{\s*NemuVerticalBarOverride\.acquire\(path: path\)/);
    const release = section(repair, "func release(_ reason: String)", "func finish()");
    expect(release).toMatch(
      /UIView\.performWithoutAnimation \{\s*NemuVerticalBarOverride\.release\(path: path, afterTransitions: false\)\s*window\?\.layoutIfNeeded\(\)/,
    );
    const override = section(moduleSwift, "static func release(path: [UIViewController], afterTransitions: Bool = true)", "private static func invalidate");
    expect(override).toContain("if afterTransitions { NemuTransitionSettle.wait(update) } else { update() }");
  });

  // Each bar change updates the window's safe area at once, and UIKit walks the
  // root's child controllers; a React Native mount during that walk attached a
  // controller to the root and aborted the launch (1.0.0).
  test("changes the bar inside a React Native mount transaction, out of the appearance turn", () => {
    const body = section(repair, "static func repairIfNeeded", "private final class Toggle");
    const turn = section(body, "DispatchQueue.main.async {", "\n  }\n");
    expect(turn.indexOf("NemuReactMountTransaction.next(in: window, cap: mountCap)")).toBeGreaterThanOrEqual(0);
    expect(turn.indexOf("NemuReactMountTransaction.next(")).toBeLessThan(
      turn.indexOf("NemuVerticalBarOverride.acquire(path: path)"),
    );
    const release = section(repair, "func release(_ reason: String)", "func finish()");
    expect(release.indexOf("NemuReactMountTransaction.next(in: window, cap: NemuTabRailRepair.mountCap)")).toBeLessThan(
      release.indexOf("NemuVerticalBarOverride.release(path: path"),
    );
  });

  test("is finished once the bar is back (or after a cap), then wakes whoever waits on it", () => {
    const body = section(repair, "static func repairIfNeeded", "private final class Toggle");
    expect(body).toContain("running.append(toggle)");
    const handler = section(body, "registerForTraitChanges(UITraitCollection.systemTraitsAffectingVerticalBarEdge)", "\n    }\n");
    expect(handler).toMatch(/else if toggle\.released \{[^}]*toggle\.finish\(\)/);
    const release = section(repair, "func release(_ reason: String)", "func finish()");
    expect(release).toMatch(/asyncAfter\(deadline: \.now\(\) \+ rebuildCap\)[^\n]*self\.finish\(\)/);
    const finish = section(repair, "func finish()", "\n  }\n}");
    expect(finish).toContain("guard !finished else { return }");
    expect(finish).toContain("NemuTabRailRepair.finished(self)");
  });

  // A navigation controller laid out inside the bar change's mount transaction
  // kept its screen's pre-bar safe area: the Library grid sat under its title
  // on most unfolded landscape cold launches.
  test("lays the navigation controllers out again once the rail is rebuilt, before the launch reveal", () => {
    const finish = section(repair, "func finish()", "private func relayoutNavigationControllers()");
    const turn = section(finish, "DispatchQueue.main.async {", "\n    }\n");
    expect(turn).toContain("NemuReactMountTransaction.next(in: self.controller?.viewIfLoaded?.window, cap: NemuTabRailRepair.mountCap)");
    expect(turn.indexOf("self.relayoutNavigationControllers()")).toBeGreaterThanOrEqual(0);
    expect(turn.indexOf("self.relayoutNavigationControllers()")).toBeLessThan(turn.indexOf("NemuTabRailRepair.finished(self)"));
    const relayout = section(repair, "private func relayoutNavigationControllers()", "\n  }\n}");
    expect(relayout).toContain("queue.append(contentsOf: next.children)");
    expect(relayout).toContain("if next is UINavigationController { next.viewIfLoaded?.setNeedsLayout() }");
    expect(relayout).toContain("UIView.performWithoutAnimation { window.layoutIfNeeded() }");
  });

  test("logs whether each bar change ran inside a mount transaction", () => {
    expect(repair).toContain("tab bar rail: bar off (in mount transaction: \\(NemuReactMountTransaction.inTransaction");
    expect(repair).toContain("tab bar rail: bar on (in mount transaction: \\(NemuReactMountTransaction.inTransaction");
  });

  test("lets a waiter through at once when no repair is running or about to start, else when it is done or capped", () => {
    const wait = section(repair, "static func afterRepairs", "private static func pending()");
    expect(wait).toContain("guard pending() else { return done() }");
    expect(wait).toMatch(/asyncAfter\(deadline: \.now\(\) \+ waitCap\)[^\n]*waiter\.run\(\)/);
    const pending = section(repair, "private static func pending()", "private static func finished");
    // Off below 27.2 (not installed): 27.1, the outer display, portrait and other iPhones never wait.
    expect(pending).toContain("guard installed else { return false }");
    expect(pending).toContain("if !running.isEmpty { return true }");
    expect(pending).toContain("objc_getAssociatedObject(tabs, &appearedKey) == nil");
    expect(pending).toContain("tabs.traitCollection.verticalBarEdge != .unspecified");
  });
});

describe("work inside a React Native mount transaction", () => {
  const mount = section(moduleSwift, "enum NemuReactMountTransaction", "\n#if NEMU_SDK_27_1");

  test("runs queued work from the surface presenter's did-mount callback, inside the transaction", () => {
    expect(mount).toContain('found.perform(NSSelectorFromString("addObserver:"), with: observer)');
    expect(mount).toContain("@objc(didMountComponentsWithRootTag:)");
    const didMount = section(mount, "fileprivate static func didMount()", "private static func observe");
    expect(didMount).toContain("queue = []");
    expect(didMount).toContain("for work in ready { work.run() }");
  });

  test("finds the presenter only through checked steps, else runs the work at once", () => {
    const find = section(mount, "private static func surfacePresenter(in window: UIWindow)", "private final class MountObserver");
    expect(find).toContain('NSClassFromString("RCTSurfaceHostingView")');
    expect(find).toContain('class_getInstanceVariable(type(of: surface), "_surfacePresenter")');
    expect(find).toContain('presenter.responds(to: NSSelectorFromString("addObserver:"))');
    const next = section(mount, "static func next(", "fileprivate static func didMount()");
    expect(next).toContain("guard let window, observe(window) else { return work.run() }");
    // A JS-idle app has no mount to wait for.
    expect(next).toMatch(/asyncAfter\(deadline: \.now\(\) \+ cap\)[^\n]*work\.run\(\)/);
    const work = section(mount, "private final class Work", "\n  }\n}");
    expect(work).toContain("self.body = nil");
  });
});

// UIKit forwards `viewWillTransition(to:with:)` to every child of the window's
// root, and observers mounted with every page used to add and remove a probe
// there from `didMoveToWindow` / `layoutSubviews`, which can run inside UIKit's
// walk over those same children.
describe("root transition probes", () => {
  const roots = section(moduleSwift, "enum NemuRootTransitions", "\n}\n");

  test("one probe per root, added and removed only on a main-queue turn of its own", () => {
    expect(roots).toMatch(/private static func scheduleSync\(\) \{[\s\S]*DispatchQueue\.main\.async/);
    const sync = section(roots, "private static func sync()", "\n  }\n");
    expect(sync).toContain("!probes.contains(where: { $0.root.value === root })");
    expect(sync).toContain("root.addChild(probe)");
    expect(sync).toContain("entry.probe.removeFromParent()");
    const listen = section(roots, "static func listen(", "fileprivate static func remove");
    expect(listen).not.toContain("addChild");
    expect(listen).toContain("scheduleSync()");
  });

  test("views listen instead of adding their own probes", () => {
    expect(moduleSwift).not.toContain("NemuLeadingItemsTransitionProbe");
    expect(moduleSwift).not.toContain("nemuRemoveTransitionProbe");
    expect(moduleSwift.match(/NemuRootTransitions\.listen\(root: root\)/g)?.length).toBe(2);
    expect(moduleSwift.match(/\.addChild\(probe\)/g)?.length).toBe(1);
  });
});

describe("launch reveal (iPhone Duo, iOS 27.2)", () => {
  test("sets its start state only once the tab rail repair is done, so the launch screen covers it", () => {
    const prepare = section(moduleSwift, "static func prepare(mode: String, background: String?, completion:", "private static func prepareNow");
    expect(prepare).toContain("NemuTabRailRepair.afterRepairs { completion(prepareNow(mode: mode, background: background)) }");
    expect(prepare).toContain("#if NEMU_SDK_27_1");
    const binding = section(moduleSwift, 'AsyncFunction("prepareLaunchReveal")', ".runOnQueue(.main)");
    expect(binding).toContain("promise: Promise");
    expect(binding).toContain("promise.resolve($0)");
  });
});

describe("the navigation controller's chain fills it (react-native-screens patch)", () => {
  const patch = readFileSync(
    new URL("../../../../patches/react-native-screens@4.30.0.patch", import.meta.url),
    "utf8",
  );

  test("snaps a one-pixel-short chain back on every layout", () => {
    expect(patch).toContain("+- (void)snapTopViewControllerChainToBounds");
    expect(patch).toContain("+  [self snapTopViewControllerChainToBounds];");
  });

  test("top down from the navigation view, so each link follows its parent", () => {
    expect(patch).toContain("+    [chain insertObject:view atIndex:0];");
    expect(patch).toContain("+    CGSize size = link.superview.bounds.size;");
  });

  test("only a sub-point difference: real layout is left alone, float noise settles", () => {
    expect(patch).toContain("+    if ((dw > 0.01 || dh > 0.01) && dw <= 1 && dh <= 1) {");
  });
});
