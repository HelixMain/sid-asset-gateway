import type { AssetRef } from "./types.ts";

/**
 * Gateway contribution to the SID-associated asset manifest (§29: "Store
 * content hashes and asset references in the SID-associated asset manifest").
 * The full §33 character asset manifest is built by sid-character-engine; this
 * module emits the asset-reference block that manifest embeds.
 *
 * Rule: no secrets. Only hashes, addresses, key *references* and storage terms.
 */

export interface ManifestLocation {
  readonly backend: string;
  readonly uri: string;
  readonly stored_hash: string;
  readonly size_bytes: number;
  readonly expires_at?: number;
}

export interface AssetManifestEntry {
  readonly kind: "sid.asset-gateway/entry";
  readonly version: 1;
  readonly asset_id: string;
  readonly asset_class: string;
  readonly plaintext_hash: string;
  readonly locations: readonly ManifestLocation[];
  readonly encryption: { readonly algorithm: string; readonly key_id: string };
  readonly storage: {
    readonly duration_days: number;
    readonly expires_at: number;
    readonly renewal_policy: string;
    readonly redundant: boolean;
  };
  readonly content_type: string;
  readonly created_at: number;
}

/** Field names that must never appear anywhere in a manifest entry. */
const FORBIDDEN_FIELD = /(secret|password|passphrase|token|api[_-]?key|private[_-]?key|credential|mnemonic|seed|\bkey\b)/i;

export function buildManifestEntry(ref: AssetRef): AssetManifestEntry {
  const entry: AssetManifestEntry = {
    kind: "sid.asset-gateway/entry",
    version: 1,
    asset_id: ref.assetId,
    asset_class: ref.assetClass,
    plaintext_hash: `sha256:${ref.mapping.plaintextHash}`,
    locations: ref.mapping.locations.map((location) => ({
      backend: location.backend,
      uri: location.uri,
      stored_hash: `sha256:${location.storedHash}`,
      size_bytes: location.sizeBytes,
      ...(location.expiresAt !== undefined ? { expires_at: location.expiresAt } : {}),
    })),
    encryption: { algorithm: ref.encryption.algorithm, key_id: ref.encryption.keyId },
    storage: {
      duration_days: ref.storage.durationDays,
      expires_at: ref.storage.expiresAt,
      renewal_policy: ref.storage.renewalPolicy,
      redundant: ref.storage.redundant,
    },
    content_type: ref.contentType,
    created_at: ref.createdAt,
  };
  assertNoSecrets(entry);
  return entry;
}

/**
 * Deep check: no forbidden field names, no PEM key blocks, anywhere.
 *
 * `opts.allow` names documented non-secret fields that would otherwise trip the
 * broad `/seed/` rule — today only `samplerSeed`, a diffusion sampler knob.
 * It never exempts string content: PEM blocks are still refused inside allowed
 * fields.
 */
export function assertNoSecrets(
  value: unknown,
  path = "$",
  opts: { allow?: readonly string[] } = {},
): void {
  const allow = opts.allow ?? [];
  if (typeof value === "string") {
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(value)) {
      throw new Error(`manifest contains key material at ${path}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoSecrets(item, `${path}[${index}]`, opts));
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      if (!allow.includes(key) && FORBIDDEN_FIELD.test(key)) {
        throw new Error(`manifest contains forbidden field ${path}.${key}`);
      }
      assertNoSecrets(child, `${path}.${key}`, opts);
    }
  }
}

/** Canonical JSON serialization of a manifest entry. */
export function serializeManifest(entries: readonly AssetManifestEntry[]): string {
  for (const entry of entries) assertNoSecrets(entry);
  return `${JSON.stringify(entries, null, 2)}\n`;
}
