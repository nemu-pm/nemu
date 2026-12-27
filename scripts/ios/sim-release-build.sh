#!/bin/bash
# Ad-hoc signed simulator build in the Release configuration, for crash reproduction and QA.
#
#   scripts/ios/sim-release-build.sh <commit> [build-number]
#
# Output: $NEMU_IOS_OUT_ROOT/sim-<build>/dd/Build/Products/Release-iphonesimulator/nemu.app.
# Install with `xcrun simctl install <udid> <app>`; `simctl uninstall` first for a fresh
# first launch. The ad-hoc signature embeds the simulator entitlements: an unsigned build
# (CODE_SIGNING_ALLOWED=NO) has no keychain access group, and every Aidoku source then fails
# with "A required entitlement is not present".
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

COMMIT=${1:?usage: scripts/ios/sim-release-build.sh <commit> [build-number]}
BUILD=${2:-$(ios_build_number)}
OUT="$NEMU_IOS_OUT_ROOT/sim-$BUILD"
ios_finish_on_exit "$OUT"
unset SENTRY_AUTH_TOKEN

ios_prepare_worktree "$COMMIT" "$BUILD" "$OUT"

ios_log "build"
xcodebuild -workspace nemu.xcworkspace -scheme nemu -configuration Release -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$OUT/dd" build \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_ALLOWED=YES ARCHS=arm64 PRODUCT_BUNDLE_IDENTIFIER="$NEMU_IOS_RELEASE_BUNDLE_ID" \
  CURRENT_PROJECT_VERSION="$BUILD" >"$OUT/build.log" 2>&1
grep -q 'BUILD SUCCEEDED' "$OUT/build.log"
ios_log "app: $OUT/dd/Build/Products/Release-iphonesimulator/nemu.app"
