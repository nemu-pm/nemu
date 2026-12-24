import { describe, expect, spyOn, test } from "bun:test";
import { decodeProtectedHeader, exportPKCS8, generateKeyPair, jwtVerify } from "jose";
import {
  appleSignInConfigured,
  resolveAppleClientSecret,
  type AppleSigningEnv,
} from "../convex/appleClientSecret";

const pair = await generateKeyPair("ES256", { extractable: true });
const env: AppleSigningEnv = {
  APPLE_TEAM_ID: "TEAM",
  APPLE_KEY_ID: "KEY",
  APPLE_CLIENT_ID: "pm.example.service",
  APPLE_PRIVATE_KEY: await exportPKCS8(pair.privateKey),
  APPLE_CLIENT_SECRET: "stored-secret",
};
const DAY = 24 * 60 * 60;
const T0 = 1_800_000_000;

const claims = async (secret: string | undefined, now: number) =>
  (await jwtVerify(secret!, pair.publicKey, { currentDate: new Date(now * 1000) })).payload;

describe("Apple client secret", () => {
  test("is signed from the private key, not read from the stored secret", async () => {
    const secret = await resolveAppleClientSecret(env, T0);
    expect(decodeProtectedHeader(secret!)).toMatchObject({ alg: "ES256", kid: "KEY" });
    expect(await claims(secret, T0)).toMatchObject({
      iss: "TEAM",
      sub: "pm.example.service",
      aud: "https://appleid.apple.com",
      iat: T0,
    });
  });

  test("is reused while fresh and renewed before it expires", async () => {
    const first = await resolveAppleClientSecret(env, T0);
    expect(await resolveAppleClientSecret(env, T0 + DAY / 2)).toBe(first);
    // A year on, a long-lived instance still hands out a valid secret.
    for (const now of [T0 + DAY - 60, T0 + 365 * DAY]) {
      const next = await resolveAppleClientSecret(env, now);
      expect(next).not.toBe(first);
      expect((await claims(next, now)).exp).toBeGreaterThan(now);
    }
  });

  test("accepts a key whose line breaks are written as \\n", async () => {
    const oneLine = { ...env, APPLE_PRIVATE_KEY: env.APPLE_PRIVATE_KEY!.replace(/\n/g, "\\n") };
    expect(await claims(await resolveAppleClientSecret(oneLine, T0), T0)).toMatchObject({ iss: "TEAM" });
  });

  test("falls back to the stored secret without a usable key", async () => {
    expect(await resolveAppleClientSecret({ ...env, APPLE_PRIVATE_KEY: undefined }, T0)).toBe("stored-secret");
    const log = spyOn(console, "error").mockImplementation(() => {});
    expect(await resolveAppleClientSecret({ ...env, APPLE_PRIVATE_KEY: "not a key" }, T0)).toBe("stored-secret");
    expect(JSON.stringify(log.mock.calls)).not.toContain("not a key");
    log.mockRestore();
  });

  test("Apple sign-in is on with either a key or a stored secret", () => {
    expect(appleSignInConfigured(env)).toBe(true);
    expect(appleSignInConfigured({ ...env, APPLE_CLIENT_SECRET: undefined })).toBe(true);
    expect(appleSignInConfigured({ APPLE_CLIENT_ID: "x", APPLE_CLIENT_SECRET: "y" })).toBe(true);
    expect(appleSignInConfigured({ APPLE_CLIENT_ID: "x" })).toBe(false);
    expect(appleSignInConfigured({})).toBe(false);
  });
});
