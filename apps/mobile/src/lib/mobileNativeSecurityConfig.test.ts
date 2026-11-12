import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const mobileRoot = path.resolve(import.meta.dir, "../..");

describe("mobile native security configuration", () => {
  test("uses scene-compatible native-stack status bar control", () => {
    const config = JSON.parse(
      readFileSync(path.join(mobileRoot, "app.json"), "utf8"),
    ) as {
      expo: {
        ios?: {
          infoPlist?: { UIViewControllerBasedStatusBarAppearance?: boolean };
        };
      };
    };
    const reader = readFileSync(
      path.join(mobileRoot, "src/screens/ReaderScreen.tsx"),
      "utf8",
    );
    const rootLayout = readFileSync(
      path.join(mobileRoot, "app/_layout.tsx"),
      "utf8",
    );

    expect(
      config.expo.ios?.infoPlist?.UIViewControllerBasedStatusBarAppearance,
    ).toBe(true);
    expect(reader).toContain("<Stack.Screen options={readerScreenOptions} />");
    expect(reader).not.toContain('from "expo-status-bar"');
    expect(rootLayout).toContain("statusBarStyle:");
    expect(rootLayout).not.toContain('from "expo-status-bar"');
  });

  test("declares the app-owned UserDefaults privacy reason", () => {
    const config = JSON.parse(
      readFileSync(path.join(mobileRoot, "app.json"), "utf8"),
    ) as {
      expo: {
        ios?: {
          privacyManifests?: {
            NSPrivacyAccessedAPITypes?: Array<{
              NSPrivacyAccessedAPIType?: string;
              NSPrivacyAccessedAPITypeReasons?: string[];
            }>;
          };
        };
      };
    };
    expect(config.expo.ios?.privacyManifests?.NSPrivacyAccessedAPITypes).toContainEqual({
      NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults",
      NSPrivacyAccessedAPITypeReasons: ["CA92.1"],
    });
  });

  test("requests only the background privileges chapter downloads use", () => {
    const config = JSON.parse(
      readFileSync(path.join(mobileRoot, "app.json"), "utf8"),
    ) as {
      expo: {
        android?: { permissions?: string[]; blockedPermissions?: string[] };
        ios?: { infoPlist?: { UIBackgroundModes?: string[] } };
        plugins?: Array<string | [string, Record<string, unknown>]>;
      };
    };
    const audioPlugin = config.expo.plugins?.find(
      (plugin): plugin is [string, Record<string, unknown>] =>
        Array.isArray(plugin) && plugin[0] === "expo-audio",
    );
    expect(config.expo.android?.blockedPermissions).toEqual(
      expect.arrayContaining([
        "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
        "android.permission.READ_EXTERNAL_STORAGE",
        "android.permission.WRITE_EXTERNAL_STORAGE",
      ]),
    );
    // Background downloads (nemu-background-downloads): a dataSync foreground
    // service and its progress notification, declared by the module itself.
    for (const permission of [
      "android.permission.FOREGROUND_SERVICE",
      "android.permission.POST_NOTIFICATIONS",
    ]) {
      expect(config.expo.android?.blockedPermissions ?? []).not.toContain(permission);
    }
    const downloadsManifest = readFileSync(
      path.join(mobileRoot, "modules/nemu-background-downloads/android/src/main/AndroidManifest.xml"),
      "utf8",
    );
    const declared = [...downloadsManifest.matchAll(/<uses-permission android:name="([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(declared.sort()).toEqual([
      "android.permission.FOREGROUND_SERVICE",
      "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
      "android.permission.POST_NOTIFICATIONS",
    ]);
    expect(downloadsManifest).toContain('android:foregroundServiceType="dataSync"');
    // R8 full mode keeps WorkManager's input merger classes but not their
    // constructors unless told to; without one the worker never starts.
    const downloadsModule = path.join(mobileRoot, "modules/nemu-background-downloads/android");
    expect(readFileSync(path.join(downloadsModule, "build.gradle"), "utf8")).toContain(
      'consumerProguardFiles "proguard-rules.pro"',
    );
    expect(readFileSync(path.join(downloadsModule, "proguard-rules.pro"), "utf8")).toMatch(
      /-keep class \* extends androidx\.work\.InputMerger \{\s*public <init>\(\);\s*\}/,
    );
    expect(config.expo.ios?.infoPlist?.UIBackgroundModes).toBeUndefined();
    // expo-audio only plays TTS: no Android recording permission and no
    // background audio. Its iOS microphone string must not be `false`,
    // which would delete the key the Nemu chat voice input needs.
    expect(audioPlugin?.[1]).toMatchObject({
      recordAudioAndroid: false,
      enableBackgroundPlayback: false,
    });
    expect(audioPlugin?.[1]?.microphonePermission).not.toBe(false);
    const metadataEditor = readFileSync(
      path.join(mobileRoot, "src/components/MobileMetadataEditorSheet.tsx"),
      "utf8",
    );
    expect(metadataEditor).toContain("ImagePicker.launchImageLibraryAsync");
    expect(metadataEditor).not.toContain(
      "ImagePicker.requestMediaLibraryPermissionsAsync",
    );
  });

  test("grants only the microphone + speech permissions Nemu chat voice input needs", () => {
    const config = JSON.parse(
      readFileSync(path.join(mobileRoot, "app.json"), "utf8"),
    ) as {
      expo: {
        android?: { blockedPermissions?: string[] };
        ios?: { infoPlist?: Record<string, unknown> };
        plugins?: Array<string | [string, Record<string, unknown>]>;
      };
    };
    const pluginOptions = (name: string) =>
      config.expo.plugins?.find(
        (plugin): plugin is [string, Record<string, unknown>] =>
          Array.isArray(plugin) && plugin[0] === name,
      )?.[1];
    const speech = pluginOptions("expo-speech-recognition");
    expect(speech).toBeDefined();
    expect(typeof speech?.microphonePermission).toBe("string");
    expect(typeof speech?.speechRecognitionPermission).toBe("string");
    expect(speech?.androidSpeechServicePackages).toContain(
      "com.google.android.googlequicksearchbox",
    );
    // Any plugin passing `microphonePermission: false` deletes the iOS key and
    // blocks RECORD_AUDIO on Android, silently breaking dictation.
    for (const name of ["expo-audio", "expo-image-picker"]) {
      expect(pluginOptions(name)?.microphonePermission).not.toBe(false);
    }
    expect(config.expo.android?.blockedPermissions ?? []).not.toContain(
      "android.permission.RECORD_AUDIO",
    );
    expect(config.expo.ios?.infoPlist?.NSMicrophoneUsageDescription).toBe(
      speech?.microphonePermission,
    );
    // Nothing uses the camera: no iOS usage string, Android keeps it blocked.
    expect(pluginOptions("expo-image-picker")?.cameraPermission).toBe(false);
    expect(config.expo.ios?.infoPlist?.NSCameraUsageDescription).toBeUndefined();
    expect(config.expo.android?.blockedPermissions ?? []).toContain("android.permission.CAMERA");
    expect(config.expo.ios?.infoPlist?.NSSpeechRecognitionUsageDescription).toBe(
      speech?.speechRecognitionPermission,
    );
  });

  test("encrypts native sandbox settings and migrates legacy plaintext", () => {
    const android = readFileSync(
      path.join(
        mobileRoot,
        "modules/nemu-aidoku/runtime/kotlin/AidokuSandboxManager.kt",
      ),
      "utf8",
    );
    const ios = readFileSync(
      path.join(
        mobileRoot,
        "modules/nemu-aidoku/ios/NemuAidokuIOSandboxManager.swift",
      ),
      "utf8",
    );
    expect(android).toContain('KeyStore.getInstance("AndroidKeyStore")');
    expect(android).toContain('Cipher.getInstance("AES/GCM/NoPadding")');
    expect(android).toContain("cipher.updateAAD(sourceKey.toByteArray");
    expect(android).toContain('"nemu-aidoku-secure-v1:"');
    expect(android).toContain("utf8Size(serialized)");
    expect(android).toContain("storeEncrypted(sourceKey, plaintext)");
    expect(android).not.toContain("putString(sourceKey, serialized)");
    expect(ios).toContain("SecItemAdd");
    // Device-only, and readable in a launch while the device is locked; items
    // from earlier builds move over on the first secure read.
    expect(ios).toContain("kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly");
    expect(ios).not.toContain("kSecAttrAccessibleWhenUnlocked");
    expect(ios).toContain("kSecAttrAccessible as String: accessible,");
    expect(ios).toContain("serialized.utf8.count <= maxSourceBytes");
    expect(ios).toContain("try setKeychainValue(legacy, sourceKey: sourceKey)");
    expect(ios).toContain("removeLegacy(keys: [sourceKey])");
    const secureRead = ios.slice(
      ios.indexOf("if let value = try keychainValue"),
      ios.indexOf("// One-time migration from the original UserDefaults"),
    );
    expect(secureRead).toContain("removeLegacy(keys: [sourceKey])");
    expect(secureRead).toContain("migrateAccessibilityIfNeeded()");
    expect(secureRead.indexOf("removeLegacy(keys: [sourceKey])")).toBeLessThan(
      secureRead.indexOf("return value"),
    );
  });

  test("keeps SecureStore items readable in a launch while the device is locked", () => {
    const read = (file: string) =>
      readFileSync(path.join(mobileRoot, file), "utf8");
    const kv = read("src/data/nativeKV.native.ts");
    const auth = read("src/sync/mobileAuthClient.native.ts");
    for (const source of [kv, auth]) {
      expect(source).not.toContain("WHEN_UNLOCKED");
      // Every SecureStore call carries the options with the accessibility.
      const calls = source.match(/SecureStore\.\w+\([^)]*\)/g) ?? [];
      expect(calls.length).toBeGreaterThanOrEqual(3);
      for (const call of calls) expect(call).toMatch(/[oO]ptions\)$/);
    }
    expect(kv).toContain("SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY");
    expect(kv).toContain(": SecureStore.AFTER_FIRST_UNLOCK,");
    expect(auth).toContain("keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,");
  });
});
