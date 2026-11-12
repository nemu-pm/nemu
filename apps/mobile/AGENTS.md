# apps/mobile: guidelines for coding agents

Expo Router app (SDK 58, React Native 0.88, JSC on iOS and Android) sharing `@nemu/core` with the web app in
`src/`. Read the root `CONTRIBUTING.md` first; this file adds what is mobile-specific.

## Commands

```bash
bun run --cwd apps/mobile verify        # typecheck + lint + test; "tests pass" means this
bun run --cwd apps/mobile test          # Bun suite (two passes; the second runs the native-contract tests)
bun run --cwd apps/mobile test:timing   # dual-reader lane budgets, enforced
bun run --cwd apps/mobile typecheck
bun run --cwd apps/mobile lint          # expo lint
bun run mobile:dev                      # Metro, from the repo root
scripts/ios/dev-build.sh <commit>       # device build of pm.nemu.dev (owner's phone: see nemu-phone-qa)
scripts/ios/sim-release-build.sh <commit>
scripts/ios/release.sh <commit>         # App Store ipa, verified
```

Builds write `~/.nemu/ios-builds/<kind>-<build>/run.done` with the exit code. Run them in the
background and wait for that file; do not end the turn while a build runs.

## Layout

- `src/screens/` route screens; `.ios.tsx` variants exist where iOS gets native behaviour
  (Account, Downloads, ServerSource). Android uses the plain file.
- `src/components/` sheets, rows, cards. Settings UI follows the `nemu-mobile-ui` skill.
- `src/lib/` platform logic; `src/data/` opens the SQLite store; `src/sync/` holds
  `MobileSyncDataStore` and cloud sync.
- `modules/` native Expo modules: `nemu-aidoku` (WASM source runtime), `nemu-background-downloads`,
  `nemu-japanese-learning` (Core ML OCR + Ichiran kernel; `ios/Models` and `ios/Vendor` are
  git-ignored assets copied from a full checkout), `nemu-navigation-title-menu`,
  `nemu-scroll-edge-effect`, `nemu-window-layout`.
- `plugins/` prebuild config plugins; `app.json` is the source of truth for permissions
  (`blockedPermissions` on Android is deliberate).

## Copy

- Three catalogs: `src/lib/mobileI18n.en.ts`, `.zh.ts`, `.ja.ts`, typed, so a missing key is a
  type error. Every new string lands in all three in the same change.
- Notes under a setting say what the setting does. No reassurance ("Never…", "not synced",
  "不会…", "…ません"), no "so we can…" justifications, no subtitle that repeats the title.
  `tests/copy-rules.test.ts` at the root enforces this with a shrink-only exceptions list.
- zh addresses the reader as 你 (not 您); ja writes マンガ (not 漫画). Dual Read is 双源阅读 in zh
  and 2ソース同時読み in ja (two sources, not two languages). Brand lines and proper nouns stay as they are.
- The web app has the same strings in `src/locales/*.json`. If the English matches, zh and ja
  must match too (`tests/cross-platform-copy.test.ts`). A copy fix here needs the web twin, or a
  sentence on why not.

## Platform rules

- Shared logic goes in `packages/core` as pure TS. Platform code sits behind `.native.ts` or
  `.ios.tsx` seams so the Bun suite can run the portable part.
- Source settings are a credential boundary: SQLite holds only the vault marker; values live in
  SecureStore (device-only Keychain / Keystore). Never add a fallback that writes a credential to
  SQLite, `UserDefaults` or plain `SharedPreferences`; fail the operation instead.
- Source OAuth: HTTPS, credential-free endpoints; PKCE callbacks exchange a code; Android does
  not accept bearer tokens through a private-use scheme. Cover any exception in
  `mobileSourceOAuthLogic.test.ts`.
- `app.json`, prebuild plugins, native modules, dependencies and patches must pass the Android
  and iOS jobs in `.github/workflows/mobile.yml`.
- Layouts follow size classes and native behaviour (`UISplitViewController`, `.soft` scroll
  edges); no custom width rules for Duo or iPad.
- Do not edit `Vendor/` or regenerate `THIRD_PARTY_NOTICES.txt` locally.

## QA

- Simulators: unsigned builds break Aidoku sources (keychain); use the `nemu-phone-qa` skill for
  Duo simulator display ids and the device lock protocol. A simulator pass does not prove a
  device pass.
- The owner's phone holds real data: take `/tmp/nemu-phone.lock`, change nothing you do not
  restore, leave the app on Library, release the lock.
- Say what was verified where, and what was not.

## Release

Version bump touches `app.json`, `package.json` and the first line of `THIRD_PARTY_NOTICES.txt`.
Convex changes a build needs go to production first. Upload and review submission are
owner-approved steps outside the scripts.
