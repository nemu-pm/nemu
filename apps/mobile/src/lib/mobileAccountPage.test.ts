import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { getMobileStrings } from "@/lib/mobileI18n";

const read = (file: string) => readFileSync(path.join(import.meta.dir, "../screens", file), "utf8");

describe("account page: sign out vs delete", () => {
  const page = read("AccountScreen.ios.tsx");

  test("Sign Out is an accent action row with its footer, before Delete", () => {
    const signOut = page.indexOf('key: "sign-out"');
    const del = page.lastIndexOf("<ExploreSettingsActionGroup");
    expect(signOut).toBeGreaterThan(0);
    expect(signOut).toBeLessThan(del);
    const signOutGroup = page.slice(signOut, del);
    expect(signOutGroup).toContain("label: strings.settings.cloudSyncSignOut");
    // An accent row: the action group draws red only for `destructive`.
    expect(signOutGroup).not.toContain("destructive");
    expect(signOutGroup).toContain("footer={strings.account.signOutFooter}");
    // Delete Account is the last group of the page.
    expect(page.slice(del)).toContain("footer={strings.account.deleteFooter}");
    expect(page.slice(del)).not.toContain("cloudSyncSignOut");
  });

  test("Delete Account is a red row that confirms first", () => {
    const del = page.slice(page.indexOf('key: "delete-account"'));
    expect(del).toMatch(/label: page\.deleting \? strings\.account\.deleting : strings\.account\.deleteAccount,\s+destructive: true,/);
    expect(del).toContain("onPress: confirmDelete");
    expect(page).toMatch(/Alert\.alert\(strings\.account\.deleteAlertTitle, strings\.account\.deleteAlertMessage/);
    expect(page).toMatch(/text: strings\.account\.deleteConfirm, style: "destructive", onPress: \(\) => void page\.deleteAccount\(\)/);
  });

  test("the page uses the Data Management cards, not a SwiftUI Form", () => {
    expect(page).not.toContain("@expo/ui/swift-ui");
    expect(page).toContain("<PageScaffold nativeHeader");
    expect(page).toContain("<ExploreSettingsCard>");
  });

  test("no red anywhere in the sign-out sheet", () => {
    const sheet = read("../components/MobileCloudSignOut.tsx");
    expect(sheet).not.toMatch(/tokens\.danger|variant="destructive"|\bdestructive\b/);
    expect(sheet).toContain('<Ionicons name="log-out-outline" size={22} color={tokens.primary} />');
    expect(sheet).toContain("active && !mutedIcon ? activeColor : tokens.mutedForeground");
  });

  test("copy in every language", () => {
    const expected = {
      en: {
        deleteConfirm: "Delete Account",
        signOutFooter: "Your account and cloud data are kept. Sign back in anytime.",
        message: "Choose what happens to your data on this device.",
        keep: "Keep data on this device",
        keepDescription: "You can sign back in anytime to sync again.",
        remove: "Remove data from this device",
        removeDescription: "Your cloud data will stay safe.",
        signOut: "Sign Out",
      },
      zh: {
        deleteConfirm: "删除账号",
        signOutFooter: "账号和云端数据都会保留，可随时重新登录。",
        message: "选择如何处理此设备上的数据。",
        keep: "保留此设备上的数据",
        keepDescription: "你可以随时重新登录以继续同步。",
        remove: "从此设备移除数据",
        removeDescription: "你的云端数据将保持安全。",
        signOut: "登出",
      },
      ja: {
        deleteConfirm: "アカウントを削除",
        signOutFooter: "アカウントとクラウドのデータは残ります。いつでもサインインし直せます。",
        message: "このデバイスのデータをどうするか選択してください。",
        keep: "このデバイスにデータを保持",
        keepDescription: "いつでも再度サインインして同期できます。",
        remove: "このデバイスからデータを削除",
        removeDescription: "クラウドデータは安全に保持されます。",
        signOut: "サインアウト",
      },
    } as const;
    for (const language of ["en", "zh", "ja"] as const) {
      const strings = getMobileStrings(language);
      const want = expected[language];
      expect(strings.account.deleteConfirm).toBe(want.deleteConfirm);
      expect(strings.account.signOutFooter).toBe(want.signOutFooter);
      expect(strings.settings.cloudSyncSignOutMessage).toBe(want.message);
      expect(strings.settings.cloudSyncKeepData).toBe(want.keep);
      expect(strings.settings.cloudSyncKeepDataDescription).toBe(want.keepDescription);
      expect(strings.settings.cloudSyncRemoveData).toBe(want.remove);
      expect(strings.settings.cloudSyncRemoveDataDescription).toBe(want.removeDescription);
      expect(strings.settings.cloudSyncSignOut).toBe(want.signOut);
    }
  });
});
