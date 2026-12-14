/**
 * Reference-image consent gate (master checklist §8, handoff §33).
 *
 * Rule: a likeness asset may only be attached to a SID when a consent record
 * travels with it. No consent record, no attachment — there is no "default
 * allowed" path here, and no way to attach first and promise paperwork later.
 *
 * A consent record states four things and nothing else:
 *   - `kind`      — what the consent is for (`reference_image`);
 *   - `grantedAt` — when it was given (epoch seconds, the timestamp);
 *   - `scope`     — which uses are permitted (identity_reference,
 *                   render_input, commercial_publish);
 *   - `subject`   — the SID (or tenant) the consent belongs to.
 *
 * The record carries *references* only: an authorising party identifier, no
 * contact details, no signatures, no key material. The gate hashes the record
 * so the attachment can be audited against the exact consent text.
 */

import type { AuditEntry, AuditLog } from "./audit.ts";
import { createHash } from "node:crypto";
import type { AssetRef } from "./types.ts";

/** The one consent kind this gate understands today. */
export const REFERENCE_IMAGE_CONSENT_KIND = "reference_image" as const;

export type ConsentKind = typeof REFERENCE_IMAGE_CONSENT_KIND;

/** What a consented reference image may be used for. */
export type ConsentScope = "identity_reference" | "render_input" | "commercial_publish";

export const CONSENT_SCOPES: readonly ConsentScope[] = [
  "identity_reference",
  "render_input",
  "commercial_publish",
];

/** A consent record as given by the rights holder. No secrets, no contacts. */
export interface ConsentRecord {
  readonly kind: string;
  /** The SID (or tenant key) this consent belongs to. */
  readonly subject: string;
  /** Epoch seconds when consent was granted. */
  readonly grantedAt: number;
  /** Permitted uses; the requested scope must be listed. */
  readonly scope: readonly string[];
  /** Opaque reference to the authorising party/record (never personal data). */
  readonly grantedBy: string;
  readonly consentId?: string;
  readonly expiresAt?: number;
  readonly revokedAt?: number;
}

export class ConsentError extends Error {}

/** An image attached to a SID, with the consent that authorised it. */
export interface ReferenceImageAttachment {
  readonly kind: "sid.asset-gateway/reference-image";
  readonly version: 1;
  readonly sidId: string;
  readonly assetId: string;
  /** sha256 of the image plaintext, from the gateway's AssetRef. */
  readonly plaintextHash: string;
  readonly scope: ConsentScope;
  /** sha256 of the canonical consent record, for audit. */
  readonly consentHash: string;
  readonly consentId: string;
  readonly attachedAt: number;
}

export interface AttachInput {
  readonly sidId: string;
  readonly asset: AssetRef;
  readonly scope: ConsentScope;
  /** Required. A missing/undefined record rejects the attachment. */
  readonly consent?: ConsentRecord | null;
}

export interface ConsentGateConfig {
  /**
   * Append-only decision log. With a log present every attach is recorded
   * (allow or refuse) before the ledger changes; an unwritable log refuses the
   * attach instead of performing it unlogged.
   */
  readonly audit?: AuditLog;
  /** Clock in epoch seconds; injectable for tests. */
  readonly now?: () => number;
}

/** Deterministic JSON over sorted keys, for the consent digest. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function consentHash(record: ConsentRecord): string {
  return createHash("sha256").update(canonicalJson(record), "utf8").digest("hex");
}

/**
 * Validate a consent record for one use. Throws `ConsentError` with a specific
 * message for every rejection reason — never a silent pass.
 */
export function validateConsent(
  record: ConsentRecord | null | undefined,
  opts: { sidId: string; scope: ConsentScope; now: number },
): void {
  if (!record) {
    throw new ConsentError(
      "reference image attachment refused: no consent record supplied",
    );
  }
  if (record.kind !== REFERENCE_IMAGE_CONSENT_KIND) {
    throw new ConsentError(
      `reference image attachment refused: consent kind ${JSON.stringify(record.kind)} ` +
        `is not ${JSON.stringify(REFERENCE_IMAGE_CONSENT_KIND)}`,
    );
  }
  if (!record.subject) {
    throw new ConsentError(
      "reference image attachment refused: consent record has no subject (which SID it covers)",
    );
  }
  if (record.subject !== opts.sidId) {
    throw new ConsentError(
      `reference image attachment refused: consent covers ${record.subject}, not ${opts.sidId}`,
    );
  }
  if (!Number.isInteger(record.grantedAt) || record.grantedAt <= 0) {
    throw new ConsentError(
      "reference image attachment refused: consent record has no valid grantedAt timestamp",
    );
  }
  if (record.grantedAt > opts.now) {
    throw new ConsentError(
      "reference image attachment refused: consent is dated in the future",
    );
  }
  if (!record.grantedBy) {
    throw new ConsentError(
      "reference image attachment refused: consent record names no authorising party",
    );
  }
  if (!Array.isArray(record.scope) || record.scope.length === 0) {
    throw new ConsentError(
      "reference image attachment refused: consent record declares no scope",
    );
  }
  for (const scope of record.scope) {
    if (!CONSENT_SCOPES.includes(scope as ConsentScope)) {
      throw new ConsentError(
        `reference image attachment refused: unknown consent scope ${JSON.stringify(scope)}`,
      );
    }
  }
  if (!record.scope.includes(opts.scope)) {
    throw new ConsentError(
      `reference image attachment refused: consent does not cover scope ${opts.scope} ` +
        `(granted: ${record.scope.join(", ")})`,
    );
  }
  if (record.revokedAt !== undefined) {
    throw new ConsentError(
      "reference image attachment refused: consent was revoked",
    );
  }
  if (record.expiresAt !== undefined && opts.now >= record.expiresAt) {
    throw new ConsentError(
      `reference image attachment refused: consent expired at ${record.expiresAt}`,
    );
  }
}

