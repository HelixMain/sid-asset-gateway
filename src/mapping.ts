import type { AssetClass, AssetId, BackendName, AddressMapping, StoredBlob } from "./types.ts";

/**
 * The explicit addressing mapping layer (§30: "Blossom and Walrus use
 * different addressing systems. Implement an explicit mapping layer.").
 *
 * Blossom addresses content by sha256 hex of the stored bytes; Walrus uses an
 * opaque blob id. One logical AssetId maps to both, and the record is what the
 * SID-associated asset manifest stores (§29).
 */

/** Which backend owns each asset class (§29 vs §30). */
export const CLASS_ROUTE: Record<AssetClass, BackendName> = {
  reference_sheet: "blossom",
  public_avatar: "blossom",
  audio: "blossom",
  video: "blossom",
  thumbnail: "blossom",
  generated_media: "blossom",
  encrypted_character_master: "walrus",
  genome_snapshot: "walrus",
  video_master: "walrus",
  memory_backup: "walrus",
  audit_record: "walrus",
  large_asset_manifest: "walrus",
};

export function routeFor(assetClass: AssetClass): BackendName {
  const backend = CLASS_ROUTE[assetClass];
  if (!backend) throw new Error(`unknown asset class: ${assetClass}`);
  return backend;
}

/** Build the mapping record for one asset across all of its locations. */
export function buildMapping(assetId: AssetId, plaintextHash: string, locations: readonly StoredBlob[]): AddressMapping {
  if (locations.length === 0) throw new Error("mapping requires at least one location");
  const seen = new Set(locations.map((l) => `${l.backend}:${l.address}`));
  if (seen.size !== locations.length) throw new Error("duplicate location in mapping");
  return { assetId, plaintextHash, mappingVersion: 1, locations: [...locations] };
}

/** The location on a specific backend, or undefined when not stored there. */
export function locationFor(mapping: AddressMapping, backend: BackendName): StoredBlob | undefined {
  return mapping.locations.find((l) => l.backend === backend);
}

/**
 * Parse a stored URI back to backend + native address.
 * Recognised forms: `https://<blossom-server>/<sha256>`,
 * `walrus://<network>/<blobId>`, `memory://<backend>/<address>`.
 */
export function parseAssetUri(uri: string): { backend: BackendName; address: string } {
  const walrus = /^walrus:\/\/[^/]+\/(.+)$/.exec(uri);
  if (walrus?.[1]) return { backend: "walrus", address: walrus[1] };

  const memory = /^memory:\/\/(blossom|walrus)\/(.+)$/.exec(uri);
  if (memory?.[1] && memory[2]) return { backend: memory[1] as BackendName, address: memory[2] };

  const http = /^https?:\/\/[^/]+\/(.+)$/.exec(uri);
  if (http?.[1]) return { backend: "blossom", address: http[1] };

  throw new Error(`unrecognised asset uri: ${uri}`);
}
