/**
 * Auth boundaries in the asset gateway (master checklist §13).
 *
 * What exists here is a consent boundary, a key-reference boundary and a
 * per-SID attachment ledger. What does NOT exist is a tenant model or an HTTP
 * surface: the gateway is a library, and `keyId`/`sidId` are supplied by the
 * calling process. The authz map records that absence rather than inventing a
 * tenant check this module cannot honestly make.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { AssetGateway, GatewayError, assertKeyReference } from "../src/gateway.ts";
import { ConsentGate, ConsentError } from "../src/consent.ts";
import { InMemoryBackend } from "../src/backends/in-memory.ts";

const NOW = 1_790_000_000;

function makeGateway(keyId: string, key = randomBytes(32)) {
  const provider = {
    async getKey(id: string): Promise<Uint8Array> {
      assert.equal(id, keyId);
      return key;
    },
  };
  const gateway = new AssetGateway({
    backends: [new InMemoryBackend("blossom", () => NOW), new InMemoryBackend("walrus", () => NOW)],
    keyProvider: provider,
    keyId,
    now: () => NOW,
  });
  return { gateway, key };
}

test("a literal credential as keyId is refused, and the value is never echoed", () => {
  const literals = [
    "sk-live-0123456789abcdef",
    "Bearer abcdefghijklmnop",
    "ghp_0123456789abcdefghij",
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    "a b c",
  ];
  for (const value of literals) {
    assert.throws(
      () => assertKeyReference(value),
      (error: unknown) => {
        assert.ok(error instanceof GatewayError);
        assert.match(error.message, /keyId/);
        assert.ok(!error.message.includes(value), "the refused value must not be echoed");
        return true;
      },
    );
  }
});

test("a reference keyId is accepted", () => {
  for (const ref of ["vault:acme/character-master", "env:ACME_ASSET_KEY", "kms:acme/assets", "gateway-test-key"]) {
    assert.doesNotThrow(() => assertKeyReference(ref));
  }
});

test("constructing the gateway with a literal key is refused before any I/O", () => {
  assert.throws(
    () =>
      new AssetGateway({
        backends: [new InMemoryBackend("blossom", () => NOW)],
        keyProvider: { getKey: async () => new Uint8Array(32) },
        keyId: "sk-live-0123456789abcdef",
      }),
    (error: unknown) => error instanceof GatewayError && /keyId/.test(error.message),
  );
});

test("a stored reference names the key, never carries it", async () => {
  const { gateway, key } = makeGateway("vault:acme/character-master");
  const result = await gateway.store({
    assetClass: "reference_sheet",
    plaintext: new TextEncoder().encode("reference sheet bytes"),
    contentType: "image/png",
  });
  const serialised = JSON.stringify(result);
  const hex = Buffer.from(key).toString("hex");
  const base64 = Buffer.from(key).toString("base64");
  assert.ok(!serialised.includes(hex), "raw key hex leaked into a reference");
  assert.ok(!serialised.includes(base64), "raw key base64 leaked into a reference");
  assert.ok(serialised.includes("vault:acme/character-master"));
  assert.equal(result.ref.encryption.keyId, "vault:acme/character-master");
});

test("another SID's consent authorises nothing, and listing stays per SID", () => {
  const gate = new ConsentGate({ now: () => NOW });
  const consent = {
    kind: "reference_image" as const,
    subject: "sid_creator-a",
    grantedBy: "rights-holder-a",
    grantedAt: NOW - 86_400,
    scope: ["render_input" as const, "commercial_publish" as const],
  };
  const asset = {
    assetId: "asset_a",
    mapping: { plaintextHash: "aa".repeat(32) },
  };
  gate.attach({ sidId: "sid_creator-a", asset: asset as any, consent, scope: "render_input" });
  assert.equal(gate.list("sid_creator-a").length, 1);
  assert.equal(gate.list("sid_creator-b").length, 0, "a foreign SID sees nothing");

  assert.throws(
    () => gate.attach({ sidId: "sid_creator-b", asset: asset as any, consent, scope: "render_input" }),
    (error: unknown) =>
      error instanceof ConsentError &&
      /consent covers sid_creator-a, not sid_creator-b/.test(error.message) &&
      !error.message.includes("rights-holder-a"),
  );
  assert.equal(gate.list("sid_creator-b").length, 0, "a refused attachment leaves no trace");
});

test("a future-dated consent record is refused even if everything else fits", () => {
  const gate = new ConsentGate({ now: () => NOW });
  const consent = {
    kind: "reference_image" as const,
    subject: "sid_creator-a",
    grantedBy: "rights-holder-a",
    grantedAt: NOW + 60,
    scope: ["render_input" as const],
  };
  assert.throws(
    () =>
      gate.attach({
        sidId: "sid_creator-a",
        asset: { assetId: "asset_a", mapping: { plaintextHash: "aa".repeat(32) } } as any,
        consent,
        scope: "render_input",
      }),
    /dated in the future/,
  );
  assert.equal(gate.list("sid_creator-a").length, 0);
});
