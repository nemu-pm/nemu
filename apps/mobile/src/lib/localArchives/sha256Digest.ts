import { sha256 } from "@nemu/core";

/** SHA-256 through Web Crypto where the runtime has it (Bun, browsers), else core's pure-JS digest. */
export const sha256Digest: (bytes: Uint8Array<ArrayBuffer>) => Promise<Uint8Array> = sha256;
