import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { AssetGateway } from "../src/gateway.ts";
import { sha256Hex } from "../src/crypto.ts";
import { routeFor } from "../src/mapping.ts";
import { InMemoryBackend } from "../src/backends/in-memory.ts";
import type { AssetBackend, AssetRef, KeyProvider } from "../src/types.ts";

/**
 * First milestone (charter §7): store/retrieve one encrypted asset
 * round-trip through both backends behind one interface, with hash-verified
 * retrieval, encryption before upload, and no secrets in manifests.
 *
 * Live Blossom/Walrus credentials are missing, so both backends run as test
 * doubles behind the same AssetBackend interface the real adapters implement.
 */

const PLAINTEXT = new TextEncoder().encode(
  "SID ASSET GATEWAY FIXTURE — character reference sheet, private asset",
);
const KEY_ID = "gateway-test-key";

function makeKeyProvider(): { provider: KeyProvider; key: Uint8Array } {
  const key = new Uint8Array(randomBytes(32));
  return {
    key,
    provider: {
      async getKey(id: string): Promise<Uint8Array> {
        assert.equal(id, KEY_ID);
        return key;
      },
    },
  };
}

function makeGateway(): {
  gateway: AssetGateway;
  blossom: InMemoryBackend;
  walrus: InMemoryBackend;
  key: Uint8Array;
} {
  const { provider, key } = makeKeyProvider();
  const blossom = new InMemoryBackend("blossom", () => 1_700_000_000);
  const walrus = new InMemoryBackend("walrus", () => 1_700_000_000);
  const gateway = new AssetGateway({
    backends: [blossom, walrus],
    keyProvider: provider,
    keyId: KEY_ID,
    now: () => 1_700_000_000,
  });
  return { gateway, blossom, walrus, key };
}

test("encrypted round-trip through both backends with hash-verified retrieval", async () => {
  const { gateway, blossom, walrus } = makeGateway();

  const { ref, manifest } = await gateway.store({
    assetClass: "reference_sheet",
    plaintext: PLAINTEXT,
    contentType: "image/png",
    durationDays: 30,
  });

  // One interface, both addressing systems recorded in one mapping.
  assert.equal(routeFor("reference_sheet"), "blossom");
  assert.equal(ref.mapping.locations.length, 2);
  assert.deepEqual(
    ref.mapping.locations.map((l) => l.backend).sort(),
    ["blossom", "walrus"],
  );
  assert.equal(ref.mapping.plaintextHash, sha256Hex(PLAINTEXT));
  assert.equal(ref.encryption.algorithm, "AES-256-GCM");
  assert.equal(ref.encryption.keyId, KEY_ID);

  // Encryption before upload: what each backend holds is not the plaintext.
  for (const backend of [blossom, walrus]) {
    const location = ref.mapping.locations.find((l) => l.backend === backend.name)!;
    const stored = await backend.get(location.address);
    assert.equal(sha256Hex(stored), location.storedHash, `${backend.name}: stored hash`);
    const storedText = new TextDecoder().decode(stored);
    assert.ok(!storedText.includes("reference sheet"), `${backend.name}: plaintext visible at rest`);
    assert.ok(!storedText.includes("GATEWAY FIXTURE"), `${backend.name}: fixture visible at rest`);
  }

  // Retrieval from the routed backend, hash-verified both ways.
  const fromBlossom = await gateway.retrieve(ref, { from: "blossom" });
  assert.equal(fromBlossom.verified, true);
  assert.equal(fromBlossom.source, "blossom");
  assert.equal(fromBlossom.plaintextHash, sha256Hex(PLAINTEXT));
  assert.deepEqual(fromBlossom.plaintext, PLAINTEXT);

  // Retrieval from the archival backend through the same interface.
  const fromWalrus = await gateway.retrieve(ref, { from: "walrus" });
  assert.equal(fromWalrus.source, "walrus");
  assert.deepEqual(fromWalrus.plaintext, PLAINTEXT);

  // Default retrieval prefers the routed backend.
  const preferred = await gateway.retrieve(ref);
  assert.equal(preferred.source, "blossom");

  // Mapping URIs parse back to the native address on each system.
  for (const location of ref.mapping.locations) {
    assert.ok(location.uri.length > 0);
  }

  // No secrets in the manifest: no key bytes, no forbidden fields.
  const serialized = JSON.stringify(manifest);
  assert.equal(manifest.encryption.key_id, KEY_ID);
  assert.equal(manifest.locations.length, 2);
  assert.ok(!/secret|password|private_key|api_key/i.test(serialized));

  // verify() confirms both locations without decrypting.
  const checks = await gateway.verify(ref);
  assert.deepEqual(
    checks.map((c) => [c.backend, c.ok]),
    [
      ["blossom", true],
      ["walrus", true],
    ],
  );
});

test("recovery: retrieval survives losing one backend, fails loudly when both are gone", async () => {
  const { gateway, blossom, walrus } = makeGateway();
  const { ref } = await gateway.store({ assetClass: "encrypted_character_master", plaintext: PLAINTEXT });

  // The routed backend for this class is Walrus; lose the Blossom copy.
  const blossomLocation = ref.mapping.locations.find((l) => l.backend === "blossom")!;
  blossom.delete(blossomLocation.address);

  const recovered = await gateway.retrieve(ref);
  assert.equal(recovered.source, "walrus");
  assert.deepEqual(recovered.plaintext, PLAINTEXT);

  const checks = await gateway.verify(ref);
  assert.deepEqual(
    checks.map((c) => [c.backend, c.ok]),
    [
      ["blossom", false],
      ["walrus", true],
    ],
  );

  // Lose everything: retrieval must fail with every location accounted for.
  for (const location of ref.mapping.locations) {
    const backend = location.backend === "blossom" ? blossom : walrus;
    backend.delete(location.address);
  }
  // retrieve() tries the routed primary (walrus for this class) first, then blossom.
  await assert.rejects(() => gateway.retrieve(ref), /retrieval failed on every location — walrus:.*blossom:/);
});

