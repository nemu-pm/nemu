import { CryptoDigestAlgorithm, digest } from "expo-crypto";

/**
 * SHA-256 in native code (CommonCrypto on iOS, MessageDigest on Android). The
 * pure-JS digest ran at about half a second per MiB on JIT-less JSC, all of it
 * one JS task, which held the JS thread through a whole import.
 */
export async function sha256Digest(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes));
}
