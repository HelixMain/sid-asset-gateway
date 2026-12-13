import { sha256Hex } from "../crypto.ts";
import type { AssetBackend, BackendName, StoredBlob } from "../types.ts";

/**
 * Test double: an in-process backend implementing the same contract as the
 * Blossom and Walrus adapters. Used wherever live credentials are missing so
 * the gateway, mapping layer and manifest can be tested end to end.
 */
export class InMemoryBackend implements AssetBackend {
  private readonly blobs = new Map<string, Uint8Array>();
  private readonly expiries = new Map<string, number>();
  readonly name: BackendName;
  private readonly now: () => number;

  constructor(name: BackendName, now?: () => number) {
    this.name = name;
    this.now = now ?? (() => Math.floor(Date.now() / 1000));
  }

  private addressOf(bytes: Uint8Array): string {
    const hex = sha256Hex(bytes);
    // Walrus blob ids are 32-byte base64 strings; Blossom addresses are hex.
    return this.name === "walrus" ? Buffer.from(hex, "hex").toString("base64url") : hex;
  }

  uriFor(address: string): string {
    return `memory://${this.name}/${address}`;
  }

  async put(bytes: Uint8Array): Promise<StoredBlob> {
    const address = this.addressOf(bytes);
    this.blobs.set(address, bytes);
    return {
      backend: this.name,
      address,
      uri: this.uriFor(address),
      storedHash: sha256Hex(bytes),
      sizeBytes: bytes.length,
    };
  }

  async get(address: string): Promise<Uint8Array> {
    const bytes = this.blobs.get(address);
    if (!bytes) throw new Error(`${this.name}: blob not found: ${address}`);
    return bytes;
  }

  async renew(address: string, additionalEpochs: number): Promise<{ expiresAt: number }> {
    if (!this.blobs.has(address)) throw new Error(`${this.name}: blob not found: ${address}`);
    const base = this.expiries.get(address) ?? this.now();
    const expiresAt = base + additionalEpochs * 86400;
    this.expiries.set(address, expiresAt);
    return { expiresAt };
  }

  /** Simulate backend-side loss for recovery tests. */
  delete(address: string): void {
    this.blobs.delete(address);
    this.expiries.delete(address);
  }

  /** Overwrite stored bytes to simulate tampering. */
  corrupt(address: string, bytes: Uint8Array): void {
    this.blobs.set(address, bytes);
  }

  has(address: string): boolean {
    return this.blobs.has(address);
  }

  count(): number {
    return this.blobs.size;
  }
}
