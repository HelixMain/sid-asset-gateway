import { sha256Hex } from "../crypto.ts";
import type { AssetBackend, StoredBlob } from "../types.ts";

/**
 * Blossom adapter — media distribution and retrieval (§29).
 *
 * Protocol shape follows the public Blossom server API: `POST /upload` with a
 * multipart file, `GET /{sha256}` for retrieval, content addressed by the
 * sha256 hex of the stored bytes.
 *
 * Endpoints probed 2026-12-08 (read-only): `blossom.band/upload` answers
 * OPTIONS with GET/HEAD/POST/PUT/DELETE and an `x-sha-256` request header.
 * No live upload has been performed from this repo.
 */
export interface BlossomConfig {
  /** Base URL of a Blossom server, e.g. `https://blossom.band`. */
  readonly server: string;
  readonly fetchImpl?: typeof fetch;
}

export class BlossomBackend implements AssetBackend {
  readonly name = "blossom" as const;
  private readonly server: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: BlossomConfig) {
    this.server = config.server.replace(/\/+$/, "");
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  uriFor(address: string): string {
    return `${this.server}/${address}`;
  }

  async put(bytes: Uint8Array): Promise<StoredBlob> {
    const localHash = sha256Hex(bytes);
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }), "asset.bin");
    const response = await this.fetchImpl(`${this.server}/upload`, {
      method: "POST",
      body: form,
      headers: { "x-sha-256": localHash },
    });
    if (!response.ok) throw new Error(`blossom upload failed: HTTP ${response.status}`);

    const data: unknown = await response.json();
    const entry = Array.isArray(data) ? data[0] : data;
    const remoteHash =
      typeof entry === "object" && entry !== null && "sha256" in entry
        ? String((entry as { sha256: unknown }).sha256)
        : undefined;
    if (!remoteHash) throw new Error("blossom upload response contained no sha256");
    if (remoteHash.toLowerCase() !== localHash) {
      throw new Error("blossom returned a hash that does not match the uploaded bytes");
    }

    return {
      backend: this.name,
      address: localHash,
      uri: this.uriFor(localHash),
      storedHash: localHash,
      sizeBytes: bytes.length,
    };
  }

  async get(address: string): Promise<Uint8Array> {
    const response = await this.fetchImpl(this.uriFor(address));
    if (!response.ok) throw new Error(`blossom fetch failed: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }

  // No `renew`: Blossom servers hold content-addressed blobs with no protocol
  // expiry. The gateway reports this location as non-renewable.
}
