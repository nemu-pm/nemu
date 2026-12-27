#!/bin/bash
# App Store build of pm.nemu from a commit.
#
#   scripts/ios/release.sh <commit> [build-number]
#
# Output: $NEMU_IOS_OUT_ROOT/rel-<build>/export/nemu.ipa, logs beside it, run.done with the
# exit code. Takes about four minutes; start it in the background and wait on run.done rather
# than on the process. dSYMs and the source map go to Sentry when a token is available.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

COMMIT=${1:?usage: scripts/ios/release.sh <commit> [build-number]}
BUILD=${2:-$(ios_build_number)}
OUT="$NEMU_IOS_OUT_ROOT/rel-$BUILD"
ios_finish_on_exit "$OUT"

ios_prepare_worktree "$COMMIT" "$BUILD" "$OUT"
ios_check_profile_entitlements nemu/nemu.entitlements "$NEMU_IOS_RELEASE_PROFILE"

if [ -z "${SENTRY_AUTH_TOKEN:-}" ] && [ -x "$NEMU_IOS_SENTRY_CLI" ]; then
  SENTRY_AUTH_TOKEN=$("$NEMU_IOS_SENTRY_CLI" auth token)
  export SENTRY_AUTH_TOKEN
fi
if [ -z "${SENTRY_AUTH_TOKEN:-}" ]; then
  ios_log "no SENTRY_AUTH_TOKEN: dSYMs and the source map will not reach Sentry"
fi

ios_log "archive"
xcodebuild -workspace nemu.xcworkspace -scheme nemu -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$OUT/nemu.xcarchive" -derivedDataPath "$OUT/dd" archive \
  DEVELOPMENT_TEAM="$NEMU_IOS_RELEASE_TEAM" CODE_SIGN_STYLE=Manual "CODE_SIGN_IDENTITY=Apple Distribution" \
  PROVISIONING_PROFILE_SPECIFIER="$NEMU_IOS_RELEASE_PROFILE" \
  PRODUCT_BUNDLE_IDENTIFIER="$NEMU_IOS_RELEASE_BUNDLE_ID" CURRENT_PROJECT_VERSION="$BUILD" >"$OUT/archive.log" 2>&1
unset SENTRY_AUTH_TOKEN
grep -q 'ARCHIVE SUCCEEDED' "$OUT/archive.log"

cat >"$OUT/export.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>export</string>
  <key>teamID</key><string>$NEMU_IOS_RELEASE_TEAM</string>
  <key>signingStyle</key><string>manual</string>
  <key>provisioningProfiles</key>
  <dict><key>$NEMU_IOS_RELEASE_BUNDLE_ID</key><string>$NEMU_IOS_RELEASE_PROFILE</string></dict>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
EOF

ios_log "export"
xcodebuild -exportArchive -archivePath "$OUT/nemu.xcarchive" -exportPath "$OUT/export" \
  -exportOptionsPlist "$OUT/export.plist" >"$OUT/export.log" 2>&1
grep -q 'EXPORT SUCCEEDED' "$OUT/export.log"

IPA=$(find "$OUT/export" -maxdepth 1 -name '*.ipa' | head -n 1)
ios_log "ipa: $IPA"
"$IOS_SCRIPT_DIR/verify-ipa.sh" "$IPA" --build "$BUILD" --bundle-id "$NEMU_IOS_RELEASE_BUNDLE_ID" \
  --team "$NEMU_IOS_RELEASE_TEAM" --env "$OUT/wt/.env.production.local" | tee "$OUT/verify.log"