/**
 * Consent-gated attachments, per SID. The gate is the only way an image
 * reaches a SID's reference set; there is no unchecked `add()`.
 */
export class ConsentGate {
  private readonly now: () => number;
  private readonly audit: AuditLog | null;
  private readonly bySid = new Map<string, Map<string, ReferenceImageAttachment>>();

  constructor(config: ConsentGateConfig = {}) {
    this.now = config.now ?? (() => Math.floor(Date.now() / 1000));
    this.audit = config.audit ?? null;
  }

  /** Append a decision; a write failure propagates so the action is refused. */
  private record(entry: Omit<AuditEntry, "seq" | "at">): void {
    this.audit?.append(entry);
  }

  /** Attach one image to a SID. Rejects when consent is missing or invalid. */
  attach(input: AttachInput): ReferenceImageAttachment {
    if (!input.sidId) throw new ConsentError("reference image attachment requires a sidId");
    const plaintextHash = input.asset?.mapping?.plaintextHash;
    if (!plaintextHash) {
      throw new ConsentError(
        "reference image attachment requires an asset reference with a plaintext hash",
      );
    }

    const now = this.now();
    try {
      validateConsent(input.consent, { sidId: input.sidId, scope: input.scope, now });
    } catch (error) {
      if (error instanceof ConsentError) {
        this.record({
          decision: "refuse",
          code: "consent.refused",
          surface: "ConsentGate.attach",
          actor: null,
          sid: input.sidId,
          tenant: null,
          note: error.message,
        });
      }
      throw error;
    }

    const consent = input.consent as ConsentRecord;
    const attachment: ReferenceImageAttachment = {
      kind: "sid.asset-gateway/reference-image",
      version: 1,
      sidId: input.sidId,
      assetId: input.asset.assetId,
      plaintextHash,
      scope: input.scope,
      consentHash: consentHash(consent),
      consentId: consent.consentId ?? consentHash(consent),
      attachedAt: now,
    };

    // Record the allow before the ledger changes: unlogged means not done.
    this.record({
      decision: "allow",
      code: "consent.attached",
      surface: "ConsentGate.attach",
      actor: consent.grantedBy ?? null,
      sid: input.sidId,
      tenant: null,
      note: `scope ${input.scope}`,
    });

    const existing = this.bySid.get(input.sidId) ?? new Map();
    existing.set(attachment.assetId, attachment);
    this.bySid.set(input.sidId, existing);
    return attachment;
  }

  /** The SID's reference images (a copy; callers cannot mutate the ledger). */
  list(sidId: string): readonly ReferenceImageAttachment[] {
    return [...(this.bySid.get(sidId)?.values() ?? [])];
  }

  /** Remove an attachment (e.g. after consent withdrawal). */
  detach(sidId: string, assetId: string): boolean {
    return this.bySid.get(sidId)?.delete(assetId) ?? false;
  }

  /**
   * Verify that one attached image is still covered by its consent record
   * (e.g. before a render, after a consent expiry).
   */
  assertStillCovered(
    sidId: string,
    assetId: string,
    consent: ConsentRecord,
    scope: ConsentScope,
  ): void {
    const attachment = this.bySid.get(sidId)?.get(assetId);
    if (!attachment) {
      throw new ConsentError(`no reference image ${assetId} attached to ${sidId}`);
    }
    validateConsent(consent, { sidId, scope, now: this.now() });
    if (consentHash(consent) !== attachment.consentHash) {
      throw new ConsentError(
        `reference image ${assetId} was attached under a different consent record`,
      );
    }
  }
}
