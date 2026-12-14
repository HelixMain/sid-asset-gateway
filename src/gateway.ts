import type { AuditLog } from "./audit.ts";
import { randomUUID } from "node:crypto";
import { bytesToEnvelope, decrypt, encrypt, envelopeToBytes, sha256Hex } from "./crypto.ts";
import { buildMapping, locationFor, routeFor } from "./mapping.ts";
import { buildManifestEntry } from "./manifest.ts";
import type {
  AssetBackend,
  AssetClass,
  AssetId,
  AssetRef,
  BackendName,
  KeyProvider,
  StoredBlob,
} from "./types.ts";

/**
 * One interface over both backends (§29/§30): encrypt before upload,
 * store through the routed backend (plus redundancy when configured),
 * retrieve with hash verification, and keep an explicit mapping between the
 * two addressing systems.
 */

export interface GatewayConfig {
  readonly backends: readonly AssetBackend[];
  readonly keyProvider: KeyProvider;
  /** Reference name of the key held by the provider; never the key itself. */
  readonly keyId: string;
  /** Clock in epoch seconds; injectable for tests. */
  readonly now?: () => number;
  readonly defaultDurationDays?: number;
  /** Store the ciphertext on every configured backend (default true). */
  readonly redundant?: boolean;
  /** Append-only decision log; a refused keyId is recorded before it throws. */
  readonly audit?: AuditLog;
}

export interface StoreInput {
  readonly assetClass: AssetClass;
  readonly plaintext: Uint8Array;
  readonly contentType?: string;
  readonly durationDays?: number;
}

export interface StoreResult {
  readonly ref: AssetRef;
  /** The manifest entry that goes into the SID-associated asset manifest. */
  readonly manifest: ReturnType<typeof buildManifestEntry>;
}

export interface RetrieveResult {
  readonly plaintext: Uint8Array;
  readonly source: BackendName;
  readonly ciphertextHash: string;
  readonly plaintextHash: string;
  readonly verified: true;
}

export interface RenewResult {
  readonly ref: AssetRef;
  readonly renewed: readonly BackendName[];
  readonly skipped: readonly BackendName[];
}

export class GatewayError extends Error {}

/** Reference schemes a key identifier may use. A value never does. */
const KEY_REF_SCHEMES = ["vault:", "env:", "kms:", "file:"] as const;
/** Prefixes that announce a literal credential, not a name for one. */
const LITERAL_CREDENTIAL_PREFIXES = ["sk-", "pk-", "ghp_", "glpat-", "xoxb-", "xoxp-", "AKIA", "Bearer "];
const REFERENCE_SHAPE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;

/**
 * A `keyId` names a key; it never is one. Refuse a literal value by name (the
 * field, not the value — a value must never be echoed into an error or a log).
 */
export function assertKeyReference(keyId: string, audit?: AuditLog | null): void {
  if (typeof keyId !== "string" || keyId.length === 0) {
    throw new GatewayError("gateway keyId must be a non-empty reference such as 'vault:<path>'");
  }
  if (/\s/.test(keyId)) {
    throw new GatewayError("gateway keyId must be a single reference token, not a key value");
  }
  if (!REFERENCE_SHAPE.test(keyId)) {
    throw new GatewayError(
      "gateway keyId must be a reference (letters, digits, '.', '_', ':', '/', '-'; max 200)",
    );
  }
  const scheme = KEY_REF_SCHEMES.find((prefix) => keyId.startsWith(prefix));
  if (!scheme) {
    for (const prefix of LITERAL_CREDENTIAL_PREFIXES) {
      if (keyId.startsWith(prefix)) {
        throw new GatewayError(
          "gateway keyId looks like a literal credential; pass a reference such as 'vault:<path>'",
        );
      }
    }
    // A 32-byte key is 64 hex or ~44 base64 characters: a value, not a name.
    if (/^[0-9a-fA-F]{64}$/.test(keyId) || /^[A-Za-z0-9+/_-]{43,44}={0,2}$/.test(keyId)) {
      throw new GatewayError(
        "gateway keyId looks like raw key material; pass a reference such as 'vault:<path>'",
      );
    }
  }
}

export class AssetGateway {
  private readonly backends: readonly AssetBackend[];
  private readonly keyProvider: KeyProvider;
  private readonly keyId: string;
  private readonly now: () => number;
  private readonly defaultDurationDays: number;
  private readonly redundant: boolean;

  constructor(config: GatewayConfig) {
    if (config.backends.length === 0) throw new GatewayError("at least one backend is required");
    try {
      assertKeyReference(config.keyId, config.audit ?? null);
    } catch (error) {
      if (config.audit) {
        config.audit.append({
          decision: "refuse",
          code: "key-ref.refused",
          surface: "AssetGateway.constructor",
          actor: null,
          sid: null,
          tenant: null,
          note: error instanceof GatewayError ? error.message : "keyId refused",
        });
      }
      throw error;
    }
    this.backends = config.backends;
    this.keyProvider = config.keyProvider;
    this.keyId = config.keyId;
    this.now = config.now ?? (() => Math.floor(Date.now() / 1000));
    this.defaultDurationDays = config.defaultDurationDays ?? 365;
    this.redundant = config.redundant ?? true;
  }

  private backendNamed(name: BackendName): AssetBackend {
    const backend = this.backends.find((b) => b.name === name);
    if (!backend) throw new GatewayError(`backend not configured: ${name}`);
    return backend;
  }

