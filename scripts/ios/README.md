# iOS build scripts

Checked-in replacements for the per-release scripts that used to live in `/tmp`. They build
from a commit in a detached worktree, keep every artefact and log under a persistent folder,
and write `run.done` with the exit code so a long build can run in the background.

| Script | Builds | Output |
| --- | --- | --- |
| `release.sh <commit> [build]` | App Store `.ipa` for `pm.nemu`, manual signing, symbols to Sentry | `$NEMU_IOS_OUT_ROOT/rel-<build>/export/nemu.ipa` |
| `dev-build.sh <commit> [build]` | Device build of `pm.nemu.dev`, automatic signing | `$NEMU_IOS_OUT_ROOT/dev-<build>/dd/Build/Products/Release-iphoneos/nemu.app` |
| `sim-release-build.sh <commit> [build]` | Ad-hoc signed simulator Release build | `$NEMU_IOS_OUT_ROOT/sim-<build>/dd/Build/Products/Release-iphonesimulator/nemu.app` |
| `verify-ipa.sh <ipa> [options]` | Checks bundle id, version, build, signature, camera string, OCR models, Convex deployment | report on stdout, exit 1 on any failure |
| `clean.sh <out-dir>... \| --older-than <days>` | Removes runs and their worktrees | |

`release.sh` runs `verify-ipa.sh` on the exported file; the report is in `verify.log`.

## Running a build without losing it

```bash
nohup scripts/ios/release.sh abc1234 >/dev/null 2>&1 &
# later, or from another session:
cat ~/.nemu/ios-builds/rel-<build>/run.done      # exit code once finished
tail ~/.nemu/ios-builds/rel-<build>/archive.log  # progress
```

The build number defaults to `YYYYMMDDHHMM`. Pass it explicitly when a build must be
re-exported under the same number.

## Configuration

Defaults are in `common.sh`. Override with environment variables or put them in
`scripts/ios/local.env` (gitignored, sourced if present):

```bash
NEMU_IOS_SRC=/path/to/nemu                # repo the worktree is created from
NEMU_IOS_ASSETS_SRC=/path/to/nemu-full    # checkout with node_modules, OCR Models, Ichiran Vendor, .env.production.local
NEMU_IOS_OUT_ROOT=$HOME/.nemu/ios-builds
NEMU_IOS_DEVELOPER_DIR=/Applications/Xcode-27.2.0.app/Contents/Developer
NEMU_IOS_RELEASE_TEAM / NEMU_IOS_RELEASE_PROFILE / NEMU_IOS_RELEASE_BUNDLE_ID
NEMU_IOS_DEV_TEAM / NEMU_IOS_DEV_BUNDLE_ID
NEMU_IOS_SENTRY_CLI=$HOME/.local/bin/sentry   # or export SENTRY_AUTH_TOKEN yourself
```

A worktree lacks gitignored assets, so `NEMU_IOS_ASSETS_SRC` must be a checkout that has
them. The scripts refuse to build when `Vendor/` has no Ichiran kernel: the app would still
build, but word analysis would silently fall back to the cloud.

## Before a release build

- Version bump lives in three places: `apps/mobile/app.json`, `apps/mobile/package.json`
  and the first line of `apps/mobile/THIRD_PARTY_NOTICES.txt`. Do not regenerate the
  notices locally.
- New Convex functions or fields go to production before the build that needs them.
- Uploading to App Store Connect and submitting for review are separate, owner-approved
  steps; these scripts stop at the verified `.ipa`.
