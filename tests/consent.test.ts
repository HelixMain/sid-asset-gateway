import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import {
  ConsentError,
  ConsentGate,
  type ConsentRecord,
  consentHash,
} from "../src/consent.ts";
import { AssetGateway } from "../src/gateway.ts";
import { InMemoryBackend } from "../src/backends/in-memory.ts";
import type { AssetRef, KeyProvider } from "../src/types.ts";

/**
 * Reference-image consent gate (master checklist §8).
 *
 * An image may only be attached to a SID with a consent record carrying
 * kind + timestamp + scope. These tests prove the gate fails closed: no
 * record, wrong kind, no scope, wrong subject, expired, revoked and
 * retrospective consents are all refused with an explicit reason.
 */

const NOW = 1_700_000_000;
const SID = "sid_reference_image_test";
const OTHER_SID = "sid_someone_else";

function makeRef(assetId = "asset_ref_1"): AssetRef {
  return {
    assetId,
    assetClass: "reference_sheet",
    mapping: {
      assetId,
      plaintextHash: "b".repeat(64),
      mappingVersion: 1,
      locations: [],
    },
    encryption: { algorithm: "AES-256-GCM", keyId: "gateway-test-key" },
    storage: {
      durationDays: 365,
      expiresAt: NOW + 365 * 86400,
      renewalPolicy: "manual",
      redundant: true,
    },
    contentType: "image/png",
    createdAt: NOW,
  };
}

function makeConsent(overrides: Partial<ConsentRecord> = {}): ConsentRecord {
  return {
    kind: "reference_image",
    subject: SID,
    grantedAt: NOW - 86400,
    scope: ["identity_reference", "render_input"],
    grantedBy: "record:rights-holder-1",
    consentId: "consent_1",
    ...overrides,
  };
}

function makeGate(): ConsentGate {
  return new ConsentGate({ now: () => NOW });
}

test("an image attaches only with a consent record", () => {
  const gate = makeGate();
  const attachment = gate.attach({
    sidId: SID,
    asset: makeRef(),
    scope: "identity_reference",
    consent: makeConsent(),
  });
  assert.equal(attachment.sidId, SID);
  assert.equal(attachment.assetId, "asset_ref_1");
  assert.equal(attachment.plaintextHash, "b".repeat(64));
  assert.equal(attachment.scope, "identity_reference");
  assert.equal(attachment.consentId, "consent_1");
  assert.equal(attachment.consentHash, consentHash(makeConsent()));
  assert.equal(gate.list(SID).length, 1);
});

test("a missing consent record rejects the attachment", () => {
  const gate = makeGate();
  assert.throws(
    () => gate.attach({ sidId: SID, asset: makeRef(), scope: "identity_reference" }),
    (error: unknown) =>
      error instanceof ConsentError && /no consent record supplied/.test(error.message),
  );
  assert.equal(gate.list(SID).length, 0);
});

test("a null consent record rejects the attachment", () => {
  const gate = makeGate();
  assert.throws(
    () =>
      gate.attach({
        sidId: SID,
        asset: makeRef(),
        scope: "identity_reference",
        consent: null,
      }),
    ConsentError,
  );
});

test("a consent of the wrong kind is refused", () => {
  const gate = makeGate();
  assert.throws(
    () =>
      gate.attach({
        sidId: SID,
        asset: makeRef(),
        scope: "identity_reference",
        consent: makeConsent({ kind: "marketing_use" }),
      }),
    /is not "reference_image"/,
  );
});

test("a consent without a timestamp is refused", () => {
  const gate = makeGate();
  assert.throws(
    () =>
      gate.attach({
        sidId: SID,
        asset: makeRef(),
        scope: "identity_reference",
        consent: makeConsent({ grantedAt: Number.NaN }),
      }),
    /no valid grantedAt timestamp/,
  );
});

test("a consent without a scope is refused", () => {
  const gate = makeGate();
  assert.throws(
    () =>
      gate.attach({
        sidId: SID,
        asset: makeRef(),
        scope: "identity_reference",
        consent: makeConsent({ scope: [] }),
      }),
    /declares no scope/,
  );
});

test("a scope the consent does not cover is refused", () => {
  const gate = makeGate();
  assert.throws(
    () =>
      gate.attach({
        sidId: SID,
        asset: makeRef(),
        scope: "commercial_publish",
        consent: makeConsent(),
      }),
    /does not cover scope commercial_publish/,
  );
});

test("an unknown scope value is refused", () => {
  const gate = makeGate();
  assert.throws(
    () =>
      gate.attach({
        sidId: SID,
        asset: makeRef(),
        scope: "identity_reference",
        consent: makeConsent({ scope: ["identity_reference", "whatever"] }),
      }),
    /unknown consent scope/,
  );
});

test("consent for another SID is refused", () => {
  const gate = makeGate();
  assert.throws(
    () =>
      gate.attach({
        sidId: OTHER_SID,
        asset: makeRef(),
        scope: "identity_reference",
        consent: makeConsent(),
      }),
    /consent covers sid_reference_image_test, not sid_someone_else/,
  );
});

test("revoked consent is refused", () => {
  const gate = makeGate();
  assert.throws(
    () =>
      gate.attach({
        sidId: SID,
        asset: makeRef(),
        scope: "identity_reference",
        consent: makeConsent({ revokedAt: NOW - 60 }),
      }),
    /consent was revoked/,
  );
});