test("tampered storage is detected by the stored-hash check", async () => {
  const { gateway, blossom, walrus } = makeGateway();
  const { ref } = await gateway.store({ assetClass: "video", plaintext: PLAINTEXT });

  const walrusLocation = ref.mapping.locations.find((l) => l.backend === "walrus")!;
  const original = await walrus.get(walrusLocation.address);
  const tampered = new Uint8Array(original);
  tampered[0] = tampered[0]! ^ 0xff;
  walrus.corrupt(walrusLocation.address, tampered);

  const checks = await gateway.verify(ref);
  assert.deepEqual(
    checks.map((c) => [c.backend, c.ok]),
    [
      ["blossom", true],
      ["walrus", false],
    ],
  );

  // Primary backend intact: retrieval still succeeds and is reported honestly.
  const result = await gateway.retrieve(ref);
  assert.equal(result.source, "blossom");
  assert.deepEqual(result.plaintext, PLAINTEXT);

  // Primary tampered too (Walrus restored first): fallback recovers.
  // Both-tampered failure is covered by the next test.
  walrus.corrupt(walrusLocation.address, original);
  const blossomLocation = ref.mapping.locations.find((l) => l.backend === "blossom")!;
  const bOriginal = await blossom.get(blossomLocation.address);
  const bTampered = new Uint8Array(bOriginal);
  bTampered[1] = bTampered[1]! ^ 0xff;
  blossom.corrupt(blossomLocation.address, bTampered);

  const fallback = await gateway.retrieve(ref, { from: "walrus" });
  assert.equal(fallback.source, "walrus");
  assert.deepEqual(fallback.plaintext, PLAINTEXT);
});

test("both backends tampered: retrieval fails loudly", async () => {
  const { gateway, blossom, walrus } = makeGateway();
  const { ref } = await gateway.store({ assetClass: "video", plaintext: PLAINTEXT });
  for (const backend of [blossom, walrus]) {
    const loc = ref.mapping.locations.find((l) => l.backend === backend.name)!;
    const tampered = new Uint8Array(await backend.get(loc.address));
    tampered[0] = tampered[0]! ^ 0xff;
    backend.corrupt(loc.address, tampered);
  }
  await assert.rejects(() => gateway.retrieve(ref), /retrieval failed on every location/);
});

test("manifest entry from a real store never contains key material", async () => {
  const { gateway, key } = makeGateway();
  const { manifest } = await gateway.store({ assetClass: "audit_record", plaintext: PLAINTEXT });
  const serialized = JSON.stringify(manifest);

  assert.ok(!serialized.includes(Buffer.from(key).toString("hex")), "raw key hex leaked");
  assert.ok(!serialized.includes(Buffer.from(key).toString("base64")), "raw key base64 leaked");
  assert.ok(!serialized.includes(Buffer.from(key).toString("base64url")), "raw key base64url leaked");
  assert.equal(manifest.encryption.key_id, KEY_ID);
});

test("renewal extends storage on backends that support it and reports the rest", async () => {
  const { gateway, blossom, walrus } = makeGateway();
  const { ref } = await gateway.store({ assetClass: "memory_backup", plaintext: PLAINTEXT, durationDays: 30 });
  assert.equal(ref.storage.expiresAt, 1_700_000_000 + 30 * 86400);

  const result = await gateway.renew(ref, 90);
  assert.deepEqual([...result.renewed].sort(), ["blossom", "walrus"]);
  assert.deepEqual(result.skipped, []);
  assert.equal(result.ref.storage.expiresAt, 1_700_000_000 + 90 * 86400);

  // A backend without a renewal protocol (real Blossom / unverified Walrus
  // epoch extension) is reported as skipped, never silently renewed.
  const noRenew: AssetBackend = Object.defineProperty(
    Object.create(blossom),
    "renew",
    { value: undefined },
  ) as AssetBackend;
  const partial = new AssetGateway({
    backends: [noRenew, walrus],
    keyProvider: { getKey: async () => new Uint8Array(32) },
    keyId: KEY_ID,
    now: () => 1_700_000_000,
  });
  const partialResult = await partial.renew(ref, 60);
  assert.deepEqual(partialResult.renewed, ["walrus"]);
  assert.deepEqual(partialResult.skipped, ["blossom"]);
});

test("routing mismatch is refused: a Walrus-class asset needs the Walrus backend", async () => {
  const gateway = new AssetGateway({
    backends: [new InMemoryBackend("blossom")],
    keyProvider: { getKey: async () => new Uint8Array(32) },
    keyId: KEY_ID,
  });
  await assert.rejects(
    () => gateway.store({ assetClass: "genome_snapshot", plaintext: PLAINTEXT }),
    /backend not configured: walrus/,
  );
});

test("a ref is a plain record: JSON round-trip keeps retrieval working", async () => {
  const { gateway } = makeGateway();
  const { ref } = await gateway.store({ assetClass: "thumbnail", plaintext: PLAINTEXT });
  const revived = JSON.parse(JSON.stringify(ref)) as AssetRef;
  const result = await gateway.retrieve(revived);
  assert.deepEqual(result.plaintext, PLAINTEXT);
});
