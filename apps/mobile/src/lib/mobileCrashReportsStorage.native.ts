import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { sentryInstallationDirectory } from "./mobileCrashReportingOptions";

// The "Share crash reports" choice: one tiny file in the document directory,
// read synchronously when the bundle starts (before Sentry would start) and
// device-local on purpose: it is not a synced setting, and "Clear all data"
// leaves it alone so an opt-out never silently turns back on.
const FILE_NAME = "nemu-crash-reports-v1.txt";

export function readMobileCrashReportsChoiceText(): string | null {
  try {
    const file = new File(Paths.document, FILE_NAME);
    return file.exists ? file.textSync() : null;
  } catch {
    return null;
  }
}

export function writeMobileCrashReportsChoiceText(text: string): void {
  try {
    new File(Paths.document, FILE_NAME).writeSync(text);
  } catch {
    // Best effort: the choice still applies to this session.
  }
}

// The native Sentry SDKs keep a random ID in a file named INSTALLATION, made
// on first start and read back on every later one, and send it as each
// session's `did`. Removed before the SDK starts, so each launch gets a new
// one that no later launch reads.
const SENTRY_INSTALLATION_FILE_NAME = "INSTALLATION";

export function removeSentryInstallationFile(): void {
  try {
    const file = new File(
      Paths[sentryInstallationDirectory(Platform.OS)],
      SENTRY_INSTALLATION_FILE_NAME,
    );
    if (file.exists) file.delete();
  } catch {
    // Best effort: the SDK then reuses the previous launch's ID.
  }
}