test("expired consent is refused", () => {
  const gate = makeGate();
  assert.throws(
    () =>
      gate.attach({
        sidId: SID,
        asset: makeRef(),
        scope: "identity_reference",
        consent: makeConsent({ expiresAt: NOW - 1 }),
      }),
    /consent expired/,
  );
});

test("a future-dated consent is refused", () => {
  const gate = makeGate();
  assert.throws(
    () =>
      gate.attach({
        sidId: SID,
        asset: makeRef(),
        scope: "identity_reference",
        consent: makeConsent({ grantedAt: NOW + 3600 }),
      }),
    /dated in the future/,
  );
});

test("a consent naming no authorising party is refused", () => {
  const gate = makeGate();
  assert.throws(
    () =>
      gate.attach({
        sidId: SID,
        asset: makeRef(),
        scope: "identity_reference",
        consent: makeConsent({ grantedBy: "" }),
      }),
    /names no authorising party/,
  );
});

test("every rejection leaves the SID reference set untouched", () => {
  const gate = makeGate();
  const bad: Array<Partial<ConsentRecord>> = [
    { kind: "other" },
    { scope: [] },
    { scope: ["commercial_publish"] },
    { subject: OTHER_SID },
    { revokedAt: NOW },
    { expiresAt: NOW },
  ];
  for (const overrides of bad) {
    assert.throws(() =>
      gate.attach({
        sidId: SID,
        asset: makeRef(),
        scope: "identity_reference",
        consent: makeConsent(overrides),
      }),
    );
  }
  assert.equal(gate.list(SID).length, 0);
});

test("consent expiry is re-checked on use", () => {
  let clock = NOW;
  const gate = new ConsentGate({ now: () => clock });
  const consent = makeConsent({ expiresAt: NOW + 10 });
  gate.attach({ sidId: SID, asset: makeRef(), scope: "identity_reference", consent });

  // still valid now
  gate.assertStillCovered(SID, "asset_ref_1", consent, "identity_reference");

  // later, the same consent and the same attachment: use is refused
  clock = NOW + 60;
  assert.throws(
    () => gate.assertStillCovered(SID, "asset_ref_1", consent, "identity_reference"),
    /consent expired/,
  );
});

test("a different consent record cannot be swapped in later", () => {
  const gate = makeGate();
  const consent = makeConsent();
  gate.attach({ sidId: SID, asset: makeRef(), scope: "identity_reference", consent });
  assert.throws(
    () =>
      gate.assertStillCovered(
        SID,
        "asset_ref_1",
        makeConsent({ scope: ["identity_reference", "render_input", "commercial_publish"] }),
        "identity_reference",
      ),
    /attached under a different consent record/,
  );
});

test("attachments are per SID and detachable", () => {
  const gate = makeGate();
  gate.attach({
    sidId: SID,
    asset: makeRef("asset_a"),
    scope: "identity_reference",
    consent: makeConsent(),
  });
  gate.attach({
    sidId: SID,
    asset: makeRef("asset_b"),
    scope: "render_input",
    consent: makeConsent(),
  });
  assert.equal(gate.list(SID).length, 2);
  assert.equal(gate.list(OTHER_SID).length, 0);
  assert.equal(gate.detach(SID, "asset_a"), true);
  assert.deepEqual(gate.list(SID).map((a) => a.assetId), ["asset_b"]);
  assert.equal(gate.detach(SID, "asset_a"), false);
});

test("the consent digest is stable and carried into the attachment", () => {
  const gate = makeGate();
  const record = makeConsent();
  const a = gate.attach({
    sidId: SID,
    asset: makeRef(),
    scope: "identity_reference",
    consent: record,
  });
  const b = gate.attach({
    sidId: SID,
    asset: makeRef(),
    scope: "identity_reference",
    consent: { ...record }, // same content, different object
  });
  assert.equal(a.consentHash, b.consentHash);
  assert.equal(a.consentHash.length, 64);
});

test("an image without a plaintext hash reference is refused", async () => {
  const gate = makeGate();
  const backend = new InMemoryBackend("blossom", () => NOW);
  const key: Uint8Array = new Uint8Array(randomBytes(32));
  const keyProvider: KeyProvider = { async getKey() { return key; } };
  const gateway = new AssetGateway({
    backends: [backend],
    keyProvider,
    keyId: "gateway-test-key",
    now: () => NOW,
  });
  const stored = await gateway.store({
    assetClass: "reference_sheet",
    plaintext: new TextEncoder().encode("reference sheet bytes"),
  });

  // A real stored asset carries the plaintext hash the attachment records.
  const attachment = gate.attach({
    sidId: SID,
    asset: stored.ref,
    scope: "identity_reference",
    consent: makeConsent(),
  });
  assert.equal(attachment.plaintextHash, stored.ref.mapping.plaintextHash);

  const noHash = { ...stored.ref, mapping: { ...stored.ref.mapping, plaintextHash: "" } };
  assert.throws(
    () =>
      gate.attach({
        sidId: SID,
        asset: noHash,
        scope: "identity_reference",
        consent: makeConsent(),
      }),
    /plaintext hash/,
  );
});
