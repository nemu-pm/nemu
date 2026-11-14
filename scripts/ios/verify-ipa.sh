#!/bin/bash
# Checks an exported .ipa before it is handed over or uploaded.
#
#   scripts/ios/verify-ipa.sh <ipa> [--version 1.0.2] [--build 202611121200] [--bundle-id pm.nemu]
#                             [--team 58QTKZUJPL] [--env .env.production.local] [--allow-camera]
#
# Fails (exit 1) when any check does not hold:
#   bundle id, version and build number as expected
#   signed by "Apple Distribution" for the team; codesign --verify --deep --strict passes
#   signed with com.apple.developer.kernel.increased-memory-limit
#   no NSCameraUsageDescription (the app has no camera feature) unless --allow-camera
#   three Core ML OCR models bundled
#   the JS bundle names only the production Convex deployment from the env file
set -euo pipefail

IPA=${1:?usage: scripts/ios/verify-ipa.sh <ipa> [options]}
shift
VERSION="" BUILD="" BUNDLE_ID="pm.nemu" TEAM="58QTKZUJPL" ENV_FILE="" ALLOW_CAMERA=0
while [ $# -gt 0 ]; do
  case $1 in
    --version) VERSION=$2; shift 2 ;;
    --build) BUILD=$2; shift 2 ;;
    --bundle-id) BUNDLE_ID=$2; shift 2 ;;
    --team) TEAM=$2; shift 2 ;;
    --env) ENV_FILE=$2; shift 2 ;;
    --allow-camera) ALLOW_CAMERA=1; shift ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
unzip -q "$IPA" -d "$WORK"
APP=$(find "$WORK/Payload" -maxdepth 1 -name '*.app' | head -n 1)
PLIST="$APP/Info.plist"
plist() { /usr/libexec/PlistBuddy -c "Print :$1" "$PLIST" 2>/dev/null || true; }

failures=()
# check <label> <detail> <command...>: records the label when the command fails.
check() {
  local label=$1 detail=$2
  shift 2
  if "$@"; then
    printf '  ok   %s: %s\n' "$label" "$detail"
  else
    printf '  FAIL %s: %s\n' "$label" "$detail"
    failures+=("$label")
  fi
}
info() { printf '  info %s: %s\n' "$1" "$2"; }

echo "verify $IPA"
actual_bundle=$(plist CFBundleIdentifier)
check "bundle id" "$actual_bundle" [ "$actual_bundle" = "$BUNDLE_ID" ]

actual_version=$(plist CFBundleShortVersionString)
if [ -n "$VERSION" ]; then
  check "version" "$actual_version" [ "$actual_version" = "$VERSION" ]
else
  info "version" "$actual_version"
fi

actual_build=$(plist CFBundleVersion)
if [ -n "$BUILD" ]; then
  check "build number" "$actual_build" [ "$actual_build" = "$BUILD" ]
else
  info "build number" "$actual_build"
fi
info "Xcode build" "$(plist DTXcodeBuild)"

sign_info=$(codesign -dvv "$APP" 2>&1 || true)
authority=$(printf '%s\n' "$sign_info" | grep -m1 '^Authority=' || true)
check "distribution signature" "${authority:-(unsigned)}" \
  grep -q "Authority=Apple Distribution: .*($TEAM)" <<<"$sign_info"
check "codesign --verify --deep --strict" "$APP" codesign --verify --deep --strict "$APP"

entitlements=$(codesign -d --entitlements - --xml "$APP" 2>/dev/null || true)
memory_limit=$(printf '%s' "$entitlements" | python3 -I -c '
import plistlib, sys
data = sys.stdin.buffer.read()
print(plistlib.loads(data).get("com.apple.developer.kernel.increased-memory-limit") is True if data else False)
' 2>/dev/null || echo False)
check "increased memory limit entitlement" "$memory_limit" [ "$memory_limit" = True ]

camera=$(plist NSCameraUsageDescription)
if [ "$ALLOW_CAMERA" = 1 ]; then
  info "camera usage string" "${camera:-(none)}"
else
  check "no camera usage string" "${camera:-(none)}" [ -z "$camera" ]
fi

models=$(find "$APP" -maxdepth 4 -name '*.mlmodelc' | wc -l | tr -d ' ')
check "OCR models bundled" "$models of 3" [ "$models" = 3 ]

bundle_file="$APP/main.jsbundle"
if [ -f "$bundle_file" ]; then
  found=$(grep -ao 'https://[a-z0-9-]*\.convex\.cloud' "$bundle_file" | sort -u | tr '\n' ' ')
  found=${found% }
  if [ -n "$ENV_FILE" ] && [ -f "$ENV_FILE" ]; then
    expected=$(grep -E '^EXPO_PUBLIC_CONVEX_URL=' "$ENV_FILE" | cut -d= -f2- | tr -d '"' | tr -d "'")
    check "Convex deployment" "bundle: ${found:-(none)} env: $expected" [ "$found" = "$expected" ]
  else
    check "Convex deployment" "${found:-(none)}; pass --env to compare with .env.production.local" [ -n "$found" ]
  fi
else
  check "JS bundle present" "main.jsbundle missing" false
fi

size=$(du -h "$IPA" | cut -f1)
info "size" "$size"

if [ ${#failures[@]} -gt 0 ]; then
  echo "FAILED: ${failures[*]}"
  exit 1
fi
echo "ok: $IPA ($actual_bundle $actual_version build $actual_build, $size)"