  /**
   * Encrypt, then upload. Plaintext never leaves this method: backends only
   * ever receive the AES-256-GCM envelope.
   */
  async store(input: StoreInput): Promise<StoreResult> {
    const primary = routeFor(input.assetClass);
    this.backendNamed(primary);

    const key = await this.keyProvider.getKey(this.keyId);
    const plaintextHash = sha256Hex(input.plaintext);
    const envelope = encrypt(input.plaintext, key);
    const envelopeBytes = envelopeToBytes(envelope);
    const envelopeHash = sha256Hex(envelopeBytes);

    const targets: AssetBackend[] = this.redundant ? [...this.backends] : [this.backendNamed(primary)];
    // Canonical location order (blossom before walrus) regardless of route;
    // retrieve() re-orders by route/preference when reading.
    targets.sort((a, b) => a.name.localeCompare(b.name));

    const locations: StoredBlob[] = [];
    for (const backend of targets) {
      const stored = await backend.put(envelopeBytes);
      if (stored.storedHash !== envelopeHash) {
        throw new GatewayError(`${backend.name}: stored hash does not match the uploaded envelope`);
      }
      locations.push(stored);
    }

    const now = this.now();
    const durationDays = input.durationDays ?? this.defaultDurationDays;
    const assetId: AssetId = `asset_${randomUUID()}`;
    const mapping = buildMapping(assetId, plaintextHash, locations);

    const ref: AssetRef = {
      assetId,
      assetClass: input.assetClass,
      mapping,
      encryption: { algorithm: "AES-256-GCM", keyId: this.keyId },
      storage: {
        durationDays,
        expiresAt: now + durationDays * 86400,
        renewalPolicy: "manual",
        redundant: locations.length > 1,
      },
      contentType: input.contentType ?? "application/octet-stream",
      createdAt: now,
    };

    // Throws if any forbidden field or key material would enter the manifest.
    const manifest = buildManifestEntry(ref);
    return { ref, manifest };
  }

  /**
   * Fetch, verify the stored ciphertext hash, decrypt, verify the plaintext
   * hash. Falls back to the next location when the first backend fails
   * (recovery path).
   */
  async retrieve(ref: AssetRef, options?: { from?: BackendName }): Promise<RetrieveResult> {
    const ordered = this.orderLocations(ref, options?.from);
    const failures: string[] = [];

    for (const location of ordered) {
      try {
        const backend = this.backendNamed(location.backend);
        const bytes = await backend.get(location.address);

        const actualStoredHash = sha256Hex(bytes);
        if (actualStoredHash !== location.storedHash) {
          throw new GatewayError(`${location.backend}: stored hash mismatch`);
        }

        const key = await this.keyProvider.getKey(this.keyId);
        const plaintext = decrypt(bytesToEnvelope(bytes), key);
        const plaintextHash = sha256Hex(plaintext);
        if (plaintextHash !== ref.mapping.plaintextHash) {
          throw new GatewayError(`${location.backend}: plaintext hash mismatch`);
        }

        return {
          plaintext,
          source: location.backend,
          ciphertextHash: location.storedHash,
          plaintextHash,
          verified: true,
        };
      } catch (error) {
        failures.push(`${location.backend}: ${(error as Error).message}`);
      }
    }

    throw new GatewayError(`retrieval failed on every location — ${failures.join("; ")}`);
  }

  /** Re-fetch each location and check its stored hash without decrypting. */
  async verify(ref: AssetRef): Promise<ReadonlyArray<{ backend: BackendName; ok: boolean; error?: string }>> {
    const results: Array<{ backend: BackendName; ok: boolean; error?: string }> = [];
    for (const location of ref.mapping.locations) {
      try {
        const backend = this.backendNamed(location.backend);
        const bytes = await backend.get(location.address);
        const ok = sha256Hex(bytes) === location.storedHash;
        results.push(
          ok
            ? { backend: location.backend, ok }
            : { backend: location.backend, ok, error: "stored hash mismatch" },
        );
      } catch (error) {
        results.push({ backend: location.backend, ok: false, error: (error as Error).message });
      }
    }
    return results;
  }

  /**
   * Extend storage on every backend that supports renewal. Locations without a
   * renewal protocol (Blossom's content-addressed servers, unverified Walrus
   * epoch extension) are reported as skipped, never silently renewed.
   */
  async renew(ref: AssetRef, additionalDays?: number): Promise<RenewResult> {
    const days = additionalDays ?? ref.storage.durationDays;
    const renewed: BackendName[] = [];
    const skipped: BackendName[] = [];
    const expiries: number[] = [];

    for (const location of ref.mapping.locations) {
      const backend = this.backendNamed(location.backend);
      if (typeof backend.renew !== "function") {
        skipped.push(location.backend);
        expiries.push(location.expiresAt ?? ref.storage.expiresAt);
        continue;
      }
      const result = await backend.renew(location.address, days);
      renewed.push(location.backend);
      expiries.push(result.expiresAt);
    }

    const updated: AssetRef = {
      ...ref,
      storage: { ...ref.storage, expiresAt: Math.min(...expiries) },
    };
    return { ref: updated, renewed, skipped };
  }

  /** Manifest entry for a ref — the block embedded in the §33 manifest. */
  manifestFor(ref: AssetRef): ReturnType<typeof buildManifestEntry> {
    return buildManifestEntry(ref);
  }

  private orderLocations(ref: AssetRef, from?: BackendName): StoredBlob[] {
    const locations = [...ref.mapping.locations];
    if (from) {
      const preferred = locationFor(ref.mapping, from);
      if (!preferred) throw new GatewayError(`asset is not stored on ${from}`);
      return [preferred, ...locations.filter((l) => l.backend !== from)];
    }
    const primary = routeFor(ref.assetClass);
    const primaryLocation = locationFor(ref.mapping, primary);
    if (primaryLocation) {
      return [primaryLocation, ...locations.filter((l) => l.backend !== primary)];
    }
    return locations;
  }
}
