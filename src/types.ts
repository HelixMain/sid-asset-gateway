/**
 * Core types for the SID asset gateway.
 *
 * Spec: SID-HANDOFF-2026-12-06.md §29 (Blossom), §30 (Walrus),
 * §33 (character asset manifest), Part XVI step 12.
 */

/** Asset classes routed to Blossom — media distribution and retrieval (§29). */
export type BlossomAssetClass =
  | "reference_sheet"
  | "public_avatar"
  | "audio"
  | "video"
  | "thumbnail"
  | "generated_media";

/** Asset classes routed to Walrus — durable archival (§30). */
export type WalrusAssetClass =
  | "encrypted_character_master"
  | "genome_snapshot"
  | "video_master"
  | "memory_backup"
  | "audit_record"
  | "large_asset_manifest";

export type AssetClass = BlossomAssetClass | WalrusAssetClass;

export type BackendName = "blossom" | "walrus";

/** Backend-neutral identifier of an asset inside the gateway. */
export type AssetId = string;

/** AES-256-GCM ciphertext envelope. The key itself never appears here. */
export interface EncryptedPayload {
  readonly algorithm: "AES-256-GCM";
  /** Base64 96-bit nonce. */
  readonly nonce: string;
  /** Base64 128-bit authentication tag. */
  readonly authTag: string;
  /** Base64 ciphertext. */
  readonly ciphertext: string;
}

/** A stored blob as seen by one backend, after upload. */
export interface StoredBlob {
  readonly backend: BackendName;
  /** Backend-native address: Blossom sha256 hex, Walrus blob id. */
  readonly address: string;
  /** Resolvable URI for this location, e.g. `https://server/<sha256>`. */
  readonly uri: string;
  /** sha256 of the exact bytes stored on that backend (hex). */
  readonly storedHash: string;
  readonly sizeBytes: number;
  /** Storage expiry in epoch seconds, when the backend reports one. */
  readonly expiresAt?: number;
}

/** Backend capability contract. Both real adapters and test doubles implement it. */
export interface AssetBackend {
  readonly name: BackendName;
  /** Encrypt-agnostic upload: the caller passes bytes already encrypted. */
  put(bytes: Uint8Array): Promise<StoredBlob>;
  get(address: string): Promise<Uint8Array>;
  /** Renew storage ahead of expiry. Returns the new expiry when supported. */
  renew?(address: string, additionalEpochs: number): Promise<{ expiresAt: number }>;
}

/** Storage duration, renewal and recovery terms carried with every reference (§30). */
export interface StorageTerms {
  /** Requested storage duration in days. */
  readonly durationDays: number;
  /** Absolute expiry, epoch seconds. */
  readonly expiresAt: number;
  readonly renewalPolicy: "manual" | "auto";
  /** Whether an encrypted copy exists on a second backend for recovery. */
  readonly redundant: boolean;
}

/** The addressing mapping record: one logical asset, both addressing systems (§30). */
export interface AddressMapping {
  readonly assetId: AssetId;
  readonly plaintextHash: string;
  readonly mappingVersion: 1;
  readonly locations: readonly StoredBlob[];
}

/** What `store()` returns: mapping + hashes + storage terms, never key material. */
export interface AssetRef {
  readonly assetId: AssetId;
  readonly assetClass: AssetClass;
  readonly mapping: AddressMapping;
  readonly encryption: {
    readonly algorithm: "AES-256-GCM";
    /** Key reference only. The key lives in the key provider, never here. */
    readonly keyId: string;
  };
  readonly storage: StorageTerms;
  readonly contentType: string;
  readonly createdAt: number;
}

/** Minimal key lookup. Implementations read from an OS/vault-backed store. */
export interface KeyProvider {
  /** Returns 32 raw bytes for `keyId`. Must never log or persist the value. */
  getKey(keyId: string): Promise<Uint8Array>;
}
