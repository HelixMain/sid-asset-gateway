import { sha256Hex } from "../crypto.ts";
import type { AssetBackend, StoredBlob } from "../types.ts";

/**
 * Walrus adapter — durable, distributed archival (§30).
 *
 * Protocol shape: `PUT {publisher}/v1/blobs?epochs=N` with the raw bytes,
 * `GET {aggregator}/v1/{blobId}` for retrieval; the blob id is Walrus's own
 * opaque address, distinct from Blossom's content hash (§30 mapping layer).
 *
 * Endpoints probed 2026-12-08 (read-only): the testnet publisher answers
 * OPTIONS on `/v1/blobs?epochs=1` with `Allow: PUT`; the aggregator serves
 * `/v1/{blobId}` with `Accept-Ranges: bytes`. No live upload has been
 * performed from this repo.
 */
export interface WalrusConfig {
  /** Base URL of a Walrus publisher, e.g. `https://publisher.walrus-testnet.walrus.space`. */
  readonly publisher: string;
  /** Base URL of a Walrus aggregator, e.g. `https://aggregator.walrus-testnet.walrus.space`. */
  readonly aggregator: string;
  /** Network label used in mapping URIs, e.g. `testnet`. */
  readonly network?: string;
  /** Storage epochs requested per upload. */
  readonly epochs?: number;
  readonly fetchImpl?: typeof fetch;
}

function pickBlobId(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const record = data as Record<string, unknown>;
  for (const key of ["blobId", "blob_id"]) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  for (const nestedKey of ["newlyEncoded", "alreadyStored", "alreadyEncoded"]) {
    const nested = record[nestedKey];
    const nestedId = pickBlobId(nested);
    if (nestedId) return nestedId;
  }
  return undefined;
}

export class WalrusBackend implements AssetBackend {
  readonly name = "walrus" as const;
  private readonly publisher: string;
  private readonly aggregator: string;
  private readonly network: string;
  private readonly epochs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: WalrusConfig) {
    this.publisher = config.publisher.replace(/\/+$/, "");
    this.aggregator = config.aggregator.replace(/\/+$/, "");
    this.network = config.network ?? "unknown";
    this.epochs = config.epochs ?? 1;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  uriFor(address: string): string {
    return `walrus://${this.network}/${address}`;
  }

  async put(bytes: Uint8Array): Promise<StoredBlob> {
    const response = await this.fetchImpl(`${this.publisher}/v1/blobs?epochs=${this.epochs}`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: bytes as unknown as BodyInit,
    });
    if (!response.ok) throw new Error(`walrus upload failed: HTTP ${response.status}`);

    const blobId = pickBlobId(await response.json());
    if (!blobId) throw new Error("walrus upload response contained no blob id");

    return {
      backend: this.name,
      address: blobId,
      uri: this.uriFor(blobId),
      storedHash: sha256Hex(bytes),
      sizeBytes: bytes.length,
    };
  }

  async get(address: string): Promise<Uint8Array> {
    const response = await this.fetchImpl(`${this.aggregator}/v1/${address}`);
    if (!response.ok) throw new Error(`walrus fetch failed: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }

  // No `renew`: the epoch-extension endpoint has not been verified against a
  // live network, so the gateway reports this location as non-renewable and
  // renewal happens by re-uploading before expiry (see docs/STORAGE.md).
}
