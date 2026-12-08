import assert from "node:assert/strict";
import test from "node:test";
import { buildMapping, CLASS_ROUTE, locationFor, parseAssetUri, routeFor } from "../src/mapping.ts";
import type { AssetClass, StoredBlob } from "../src/types.ts";

const BLOSSOM_CLASSES: AssetClass[] = [
  "reference_sheet",
  "public_avatar",
  "audio",
  "video",
  "thumbnail",
  "generated_media",
];
const WALRUS_CLASSES: AssetClass[] = [
  "encrypted_character_master",
  "genome_snapshot",
  "video_master",
  "memory_backup",
  "audit_record",
  "large_asset_manifest",
];

test("§29 asset classes route to Blossom", () => {
  for (const assetClass of BLOSSOM_CLASSES) assert.equal(routeFor(assetClass), "blossom");
});

test("§30 asset classes route to Walrus", () => {
  for (const assetClass of WALRUS_CLASSES) assert.equal(routeFor(assetClass), "walrus");
});

test("the routing table covers every declared asset class exactly once", () => {
  assert.equal(Object.keys(CLASS_ROUTE).length, BLOSSOM_CLASSES.length + WALRUS_CLASSES.length);
  for (const assetClass of [...BLOSSOM_CLASSES, ...WALRUS_CLASSES]) assert.ok(CLASS_ROUTE[assetClass]);
});

test("an unknown asset class is refused", () => {
  assert.throws(() => routeFor("mystery" as AssetClass), /unknown asset class/);
});

function location(backend: "blossom" | "walrus", address: string): StoredBlob {
  return {
    backend,
    address,
    uri: backend === "walrus" ? `walrus://testnet/${address}` : `https://blossom.example/${address}`,
    storedHash: "a".repeat(64),
    sizeBytes: 10,
  };
}

test("one asset maps to both addressing systems", () => {
  const mapping = buildMapping("asset_1", "b".repeat(64), [
    location("blossom", "c".repeat(64)),
    location("walrus", "blob-abc"),
  ]);
  assert.equal(mapping.mappingVersion, 1);
  assert.equal(mapping.locations.length, 2);
  assert.equal(locationFor(mapping, "blossom")?.address, "c".repeat(64));
  assert.equal(locationFor(mapping, "walrus")?.address, "blob-abc");
  assert.equal(locationFor(mapping, "blossom")?.uri, `https://blossom.example/${"c".repeat(64)}`);
});

test("duplicate and empty location sets are refused", () => {
  const dup = location("blossom", "x");
  assert.throws(() => buildMapping("a", "h", [dup, dup]), /duplicate location/);
  assert.throws(() => buildMapping("a", "h", []), /at least one location/);
});

test("URIs parse back to backend and native address", () => {
  assert.deepEqual(parseAssetUri(`https://blossom.example/${"d".repeat(64)}`), {
    backend: "blossom",
    address: "d".repeat(64),
  });
  assert.deepEqual(parseAssetUri("walrus://testnet/blob-xyz"), { backend: "walrus", address: "blob-xyz" });
  assert.deepEqual(parseAssetUri("memory://walrus/abc"), { backend: "walrus", address: "abc" });
  assert.throws(() => parseAssetUri("ftp://nope"), /unrecognised/);
});
