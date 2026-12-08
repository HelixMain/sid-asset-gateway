import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { EncryptedPayload } from "./types.ts";

/** sha256 of raw bytes, lowercase hex. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Encrypt plaintext with AES-256-GCM. Encryption happens before any upload;
 * backends only ever receive `ciphertext`.
 */
export function encrypt(plaintext: Uint8Array, key: Uint8Array): EncryptedPayload {
  if (key.length !== 32) throw new Error("AES-256-GCM requires a 32-byte key");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    algorithm: "AES-256-GCM",
    nonce: nonce.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

/**
 * Decrypt and authenticate. Throws if the ciphertext, nonce or tag was altered,
 * so a tampered blob never reaches the caller as plaintext.
 */
export function decrypt(payload: EncryptedPayload, key: Uint8Array): Uint8Array {
  if (payload.algorithm !== "AES-256-GCM") throw new Error(`unsupported algorithm ${payload.algorithm}`);
  if (key.length !== 32) throw new Error("AES-256-GCM requires a 32-byte key");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(payload.nonce, "base64"));
  decipher.setAuthTag(Buffer.from(payload.authTag, "base64"));
  const out = Buffer.concat([decipher.update(Buffer.from(payload.ciphertext, "base64")), decipher.final()]);
  return new Uint8Array(out);
}

/** Serialize an envelope to the exact bytes stored on a backend. */
export function envelopeToBytes(payload: EncryptedPayload): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(payload));
}

/** Parse bytes fetched from a backend back into an envelope. */
export function bytesToEnvelope(bytes: Uint8Array): EncryptedPayload {
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("algorithm" in parsed) ||
    !("nonce" in parsed) ||
    !("authTag" in parsed) ||
    !("ciphertext" in parsed)
  ) {
    throw new Error("not an encryption envelope");
  }
  return parsed as EncryptedPayload;
}
