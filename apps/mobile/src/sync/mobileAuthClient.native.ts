import { createAuthClient } from "better-auth/react";
import { expoClient } from "@better-auth/expo/client";
import {
  convexClient,
  crossDomainClient,
} from "@convex-dev/better-auth/client/plugins";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import {
  createMobileAuthChunkCleanupStorage,
  createFailClosedMobileAuthStorage,
  createFailClosedMobileAuthFetch,
  createHttpsOnlyMobileAuthFetch,
} from "./mobileAuthSecureStorage";
import { mobileSyncConfig } from "./mobileSyncConfig";
import { createMobileSecureStoreAccessibilityMigration } from "@/data/mobileSecureStoreAccessibility";
import { mobileNativeFetch } from "@/sources/mobileNativeHttp";

// Readable after the first unlock since boot, so a launch while the device is
// locked (background sync, a continued download) still restores the session.
const mobileAuthSecureStoreOptions: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};
const mobileAuthAccessibility = createMobileSecureStoreAccessibilityMigration({
  enabled: Platform.OS === "ios",
  rewrite: (key, value) =>
    SecureStore.setItem(key, value, mobileAuthSecureStoreOptions),
});

const mobileAuthChunkStorage = createMobileAuthChunkCleanupStorage(
  {
    getItem: (key) => {
      const token = mobileAuthAccessibility.readToken(key);
      const value = SecureStore.getItem(key, mobileAuthSecureStoreOptions);
      mobileAuthAccessibility.afterRead(key, value, token);
      return value;
    },
    setItem: (key, value) =>
      mobileAuthAccessibility.track(key, () =>
        SecureStore.setItem(key, value, mobileAuthSecureStoreOptions),
      ),
    deleteItem: (key) =>
      mobileAuthAccessibility.track(key, () =>
        SecureStore.deleteItemAsync(key, mobileAuthSecureStoreOptions),
      ),
  },
  {
    storagePrefix: mobileSyncConfig.scheme,
  },
);
// Resume non-secret stale-chunk cleanup left by a terminated auth write. A
// failure stays retryable through the durable journal and must not log keys or
// native error text, both of which can reveal authentication state.
void mobileAuthChunkStorage.recoverStaleChunks().catch(() => undefined);

const mobileAuthStorage = createFailClosedMobileAuthStorage(
  mobileAuthChunkStorage,
);

export const mobileAuthClient = createAuthClient({
  baseURL: mobileSyncConfig.siteUrl ?? "",
  fetchOptions: {
    customFetchImpl: createFailClosedMobileAuthFetch(
      createHttpsOnlyMobileAuthFetch(mobileNativeFetch),
    ),
  },
  plugins: [
    convexClient(),
    ...(Platform.OS === "web"
      ? [crossDomainClient()]
      : [
          expoClient({
            scheme: mobileSyncConfig.scheme,
            storagePrefix: mobileSyncConfig.scheme,
            cookiePrefix: "nemu",
            storage: mobileAuthStorage,
          }),
        ]),
  ],
});
