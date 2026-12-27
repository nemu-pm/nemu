import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import type { NativeKVStore } from "./contracts";
import type { SecureNativeKVStoreOptions } from "./nativeKV";
import {
  createMobileSecureStoreAccessibilityMigration,
  type MobileSecureStoreAccessibilityMigration,
} from "./mobileSecureStoreAccessibility";

export class SecureNativeKVStore implements NativeKVStore {
  private readonly options: SecureStore.SecureStoreOptions;
  private readonly accessibility: MobileSecureStoreAccessibilityMigration;

  constructor(options: SecureNativeKVStoreOptions = {}) {
    this.options = {
      ...(options.keychainService
        ? { keychainService: options.keychainService }
        : {}),
      // Readable after the first unlock since boot, so a launch while the
      // device is locked still finds the profile and sources (see
      // mobileSecureStoreAccessibility.ts).
      keychainAccessible: options.deviceOnly
        ? SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY
        : SecureStore.AFTER_FIRST_UNLOCK,
    };
    this.accessibility = createMobileSecureStoreAccessibilityMigration({
      enabled: Platform.OS === "ios",
      rewrite: (key, value) =>
        SecureStore.setItemAsync(key, value, this.options),
    });
  }

  async getString(key: string): Promise<string | null> {
    const token = this.accessibility.readToken(key);
    const value = await SecureStore.getItemAsync(key, this.options);
    this.accessibility.afterRead(key, value, token);
    return value;
  }

  async setString(key: string, value: string): Promise<void> {
    await this.accessibility.track(key, () =>
      SecureStore.setItemAsync(key, value, this.options),
    );
  }

  async remove(key: string): Promise<void> {
    await this.accessibility.track(key, () =>
      SecureStore.deleteItemAsync(key, this.options),
    );
  }
}
