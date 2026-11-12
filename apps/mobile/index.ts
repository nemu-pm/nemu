// The launch screen's safety cap counts from JS start (mobileSplashScreen.ts).
// Dependency-free, so it runs before anything else is evaluated.
import "./src/lib/mobileSplashSafetyCapEntry";
import "./src/polyfills/bigInt";
// Expo Router 56 uses ES2023 reverse-array searches. The pinned Android JSC
// does not provide them, so install the missing built-ins before router state
// can process an OS-delivered deep link.
import "./src/polyfills/arrayFindLast";
// The same JSC predates ES2022's `at` (the toast region's `.at(-1)` threw at
// launch on Android: NEMU-MOBILE-9).
import "./src/polyfills/arrayAt";
// The pinned non-Intl Android JSC exposes String#normalize but crashes inside
// its missing ICU data. Replace it before Expo/router or any URL code loads.
import "./src/polyfills/stringNormalize";
import "./src/polyfills/weakRef";
import "./src/polyfills/base64";
import "./src/polyfills/textEncoding";
import "./src/polyfills/crypto";
// Crash reporting (Sentry) starts before the rest of the app is evaluated.
import "./src/lib/mobileCrashReportingEntry";
// The "New design (preview)" switch is read here, synchronously, before any
// module that reads it at load time and before the first screen.
import "./src/lib/mobileDesignExploreBoot";
import "./src/lib/mobilePerformanceEntry";
// Start the data profile (keychain) reads and the SQLite open + migration now,
// overlapping the rest of bundle evaluation and the first render, instead of
// from MobileDataProvider/SQLiteProvider effects after that render.
import "./src/data/mobileDataBootEntry";
// A cold OS-launched background task loads this entry bundle without mounting
// the Expo Router tree. Import the platform module here so TaskManager's
// module-scope defineTask call runs before the native executor looks it up.
// Web resolves the no-op base module; native resolves the real `.native` file.
import "./src/sync/mobileBackgroundSync";

import "expo-router/entry";
