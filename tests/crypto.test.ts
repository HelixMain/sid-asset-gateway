import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { bytesToEnvelope, decrypt, encrypt, envelopeToBytes, sha256Hex } from "../src/crypto.ts";

const KEY = randomBytes(32);
const PLAINTEXT = new TextEncoder().encode("plain asset bytes — reference sheet");

test("sha256Hex matches the published empty-string digest", () => {
  assert.equal(sha256Hex(new Uint8Array(0)), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});

test("encrypt/decrypt round-trips", () => {
  const payload = encrypt(PLAINTEXT, KEY);
  assert.equal(payload.algorithm, "AES-256-GCM");
  assert.deepEqual(decrypt(payload, KEY), PLAINTEXT);
});

test("envelope survives byte serialization", () => {
  const payload = encrypt(PLAINTEXT, KEY);
  assert.deepEqual(bytesToEnvelope(envelopeToBytes(payload)), payload);
});

test("a flipped ciphertext byte is rejected by authentication", () => {
  const payload = encrypt(PLAINTEXT, KEY);
  const bytes = Buffer.from(payload.ciphertext, "base64");
  bytes[0] = bytes[0]! ^ 0xff;
  const tampered = { ...payload, ciphertext: bytes.toString("base64") };
  assert.throws(() => decrypt(tampered, KEY), /bad decrypt|unable to authenticate/i);
});

test("the wrong key is rejected", () => {
  const payload = encrypt(PLAINTEXT, KEY);
  assert.throws(() => decrypt(payload, randomBytes(32)), /bad decrypt|unable to authenticate/i);
});

test("non-32-byte keys are refused before any encryption", () => {
  assert.throws(() => encrypt(PLAINTEXT, randomBytes(16)), /32-byte key/);
});

test("garbage bytes are not an envelope", () => {
  assert.throws(() => bytesToEnvelope(new TextEncoder().encode("not json")), SyntaxError);
});
