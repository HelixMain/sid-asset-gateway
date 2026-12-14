import assert from "node:assert/strict";
import test from "node:test";
import { assertNoSecrets, buildManifestEntry, serializeManifest } from "../src/manifest.ts";
import type { AssetRef } from "../src/types.ts";

const REF: AssetRef = {
  assetId: "asset_test",
  assetClass: "encrypted_character_master",
  mapping: {
    assetId: "asset_test",
    plaintextHash: "a".repeat(64),
    mappingVersion: 1,
    locations: [
      {
        backend: "blossom",
        address: "b".repeat(64),
        uri: `https://blossom.example/${"b".repeat(64)}`,
        storedHash: "c".repeat(64),
        sizeBytes: 128,
      },
      {
        backend: "walrus",
        address: "blob-1",
        uri: "walrus://testnet/blob-1",
        storedHash: "d".repeat(64),
        sizeBytes: 128,
        expiresAt: 1_800_000_000,
      },
    ],
  },
  encryption: { algorithm: "AES-256-GCM", keyId: "gateway-key" },
  storage: { durationDays: 365, expiresAt: 1_799_000_000, renewalPolicy: "manual", redundant: true },
  contentType: "application/octet-stream",
  createdAt: 1_700_000_000,
};

test("manifest entry carries hashes, references and storage terms", () => {
  const entry = buildManifestEntry(REF);
  assert.equal(entry.kind, "sid.asset-gateway/entry");
  assert.equal(entry.plaintext_hash, `sha256:${"a".repeat(64)}`);
  assert.equal(entry.locations.length, 2);
  assert.equal(entry.encryption.key_id, "gateway-key");
  assert.equal(entry.storage.duration_days, 365);
  assert.equal(entry.storage.redundant, true);
  assert.equal(entry.locations[1]?.expires_at, 1_800_000_000);
  assert.equal("expires_at" in entry.locations[0]!, false);
});

test("secret-shaped field names are refused at any depth", () => {
  assert.throws(() => assertNoSecrets({ api_key: "x" }), /forbidden field/);
  assert.throws(() => assertNoSecrets({ nested: [{ private_key: "x" }] }), /forbidden field/);
  assert.throws(() => assertNoSecrets({ storage: { password: "x" } }), /forbidden field/);
  assert.throws(() => assertNoSecrets({ encryption: { key: "raw" } }), /forbidden field/);
});

test("PEM key material in a value is refused", () => {
  const pem = "-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n-----END PRIVATE KEY-----";
  assert.throws(() => assertNoSecrets({ note: pem }), /key material/);
});

test("benign fields pass", () => {
  assert.doesNotThrow(() =>
    assertNoSecrets({
      asset_id: "asset_test",
      encryption: { algorithm: "AES-256-GCM", key_id: "gateway-key" },
      locations: [{ backend: "walrus", uri: "walrus://testnet/blob-1" }],
    }),
  );
});

test("serialization is stable and re-checked for secrets", () => {
  const entry = buildManifestEntry(REF);
  assert.equal(serializeManifest([entry]), serializeManifest([entry]));
  const hostile = { ...entry, leak: { api_key: "k" } } as unknown as typeof entry;
  assert.throws(() => serializeManifest([hostile]), /forbidden field/);
});

test("a plain 'seed' is still refused; the documented samplerSeed exemption is narrow", () => {
  // Key-material seed whatever it is called.
  assert.throws(() => assertNoSecrets({ seed: "abc" }), /forbidden field/);
  assert.throws(() => assertNoSecrets({ seed_phrase: "abc" }), /forbidden field/);
  assert.throws(() => assertNoSecrets({ mnemonic: "abc" }), /forbidden field/);
  // A diffusion sampler knob is a documented, explicit exemption only.
  assert.throws(() => assertNoSecrets({ samplerSeed: 42 }), /forbidden field/);
  assert.doesNotThrow(() => assertNoSecrets({ samplerSeed: 42 }, "$", { allow: ["samplerSeed"] }));
  // The exemption does not cover string content in the same object.
  assert.throws(
    () =>
      assertNoSecrets(
        { samplerSeed: 42, note: "-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n" },
        "$",
        { allow: ["samplerSeed"] },
      ),
    /key material/,
  );
});
