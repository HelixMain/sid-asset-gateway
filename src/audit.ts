/**
 * Append-only audit log of authorisation decisions (§13).
 *
 * The gateway is a library, so there is no HTTP route to expose: the log is a
 * JSONL file the caller names, appended with the append flag (a restart
 * extends it, never rewrites it) and read with the same filesystem rights that
 * wrote it, which is what "owner-only" means here.
 *
 * A record carries the decision, the named code, the operation, and the
 * sid/tenant labels. It never carries a key, a key reference's resolved value
 * or an asset body, and `append` refuses credential-shaped text outright.
 *
 * Fail closed: `append` throws `AuditWriteFailed`, and the caller must refuse
 * the action rather than perform it unlogged.
 */
import { appendFileSync, readFileSync } from "node:fs";

export class AuditWriteFailed extends Error {
  constructor(message = "audit log is not writable; the action is refused") {
    super(message);
    this.name = "AuditWriteFailed";
  }
}

export interface AuditEntry {
  readonly seq: number;
  readonly at: string;
  readonly decision: "allow" | "refuse";
  readonly code: string;
  readonly surface: string;
  readonly actor: string | null;
  readonly sid: string | null;
  readonly tenant: string | null;
  readonly note?: string;
}

const CREDENTIAL_SHAPE = /bearer\s+[a-z0-9._~+/=-]{8,}/;

function lastSequence(path: string): number {
  try {
    let last = 0;
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (typeof parsed.seq === "number" && parsed.seq > last) last = parsed.seq;
      } catch {
        // A torn line stays where it is: append-only means never rewriting.
      }
    }
    return last;
  } catch {
    return 0;
  }
}

export class AuditLog {
  private seq: number;
  private readonly path: string;
  private readonly now: () => Date;

  constructor(path: string, now: () => Date = () => new Date()) {
    if (!path || typeof path !== "string") throw new AuditWriteFailed("audit log needs a path");
    this.path = path;
    this.now = now;
    this.seq = lastSequence(path);
  }

  append(entry: Omit<AuditEntry, "seq" | "at">): AuditEntry {
    const record: AuditEntry = { seq: this.seq + 1, at: this.now().toISOString(), ...entry };
    const line = JSON.stringify(record) + "\n";
    const lowered = line.toLowerCase();
    if (
      lowered.includes("-----begin") ||
      lowered.includes("authorization:") ||
      CREDENTIAL_SHAPE.test(lowered)
    ) {
      throw new AuditWriteFailed(
        "audit record looks like it carries credential text; the action is refused",
      );
    }
    try {
      appendFileSync(this.path, line, { encoding: "utf8", flag: "a", mode: 0o600 });
    } catch {
      throw new AuditWriteFailed();
    }
    this.seq = record.seq;
    return record;
  }

  /** Read the whole log, oldest first. Owner-only: local filesystem rights. */
  read(): AuditEntry[] {
    try {
      return readFileSync(this.path, "utf8")
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line) as AuditEntry);
    } catch {
      return [];
    }
  }
}
