import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

function readMobileSource(relativePath: string): string {
  return readFileSync(path.join(import.meta.dir, "..", relativePath), "utf8");
}

describe("mobile sheet and text-field chrome policy", () => {
  test("wires shared body metrics and guarded native dismissal into the scaffold", () => {
    const source = readMobileSource(
      "design-system/components/MobileNativeSheetScaffold.tsx",
    );

    expect(source).toContain("canDismissMobileNativeSheetFromPan({");
    expect(source).toContain(
      "enablePanDownToClose={effectiveEnablePanDownToClose}",
    );
    expect(source).toContain(
      "paddingHorizontal: headerMetrics.bodyHorizontalPadding",
    );
    expect(source).toContain("paddingTop: resolveMobileNativeSheetBodyTopPadding({");
    expect(source).toContain("hasChrome: shouldRenderChrome,");
    expect(source).toContain("bodyDescriptionNumberOfLines ?? undefined");
    // iOS scrolling and plain bodies, and the two Android bodies.
    expect(source.match(/\{bodyDescription\}/g)).toHaveLength(4);
    expect(source).toContain("disabled={dismissDisabled}");
    expect(source).toContain("accessibilityLabel={resolvedDismissLabel}");
    expect(source).toContain("index={sheetPresented ? 0 : -1}");
    // The presentation is the reducer's: the native host reports dismissals
    // into it, the dismiss control and Android Back ask it for a close, and
    // the lock on the content follows its phase.
    expect(source).toContain("onClose={handleClose}");
    expect(source).toContain('dispatch({ type: "native-dismissed", at: Date.now() })');
    expect(source).toContain('dispatch({ type: "close-requested" })');
    expect(source).toContain("isMobileNativeSheetInteractionLocked(presentation, visible)");
    expect(source).toContain(
      'pointerEvents={interactionLocked ? "none" : "auto"}',
    );
    expect(source).toContain(
      'interactionLocked ? "no-hide-descendants" : "auto"',
    );
    expect(source).toContain("onHardwareBackPress?.()");
    expect(source).not.toContain("PROGRAMMATIC_SHEET_CLOSE_DELAY_MS");
    expect(source).not.toContain("programmaticCloseTimerRef");
  });

  test("always renders one dismiss control on both platforms", () => {
    const source = readMobileSource(
      "design-system/components/MobileNativeSheetScaffold.tsx",
    );
    const trailing = source.slice(
      source.indexOf("trailing={"),
      source.indexOf("/>", source.indexOf("<NemuNativeSheetHeaderAction")),
    );

    // Android chrome never shows action labels, so a label-gated dismiss
    // rendered an empty pressable and left the sheet without a close button.
    expect(trailing).toContain("<NemuNativeSheetHeaderAction");
    expect(trailing).toContain('androidIcon="close-outline"');
    expect(trailing).toContain('iosSystemImage="xmark"');
    expect(trailing).not.toContain("showActionLabels");
    expect(source).not.toContain("styles.dismissButton");
    expect(source).not.toContain("styles.androidDismissText");

    const headerAction = readMobileSource(
      "design-system/components/NemuNativeSheetHeaderAction.tsx",
    );
    // The Android glyph stays bare: no circular chip behind the X.
    expect(headerAction).toContain("accessibilityState={{ disabled }}");
    expect(headerAction).toContain("minimumTouchTarget");
    expect(headerAction).toContain('hapticFeedback="none"');
    expect(headerAction).not.toContain("borderRadius: 999");
    expect(headerAction).toMatch(/action:\s*\{[\s\S]*?width:\s*48,/);
  });

  test("lets the system size and draw the iOS sheet header action", () => {
    const source = readMobileSource(
      "design-system/components/NemuNativeSheetHeaderAction.ios.tsx",
    );

    // The chrome is the platform's own bar-button treatment: Liquid Glass on
    // iOS 26+, `bordered` before it, always a circle at the large control size.
    // A hand-rolled `glassEffect` renders as a flat disc, and forcing a frame on
    // the label makes the circle grow to that frame plus the style's padding.
    expect(source).toContain('const chrome = glass ? "glass" : "bordered";');
    // A confirming action (Save / Done) takes the prominent, accent-filled form.
    expect(source).toContain(
      'const prominentChrome = glass ? "glassProminent" : "borderedProminent";',
    );
    expect(source).toContain("buttonStyle(prominent ? prominentChrome : chrome)");
    expect(source).toContain('buttonBorderShape("circle")');
    expect(source).toContain('controlSize("large")');
    expect(source).toContain("const GLYPH_POINT_SIZE = 20");
    expect(source).toContain(
      "font({ size: GLYPH_POINT_SIZE, weight: \"medium\" })",
    );
    expect(source).toContain("supportsNemuLiquidGlassButtonStyle");
    expect(source).not.toContain("glassEffect");
    expect(source).not.toContain("strokeBorder");
    expect(source).not.toContain("frame(");
  });

  test("preserves header semantics and lets localized Android titles wrap", () => {
    const source = readMobileSource(
      "design-system/components/MobileSheetHeader.tsx",
    );

    expect(source).toContain('accessibilityRole="header"');
    expect(source).toContain("numberOfLines={metrics.titleNumberOfLines}");
    expect(source).toContain("maxFontSizeMultiplier={1.5}");
    expect(source).not.toContain("subtitle");
    // A centered title needs both side slots at the same fixed width, even
    // when only one of them holds a control.
    expect(source).toContain("width: metrics.sideWidth ?? undefined");
    expect(source).toContain(
      "<View style={[styles.side, sideStyle]}>{leading}</View>",
    );
    expect(source).toContain(
      "<View style={[styles.side, styles.trailingSide, sideStyle]}>{trailing}</View>",
    );
  });

  test("keeps the text clear action native-looking and free of duplicate feedback", () => {
    const source = readMobileSource(
      "design-system/components/NemuTextFieldClearAction.tsx",
    );

    expect(source).toContain('name="close-circle"');
    expect(source).toContain('hapticFeedback="none"');
    expect(source).toContain("pressAnimationEnabled={false}");
    expect(source).toContain("pressedScale={1}");
    expect(source).toContain("pressed ? 0.62 : 1");
    expect(source).toContain("if (disabled) setPressed(false)");
    expect(source).toContain('backgroundColor: "transparent"');
    expect(source).toContain("Keep this shared clone on iOS");
    expect(source).toContain("custom field shells coordinate the same trailing slot");
    expect(source).toMatch(/hitTarget:\s*\{[\s\S]*?width:\s*44,[\s\S]*?height:\s*44,/);
    expect(source).toMatch(
      /androidHitTarget:\s*\{[\s\S]*?width:\s*48,[\s\S]*?height:\s*48,/,
    );
    expect(source).toContain("trailingInset?: number");
    expect(source).toContain(
      "getMobileTextFieldTrailingAccessoryMargin(trailingInset)",
    );
    expect(source).toContain("{ marginEnd: trailingMargin }");
    expect(source).not.toMatch(/buttonDepth|boxShadow|elevation/);
    expect(source).not.toContain("pressedScale={0.9}");
  });

  test("routes every custom search and text-filter clear entrance through the shared action", () => {
    const browse = readMobileSource("screens/BrowseScreen.tsx");
    // The Add Source sheet's field moved into the shared design-system search
    // component so iOS can host a real SwiftUI TextField. BrowseScreen now only
    // names the clear action's test ID; the clear-action contract itself lives
    // with that component's RN fallback. The metadata editor's match search is
    // the same component, so it names its test ID the same way.
    const addSourceSearchField = readMobileSource(
      "design-system/components/NemuNativeSearchField.tsx",
    );
    const search = readMobileSource("screens/SearchScreen.tsx");
    const metadata = readMobileSource(
      "components/MobileMetadataEditorSheet.tsx",
    );
    const sourceManager = readMobileSource(
      "components/MobileSourceManagerSheet.tsx",
    );
    const sourceBrowse = readMobileSource("screens/SourceBrowseScreen.tsx");

    expect(browse).toContain('clearActionTestID="AddSourceSearchClearAction"');
    expect(browse).not.toContain("clearButtonMode=");
    expect(addSourceSearchField).toContain("testID={clearActionTestID}");
    // Regular-width search uses the shared capsule (in content and in the
    // sidebar), so its clear action is the shared one too.
    expect(search).toContain('clearActionTestID="InstalledSourceSearchClearAction"');
    expect(readMobileSource("components/search/MobileSearchSidebar.tsx")).toContain(
      'clearActionTestID="InstalledSourceSearchClearAction"',
    );
    expect(metadata).toContain(
      'clearActionTestID="MetadataMatchSearchClearAction"',
    );
    expect(metadata).not.toContain("clearButtonMode=");
    // The source manager's search uses the shared capsule too.
    expect(sourceManager).toContain(
      'clearActionTestID="SourceManagerSearchClearAction"',
    );
    expect(sourceManager).toContain("<NemuNativeSearchField");
    expect(sourceManager).not.toContain("clearButtonMode=");
    expect(sourceBrowse).toContain("SourceTextFilterClearAction:");
    expect(sourceBrowse).toMatch(
      /contentContainerStyle=\{styles\.filterPanelScrollContent\}[\s\S]*?keyboardShouldPersistTaps="handled"/,
    );

    for (const source of [addSourceSearchField, sourceBrowse]) {
      expect(source).toContain("<NemuTextFieldClearAction");
      expect(source).toMatch(/trailingInset=\{(?:11|12|14)\}/);
      expect(source).not.toContain("clearButtonMode=");
    }

    expect(search).not.toContain("clearButtonMode=");
    expect(search).toContain("<Stack.SearchBar");
    expect(search).toContain("onCancelButtonPress=");
    expect(search).toContain("onClose=");
    // A pushed page's field stays in the page: UIKit fades a bar's in a pop.
    expect(sourceBrowse).not.toContain("<Stack.SearchBar");
    expect(sourceBrowse).toContain("<NemuNativeSearchField");
  });

  test("keeps potentially long iOS header actions icon-only", () => {
    const sourceManager = readMobileSource(
      "components/MobileSourceManagerSheet.tsx",
    );
    const collections = readMobileSource("screens/LibraryScreen.tsx");
    // The transcript has no header action: its audio control sits in the
    // body, as on web (transcript.tsx).
    for (const source of [sourceManager, collections]) {
      expect(source).toContain("headerMetrics.showActionLabels");
    }
  });

  test("keeps equal native-sheet detents referentially stable across renders", () => {
    const nativeScaffold = readMobileSource(
      "design-system/components/MobileNativeSheetScaffold.tsx",
    );
    const sheetScaffold = readMobileSource(
      "design-system/components/MobileSheetScaffold.tsx",
    );
    const welcome = readMobileSource("components/MobileWelcomeWizard.tsx");
    const sheetPolicy = readMobileSource("lib/mobileNativeSheet.ts");

    expect(nativeScaffold).toContain("effectiveSnapPointsSignature");
    expect(nativeScaffold).toContain("const effectiveSnapPoints = useMemo(");
    expect(sheetScaffold).toContain("const snapPoints = useMemo(");
    expect(welcome).toContain("const welcomeSheetPresentation = useMemo(");
    expect(sheetPolicy).toContain("MOBILE_NATIVE_ANDROID_SNAP_POINTS");
    expect(sheetPolicy).toContain("return MOBILE_NATIVE_ANDROID_SNAP_POINTS;");
  });

  test("lets multi-detent sheet bodies grow with the active native detent", () => {
    const nativeScaffold = readMobileSource(
      "design-system/components/MobileNativeSheetScaffold.tsx",
    );

    expect(nativeScaffold).toContain(
      "const hasMultipleSnapPoints = (effectiveSnapPoints?.length ?? 0) > 1;",
    );
    // Also a body extended into a floating sheet's bottom safe area: the
    // host is then taller than the detent.
    expect(nativeScaffold).toMatch(
      /fillContent && \(hasMultipleSnapPoints \|\| contentReachesSheetBottom\)[\s\S]*?styles\.filledContent/,
    );
    expect(nativeScaffold).not.toMatch(
      /fillContent && boundedContentHeight[\s\S]*?hasMultipleSnapPoints/,
    );
  });

  test("hands Source Manga sheets off only after native dismissal completes", () => {
    const source = readMobileSource("screens/SourceMangaScreen.tsx");

    expect(source).toContain("libraryOptionsNextSheetRef.current = nextSheet;");
    expect(source).toContain('const claimedTransition = afterClose ?? "close-only";');
    expect(source).toContain(
      "if (libraryOptionsNextSheetRef.current) return false;",
    );
    expect(source).toContain("if (libraryOptionsNextSheetRef.current) return;");
    expect(source).toContain("onDismiss={handleLibraryOptionsClosed}");
    expect(source).toContain('closeLibraryOptionsTo("collections")');
    expect(source).toContain('closeLibraryOptionsTo("remove-confirm")');
    expect(source).toContain('if (nextSheet === "collections")');
    expect(source).toContain('nextSheet === "remove-confirm"');
    expect(source).toContain('{ kind: "reader", chapter: continueChapter }');
    expect(source).toContain(
      'typeof nextSheet === "object" &&\n      nextSheet.kind === "reader"',
    );
    const addAndRead = source.slice(
      source.indexOf("const addToLibraryAndRead"),
      source.indexOf("const removeFromLibrary"),
    );
    expect(addAndRead).not.toContain("openReader(continueChapter);");
    const addSuccess = source.slice(
      source.indexOf("setRemoveConfirmOpen(false);"),
      source.indexOf(
        "return true;",
        source.indexOf("setRemoveConfirmOpen(false);"),
      ),
    );
    expect(addSuccess.indexOf("addingRef.current = false;")).toBeLessThan(
      addSuccess.indexOf("setLibraryOptionsOpen(false);"),
    );
    expect(source).not.toContain("collectionSheetOpenTimerRef");
    expect(source).not.toContain("}, 250);");
  });

  test("serializes Browse child sheets and reports installs through toast", () => {
    const browse = readMobileSource("screens/BrowseScreen.tsx");
    const toast = readMobileSource("components/MobileToast.tsx");
    const confirmation = readMobileSource(
      "components/MobileConfirmationSheet.tsx",
    );

    expect(browse).toContain("addSourceDismissActionRef.current = next;");
    expect(browse).toContain("if (addSourceDismissActionRef.current) return;");
    expect(browse).toContain("if (confirmationDismissActionRef.current) return;");
    expect(browse).toContain(
      "confirmationDismissActionRef.current = null;",
    );
    expect(browse).toContain("confirmationDismissActionRef.current = {");
    expect(browse).toContain("onDismiss={handleAddSourceSheetDismissed}");
    expect(browse).toContain("onDismiss={handleLanguageSheetDismissed}");
    expect(browse).toContain("onDismiss={handleInstallConfirmationDismissed}");
    expect(browse).toContain('duration: "sticky"');
    expect(browse).toContain("loading: true");
    expect(browse).toContain("onPress: installer.cancelInstall");
    expect(browse).toContain("toast.dismiss(installToastId)");
    expect(browse).not.toContain("MobileSourceInstallSheet");
    expect(browse).not.toContain("setAddSourceSheetKey");
    expect(toast.indexOf("onDismiss(toast.id);")).toBeLessThan(
      toast.indexOf("action.onPress();"),
    );

    expect(confirmation).toContain("onDismiss?: () => void;");
    expect(confirmation).toContain("onDismiss={onDismiss}");
    expect(confirmation).toContain("if (!visible) return;");
  });

  test("keeps the toast pill at 48pt without shrinking its touch targets", () => {
    const toast = readMobileSource("components/MobileToast.tsx");
    const inline = readMobileSource("components/MobileInlineToast.tsx");
    const notice = readMobileSource(
      "components/reader/MobileReaderConnectivityNotice.tsx",
    );

    // `NemuButton` and `minimumTouchTarget` grow their frame to 44/48pt,
    // which would push the 48pt pill to 60. The action keeps the shared
    // `secondary` depth surface at 28pt and restores the target with
    // negative margins plus hitSlop instead.
    expect(toast).not.toContain("<NemuButton");
    expect(toast).not.toContain("minimumTouchTarget");
    expect(toast).toContain('buttonDepth="secondary"');
    expect(toast).toContain("hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}");
    expect(toast).toContain("hitSlop={6}");
    expect(toast).toMatch(/actionTarget:\s*\{[\s\S]*?marginVertical:\s*-6,/);
    expect(toast).toMatch(/actionPill:\s*\{[\s\S]*?minHeight:\s*28,/);
    expect(toast).toMatch(/dismiss:\s*\{[\s\S]*?width:\s*32,[\s\S]*?height:\s*32,/);
    expect(toast).toMatch(/pillContent:\s*\{[\s\S]*?minHeight:\s*48,/);

    // One surface: the in-sheet toast and the reader notice both render it.
    expect(inline).toContain("<MobileToastSurface");
    expect(notice).toContain("<MobileToastSurface");
  });

  test("renders the toast pill on system Liquid Glass behind an iOS 26 gate", () => {
    const toast = readMobileSource("components/MobileToast.tsx");
    const surface = readMobileSource(
      "design-system/components/GlassSurface.tsx",
    );

    // Both toast entry points (anchored host and in-sheet inline toast) render
    // `MobileToastSurface`, so opting its one shared `GlassSurface` in covers
    // them together. The `plain` reader notice keeps the reader's own panel.
    expect(toast).toContain("liquidGlass");
    expect(toast).toMatch(/<GlassSurface\s+intensity=\{32\}\s+liquidGlass/);
    expect(toast.indexOf("liquidGlass")).toBeGreaterThan(
      toast.indexOf("if (plain) {"),
    );

    // iOS 26+ only; every other platform keeps the BlurView / native-view path.
    expect(surface).toContain(
      "supportsNemuLiquidGlass(Platform.OS, Platform.Version)",
    );
    expect(surface).toContain('variant: "regular"');
    expect(surface).toContain("interactive: false");
    expect(surface).toContain("resolveGlassSurfaceShape({ cornerRadius, height })");
    expect(surface).toContain("glassSurfaceLiquidTint(tokens.background)");
    // The material paints the surface; a token fill would hide the glass.
    expect(surface).toMatch(/liquidShell:\s*\{[\s\S]*?backgroundColor: "transparent",/);
    // Touch has to reach the action pill and dismiss glyph inside the host.
    expect(surface).toContain("<RNHostView matchContents>");
  });

  test("keeps the toast entrance quick and the reduce-motion path animation free", () => {
    const toast = readMobileSource("components/MobileToast.tsx");

    // ~25% faster settle than the original 18/220 spring at the same damping
    // ratio, so the pill arrives sooner without gaining a bounce.
    expect(toast).toContain(
      "FadeInDown.springify().damping(22).stiffness(340)",
    );
    expect(toast).toContain("FadeOutDown.duration(120)");
    expect(toast).not.toContain("stiffness(220)");
    expect(toast).toContain("motionDisabled\n          ? undefined");
    expect(toast).toContain(
      "exiting={motionDisabled ? undefined : FadeOutDown.duration(120)}",
    );

    // The whole pill animates: the SwiftUI host lives inside `Animated.View`.
    expect(toast.indexOf("<Animated.View")).toBeLessThan(
      toast.indexOf("<MobileToastSurface"),
    );
  });

  test("serializes Library sheet swaps without remounting the closing host", () => {
    const source = readMobileSource("screens/LibraryScreen.tsx");

    expect(source).toContain("pendingSheetTransitionRef");
    expect(source).toContain("queueAfterSheetDismiss");
    expect(source).toContain("completeSheetDismiss");
    expect(source).toContain(
      'onDismiss={() => completeSheetDismiss("title-menu")}',
    );
    expect(source).toContain(
      'onDismiss={() => completeSheetDismiss("collections-manager")}',
    );
    expect(source).toContain(
      'onDismiss={() => completeSheetDismiss("create-collection")}',
    );
    expect(source).toContain("manageCollectionPresentation");
    expect(source).toContain("Boolean(manageCollectionPresentation)");
    expect(source).toContain("setManageCollectionPresentation(null);");
    expect(source).not.toContain('key={showCreatePanel ? "create-open"');
    expect(source).not.toContain("key={renameTarget?.collectionId");
    expect(source).toContain("if (visible && !wasVisibleRef.current)");
  });

  test("keeps collection membership on one host and deduplicates close intent", () => {
    const source = readMobileSource(
      "components/MobileCollectionMembershipSheet.tsx",
    );

    expect(source.match(/<MobileNativeSheetScaffold/g)?.length).toBe(1);
    expect(source).not.toContain("LoadingCollectionMembershipSheet");
    expect(source).toContain("collections.loading ? (");
    expect(source).toContain("closeRequestedRef.current = true;");
    expect(source).toContain("if (closeRequestedRef.current) return;");
    const saveSuccess = source.slice(
      source.indexOf("const saveMembership"),
      source.indexOf("return (", source.indexOf("const saveMembership")),
    );
    expect(saveSuccess.indexOf("closeRequestedRef.current = true;")).toBeLessThan(
      saveSuccess.indexOf("onClose();"),
    );
  });

  test("keeps nested sheet workflows on one native host", () => {
    const manager = readMobileSource(
      "components/MobileSourceManagerSheet.tsx",
    );
    const settingsCard = readMobileSource(
      "components/MobileSourceSettingsCard.tsx",
    );
    // The installed-source settings sheet is shared by Settings and Browse, so
    // the embedded back-handler wiring lives with the sheet itself.
    const sourceSettingsSheet = readMobileSource(
      "components/MobileInstalledSourceSettingsSheet.tsx",
    );
    const sourceBrowse = readMobileSource("screens/SourceBrowseScreen.tsx");

    expect(manager).not.toContain("<MobileConfirmationSheet");
    expect(manager).toContain("styles.confirmationPanel");
    expect(manager).toContain("onHardwareBackPress={() => {");
    expect(settingsCard).toContain("<MobileSourceLoginSheet");
    expect(settingsCard).toContain("embedded");
    expect(settingsCard).toContain("onEmbeddedBackHandlerChange?.(");
    expect(sourceSettingsSheet).toContain("embeddedBackHandlerRef.current");
    expect(sourceSettingsSheet).toContain("onHardwareBackPress={() => {");
    expect(sourceBrowse).toContain("sourceFilterPresentation");
    expect(sourceBrowse).toContain("filters={sourceFilterPresentation.filters}");
    expect(sourceBrowse).toContain("setSourceFilterPresentation(null);");
  });

  test("retains Manga Detail native presentations through dismissal", () => {
    const source = readMobileSource("screens/MangaDetailScreen.tsx");

    expect(source).toContain("metadataEditorPresentation");
    expect(source).toContain("sourceManagerPresentation");
    expect(source).toContain("collectionSheetPresentation");
    expect(source).toContain("onDismiss={handleRemoveConfirmationDismissed}");
    expect(source).toContain("removeRouteAfterDismissRef.current = true;");
    const removeAction = source.slice(
      source.indexOf("const removeFromLibrary = async"),
      source.indexOf("const cancelRemoveFromLibrary"),
    );
    expect(removeAction).not.toContain('router.replace("/library")');
    // Leaves by popping back (never stacking a second library index), once
    // the confirmation sheet has dismissed.
    expect(source).toMatch(
      /const handleRemoveConfirmationDismissed[\s\S]*?exitDetailToLibrary\(\)/,
    );
  });

  test("does not repeat metadata close feedback after controlled dismissal", () => {
    const source = readMobileSource(
      "components/MobileMetadataEditorSheet.tsx",
    );
    const requestClose = source.slice(
      source.indexOf("const requestClose = () =>"),
      source.indexOf("useEffect(() =>", source.indexOf("const requestClose = () =>")),
    );

    expect(requestClose).toContain("if (!visible) return;");
    expect(requestClose.indexOf("if (!visible) return;")).toBeLessThan(
      requestClose.indexOf("void hapticPress();"),
    );
  });

  test("freezes Source Manga option content until the host is dismissed", () => {
    const source = readMobileSource("screens/SourceMangaScreen.tsx");

    expect(source).toContain("libraryOptionsPresentationMode");
    expect(source).toContain(
      'setLibraryOptionsPresentationMode(inLibrary ? "in-library" : "add")',
    );
    expect(source).toContain("setLibraryOptionsPresentationMode(null);");
    // The frozen mode (not live `inLibrary`) drives the sheet's rows.
    expect(source).toContain("mode={libraryOptionsPresentationMode}");
    for (const file of [
      "components/MobileLibraryOptionsSheet.tsx",
      "components/MobileLibraryOptionsSheet.ios.tsx",
    ]) {
      expect(readMobileSource(file)).toContain('mode === "in-library"');
    }
  });

  test("keeps direct depth shadows unclipped with native-size targets", () => {
    const pressable = readMobileSource(
      "design-system/components/NemuPressable.tsx",
    );
    expect(pressable).toContain("getNemuButtonMinimumTargetSize(Platform.OS)");
    expect(pressable).toContain("minHeight: depthMinimumTarget");
    expect(pressable).toContain("minWidth: depthMinimumTarget");

    const targets = [
      [readMobileSource("design-system/components/NemuToolbarAction.tsx"), "action"],
      [readMobileSource("components/MobileMangaDetailSurface.tsx"), "primaryAction"],
      [readMobileSource("components/MobileMangaDetailSurface.tsx"), "iconAction"],
    ] as const;

    for (const [source, styleName] of targets) {
      const styleStart = source.indexOf(`  ${styleName}: {`);
      const styleEnd = source.indexOf("\n  },", styleStart);
      expect(styleStart).toBeGreaterThanOrEqual(0);
      expect(source.slice(styleStart, styleEnd)).not.toContain(
        'overflow: "hidden"',
      );
    }

    // The source settings card's back / reset / stepper / add controls used to
    // paint their own depth through `buttonDepth` plus a local style. They now
    // go through NemuButton, which keeps the depth shadow on unclipped sibling
    // surfaces and grows the touch frame to the native minimum target.
    const settingsCard = readMobileSource(
      "components/MobileSourceSettingsCard.tsx",
    );
    expect(settingsCard).not.toContain("buttonDepth=");
    for (const marker of [
      'icon="chevron-back"',
      'icon="refresh-outline"',
      'icon="add-outline"',
      'icon="remove-outline"',
    ]) {
      expect(settingsCard).toContain(marker);
    }

    const button = readMobileSource("design-system/components/NemuButton.tsx");
    expect(button).toContain("resolveNemuButtonTouchTargetStyle");
    expect(button).not.toContain('overflow: "hidden"');
  });

  test("sheet content built beside its scaffold draws with the sheet's (glass) theme", () => {
    const srcRoot = path.join(import.meta.dir, "..");
    const files = readdirSync(srcRoot, { recursive: true, encoding: "utf8" }).filter(
      (file) => file.endsWith(".tsx") && !file.endsWith("design-system/components/MobileSheetScaffold.tsx"),
    );
    const offenders: string[] = [];
    let scaffolds = 0;
    let confirmationsWithChildren = 0;
    for (const file of files) {
      const lines = readMobileSource(file).split("\n");
      lines.forEach((line, index) => {
        // `MobileConfirmationSheet` takes children too: its caller builds
        // them outside the sheet just the same.
        const tag = /<(MobileNativeSheetScaffold|MobileSheetScaffold|MobileConfirmationSheet)\b/.exec(line)?.[1];
        if (!tag) return;
        const propsEnd = lines.findIndex((next, at) => at > index && /^\s*\/?>\s*$/.test(next));
        // Without children there is nothing built outside the sheet.
        if (lines[propsEnd].includes("/>")) return;
        const wrapper = tag === "MobileConfirmationSheet";
        if (wrapper) confirmationsWithChildren += 1;
        else scaffolds += 1;
        let start = index;
        while (start > 0 && !/^(export )?function /.test(lines[start])) start -= 1;
        const component = lines.slice(start, index).join("\n");
        const props = lines.slice(index, propsEnd).join("\n");
        // An opaque sheet (its own `backgroundColor`) draws with the theme itself.
        if (props.includes("backgroundColor=")) return;
        if (!component.includes("useNemuTheme()")) return;
        // Tokens read in the component that returns the sheet are outside
        // the scope the scaffold provides: on iOS 26 glass they would paint
        // opaque card slabs and unlifted secondary text. Such a component
        // reads the sheet's theme too (`useMobileNativeSheetTheme`), and its
        // own `tokens` never colour the sheet's inline content.
        const bodyEnd = lines.findIndex((next, at) => at > propsEnd && next.includes(`</${tag}>`));
        const body = lines.slice(propsEnd, bodyEnd).join("\n");
        if (
          (!wrapper && !component.includes("useMobileNativeSheetTheme(")) ||
          /(?<![\w.])tokens\./.test(body)
        ) {
          offenders.push(`${file}:${index + 1}`);
        }
      });
    }
    expect(scaffolds).toBeGreaterThan(20);
    expect(confirmationsWithChildren).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  test("button depth surfaces drawn outside NemuButton follow the glass sheet too", () => {
    const srcRoot = path.join(import.meta.dir, "..");
    const files = readdirSync(srcRoot, { recursive: true, encoding: "utf8" }).filter(
      (file) =>
        file.endsWith(".tsx") &&
        !file.endsWith(".test.tsx") &&
        // Chips only: their wells are the same on and off glass.
        !file.endsWith("design-system/components/MobileChip.tsx"),
    );
    const offenders: string[] = [];
    let calls = 0;
    for (const file of files) {
      const source = readMobileSource(file);
      for (const match of source.matchAll(/getNemuButtonDepthVisual\(\{/g)) {
        calls += 1;
        const args = source.slice(match.index, source.indexOf("})", match.index));
        // A secondary / outline / destructive surface that skips the marker
        // paints the web palette's slab on the glass (the source settings
        // menu trigger did).
        if (!args.includes("onGlassSheet")) {
          offenders.push(`${file}:${source.slice(0, match.index).split("\n").length}`);
        }
      }
    }
    expect(calls).toBeGreaterThan(3);
    expect(offenders).toEqual([]);
  });
});
