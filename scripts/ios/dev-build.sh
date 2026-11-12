#!/bin/bash
# Device build of pm.nemu.dev (Release configuration, automatic signing) from a commit.
#
#   scripts/ios/dev-build.sh <commit> [build-number]
#
# Output: $NEMU_IOS_OUT_ROOT/dev-<build>/dd/Build/Products/Release-iphoneos/nemu.app, logs
# beside it, run.done with the exit code. Nothing is sent to Sentry.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

COMMIT=${1:?usage: scripts/ios/dev-build.sh <commit> [build-number]}
BUILD=${2:-$(ios_build_number)}
OUT="$NEMU_IOS_OUT_ROOT/dev-$BUILD"
ios_finish_on_exit "$OUT"
unset SENTRY_AUTH_TOKEN

ios_prepare_worktree "$COMMIT" "$BUILD" "$OUT"

ios_log "build"
xcodebuild -workspace nemu.xcworkspace -scheme nemu -configuration Release \
  -destination 'generic/platform=iOS' -derivedDataPath "$OUT/dd" -allowProvisioningUpdates build \
  DEVELOPMENT_TEAM="$NEMU_IOS_DEV_TEAM" CODE_SIGN_STYLE=Automatic \
  PRODUCT_BUNDLE_IDENTIFIER="$NEMU_IOS_DEV_BUNDLE_ID" CURRENT_PROJECT_VERSION="$BUILD" >"$OUT/build.log" 2>&1
grep -q 'BUILD SUCCEEDED' "$OUT/build.log"
ios_log "app: $OUT/dd/Build/Products/Release-iphoneos/nemu.app"
