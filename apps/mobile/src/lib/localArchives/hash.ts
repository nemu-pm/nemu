import { sha256Digest } from "./sha256Digest";

export const LOCAL_ARCHIVE_HASH_BLOCK_BYTES = 1024 * 1024;

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * Blocked SHA-256: SHA-256 over the concatenation of the SHA-256 of every
 * 1 MiB block. Identical files give identical hashes on every device while only
 * one block is ever held in memory (the empty file hashes one empty block).
 * Blocks go through the platform digest (native on device); await each call.
 */
export class BlockedSha256 {
  private pending: Uint8Array[] = [];
  private pendingBytes = 0;
  private digests: Uint8Array[] = [];
  private bytes = 0;

  async update(chunk: Uint8Array): Promise<void> {
    this.bytes += chunk.length;
    let offset = 0;
    while (offset < chunk.length) {
      const take = Math.min(LOCAL_ARCHIVE_HASH_BLOCK_BYTES - this.pendingBytes, chunk.length - offset);
      this.pending.push(chunk.subarray(offset, offset + take));
      this.pendingBytes += take;
      offset += take;
      if (this.pendingBytes === LOCAL_ARCHIVE_HASH_BLOCK_BYTES) await this.flush();
    }
  }

  get byteLength(): number {
    return this.bytes;
  }

  private async flush(): Promise<void> {
    const block = new Uint8Array(this.pendingBytes);
    let at = 0;
    for (const part of this.pending) {
      block.set(part, at);
      at += part.length;
    }
    this.pending = [];
    this.pendingBytes = 0;
    this.digests.push(await sha256Digest(block));
  }

  async digestHex(): Promise<string> {
    if (this.pendingBytes > 0 || this.digests.length === 0) await this.flush();
    const all = new Uint8Array(this.digests.length * 32);
    this.digests.forEach((digest, i) => all.set(digest, i * 32));
    return hex(await sha256Digest(all));
  }
}

export function volumeIdForContentHash(contentHash: string): string {
  return `v-${contentHash.slice(0, 32)}`;
}
