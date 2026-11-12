#!/usr/bin/env bun
// Warns when a change touches one platform's half of something that exists on both web and
// mobile (copy catalogs, the settings screen, crash reporting, ...), so a fix does not ship
// on one platform and get forgotten on the other.
//
//   bun scripts/check-platform-parity.ts [<base-ref>]
//
// Compares the working tree plus commits against <base-ref> (default: the merge base with
// master). Prints GitHub Actions `::warning::` lines and always exits 0: it is advisory,
// because plenty of changes are rightly one-platform.

export type ParityConcern = {
  name: string;
  web: string[];
  mobile: string[];
};

export type OneSidedChange = {
  concern: ParityConcern;
  touched: "web" | "mobile";
  files: string[];
};

// Paths are prefixes relative to the repo root.
export const PARITY_CONCERNS: ParityConcern[] = [
  {
    name: "user-facing copy",
    web: ["src/locales/"],
    mobile: [
      "apps/mobile/src/lib/mobileI18n.en.ts",
      "apps/mobile/src/lib/mobileI18n.zh.ts",
      "apps/mobile/src/lib/mobileI18n.ja.ts",
    ],
  },
  {
    name: "settings screen",
    web: ["src/pages/settings.tsx"],
    mobile: ["apps/mobile/src/screens/SettingsScreen.tsx"],
  },
  {
    name: "about and privacy",
    web: ["src/pages/privacy.tsx", "src/components/about-dialog.tsx"],
    mobile: ["apps/mobile/src/components/MobileAboutSheet.tsx"],
  },
  {
    name: "crash reporting",
    web: ["src/lib/crash-reporting.ts"],
    mobile: ["apps/mobile/src/lib/mobileCrashReporting"],
  },
  {
    name: "source settings UI",
    web: ["src/components/source-settings"],
    mobile: [
      "apps/mobile/src/components/MobileSourceSettings",
      "apps/mobile/src/components/MobileInstalledSourceSettingsSheet.tsx",
    ],
  },
  {
    name: "reader plugins",
    web: ["src/lib/plugins/"],
    mobile: [
      "apps/mobile/src/components/MobileReaderPluginSettingsContent.tsx",
      "apps/mobile/src/components/ReaderPluginManagementRow.tsx",
    ],
  },
];

const isTestFile = (file: string) => /\.test\.tsx?$/.test(file);

export function findOneSidedChanges(
  changedFiles: string[],
  concerns: ParityConcern[] = PARITY_CONCERNS,
): OneSidedChange[] {
  const files = changedFiles.filter((file) => !isTestFile(file));
  const matches = (prefixes: string[]) =>
    files.filter((file) => prefixes.some((prefix) => file.startsWith(prefix)));
  const out: OneSidedChange[] = [];
  for (const concern of concerns) {
    const web = matches(concern.web);
    const mobile = matches(concern.mobile);
    if (web.length && !mobile.length) out.push({ concern, touched: "web", files: web });
    if (mobile.length && !web.length) out.push({ concern, touched: "mobile", files: mobile });
  }
  return out;
}

function git(...args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString().trim()}`);
  }
  return result.stdout.toString().trim();
}

function resolveBase(explicit: string | undefined): string {
  if (explicit) return explicit;
  for (const candidate of ["master", "origin/master"]) {
    try {
      return git("merge-base", "HEAD", candidate);
    } catch {
      // try the next candidate
    }
  }
  throw new Error("no base ref: pass one explicitly, e.g. bun scripts/check-platform-parity.ts origin/master");
}

function main(): void {
  const base = resolveBase(process.argv[2]);
  const changed = git("diff", "--name-only", base).split("\n").filter(Boolean);
  const oneSided = findOneSidedChanges(changed);
  if (!oneSided.length) {
    console.log(`platform parity: nothing one-sided in ${changed.length} changed file(s)`);
    return;
  }
  for (const { concern, touched, files } of oneSided) {
    const other = touched === "web" ? "mobile" : "web";
    const message = `${concern.name}: only the ${touched} side changed (${files.join(", ")}); does ${other} need the same change?`;
    console.log(`::warning title=One-platform change::${message}`);
  }
}

if (import.meta.main) main();
