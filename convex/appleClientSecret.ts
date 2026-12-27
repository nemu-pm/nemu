import { importPKCS8, SignJWT } from "jose";

/**
 * The Sign in with Apple client secret: a JWT signed with the team's private
 * key that Apple accepts for at most six months. A stored one fails every
 * Apple sign-in with `invalid_code` the day it expires, so the backend signs
 * its own whenever the private key is configured. APPLE_CLIENT_SECRET is the
 * fallback for deployments that hold only a pre-signed secret.
 * https://developer.apple.com/documentation/accountorganizationaldatasharing/creating-a-client-secret
 */
export type AppleSigningEnv = {
  APPLE_TEAM_ID?: string;
  APPLE_KEY_ID?: string;
  APPLE_CLIENT_ID?: string;
  /** PKCS#8 PEM; line breaks may be written as `\n`. */
  APPLE_PRIVATE_KEY?: string;
  APPLE_CLIENT_SECRET?: string;
};

const SECRET_TTL_SECONDS = 24 * 60 * 60;
/** Never hand out a secret this close to its expiry. */
const RENEW_BEFORE_SECONDS = 60 * 60;

export function canSignAppleClientSecret(env: AppleSigningEnv): boolean {
  return Boolean(
    env.APPLE_TEAM_ID && env.APPLE_KEY_ID && env.APPLE_CLIENT_ID && env.APPLE_PRIVATE_KEY,
  );
}

export function appleSignInConfigured(env: AppleSigningEnv): boolean {
  return Boolean(
    env.APPLE_CLIENT_ID && (env.APPLE_CLIENT_SECRET || canSignAppleClientSecret(env)),
  );
}

let cached: { secret: string; expiresAt: number; signedFor: string } | null = null;

export async function resolveAppleClientSecret(
  env: AppleSigningEnv,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<string | undefined> {
  if (!canSignAppleClientSecret(env)) return env.APPLE_CLIENT_SECRET;
  const signedFor = [
    env.APPLE_TEAM_ID,
    env.APPLE_KEY_ID,
    env.APPLE_CLIENT_ID,
    env.APPLE_PRIVATE_KEY,
  ].join("|");
  if (cached?.signedFor === signedFor && cached.expiresAt - nowSeconds > RENEW_BEFORE_SECONDS) {
    return cached.secret;
  }
  try {
    const key = await importPKCS8(env.APPLE_PRIVATE_KEY!.replace(/\\n/g, "\n"), "ES256");
    const expiresAt = nowSeconds + SECRET_TTL_SECONDS;
    const secret = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: env.APPLE_KEY_ID! })
      .setIssuer(env.APPLE_TEAM_ID!)
      .setIssuedAt(nowSeconds)
      .setExpirationTime(expiresAt)
      .setAudience("https://appleid.apple.com")
      .setSubject(env.APPLE_CLIENT_ID!)
      .sign(key);
    cached = { secret, expiresAt, signedFor };
    return secret;
  } catch {
    // The error could quote the key; name the cause only.
    console.error("[auth] Could not sign the Apple client secret; check APPLE_PRIVATE_KEY.");
    return env.APPLE_CLIENT_SECRET;
  }
}

/** Reads each variable by name: Convex exposes `process.env` per key. */
export function appleSigningEnv(): AppleSigningEnv {
  return {
    APPLE_TEAM_ID: process.env.APPLE_TEAM_ID,
    APPLE_KEY_ID: process.env.APPLE_KEY_ID,
    APPLE_CLIENT_ID: process.env.APPLE_CLIENT_ID,
    APPLE_PRIVATE_KEY: process.env.APPLE_PRIVATE_KEY,
    APPLE_CLIENT_SECRET: process.env.APPLE_CLIENT_SECRET,
  };
}
