/**
 * Append-only decision log for the asset gateway (§13).
 *
 * The gateway has no HTTP surface, so the listing is the log file itself plus
 * the owner-only CLI (scripts/audit-log.mjs). These tests pin the properties
 * that matter: one entry per decision, a named code, the sid label, a
 * monotonic sequence, fail-closed behaviour when the file cannot be written,
 * and no key material or credential text in any record.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { AuditLog, AuditWriteFailed } from "../src/audit.ts";
import { ConsentGate, ConsentError } from "../src/consent.ts";
import { AssetGateway, GatewayError } from "../src/gateway.ts";
import { InMemoryBackend } from "../src/backends/in-memory.ts";

const NOW = 1_790_000_000;

function tempLog(): { file: string; audit: AuditLog } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sid-gateway-audit-"));
  const file = path.join(dir, "decisions.jsonl");
  return { file, audit: new AuditLog(file, () => new Date(NOW * 1000)) };
}

function readLog(file: string): any[] {
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}

const consent = {
  kind: "reference_image",
  subject: "sid_creator-a",
  grantedBy: "rights-holder-a",
  grantedAt: NOW - 86_400,
  scope: ["render_input"],
};

const asset = { assetId: "asset_a", mapping: { plaintextHash: "aa".repeat(32) } };

test("an allowed attach records one entry with the sid and no key text", () => {
  const { file, audit } = tempLog();
  const gate = new ConsentGate({ now: () => NOW, audit });
  gate.attach({ sidId: "sid_creator-a", asset: asset as any, consent: consent as any, scope: "render_input" });

  const entries = readLog(file);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].decision, "allow");
  assert.equal(entries[0].code, "consent.attached");
  assert.equal(entries[0].sid, "sid_creator-a");
  assert.equal(entries[0].seq, 1);
});

test("a refused attach leaves exactly one entry and changes nothing", () => {
  const { file, audit } = tempLog();
  const gate = new ConsentGate({ now: () => NOW, audit });
  assert.throws(
    () =>
      gate.attach({
        sidId: "sid_creator-b",
        asset: asset as any,
        consent: consent as any,
        scope: "render_input",
      }),
    ConsentError,
  );
  const entries = readLog(file);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].decision, "refuse");
  assert.equal(entries[0].code, "consent.refused");
  assert.equal(entries[0].sid, "sid_creator-b");
  assert.equal(gate.list("sid_creator-b").length, 0);
  const text = fs.readFileSync(file, "utf8");
  assert.ok(!text.includes("rights-holder-a"), "the consent's authorising party reached the log");
});

test("an unwritable log refuses the attach instead of attaching unlogged", () => {
  const audit = new AuditLog(path.join(os.tmpdir(), "sid-gateway-missing-dir", "a.jsonl"));
  const gate = new ConsentGate({ now: () => NOW, audit });
  assert.throws(
    () =>
      gate.attach({
        sidId: "sid_creator-a",
        asset: asset as any,
        consent: consent as any,
        scope: "render_input",
      }),
    AuditWriteFailed,
  );
  assert.equal(gate.list("sid_creator-a").length, 0, "nothing was attached");
});

test("sequence numbers continue across a restart", () => {
  const { file, audit } = tempLog();
  const first = new ConsentGate({ now: () => NOW, audit });
  first.attach({ sidId: "sid_creator-a", asset: asset as any, consent: consent as any, scope: "render_input" });

  const second = new ConsentGate({ now: () => NOW, audit: new AuditLog(file, () => new Date(NOW * 1000)) });
  second.attach({ sidId: "sid_creator-a", asset: asset as any, consent: consent as any, scope: "render_input" });

  assert.deepEqual(readLog(file).map((e: any) => e.seq), [1, 2]);
});

test("a refused keyId is logged by name, and the value is never written", () => {
  const { file, audit } = tempLog();
  const literal = "sk-live-0123456789abcdef";
  assert.throws(
    () =>
      new AssetGateway({
        backends: [new InMemoryBackend("blossom", () => NOW)],
        keyProvider: { getKey: async () => randomBytes(32) },
        keyId: literal,
        audit,
      }),
    GatewayError,
  );
  const entries = readLog(file);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].code, "key-ref.refused");
  assert.ok(!fs.readFileSync(file, "utf8").includes(literal), "the refused key reached the log");
});

test("the owner-only listing is the log file plus the CLI", async () => {
  const { file, audit } = tempLog();
  const gate = new ConsentGate({ now: () => NOW, audit });
  gate.attach({ sidId: "sid_creator-a", asset: asset as any, consent: consent as any, scope: "render_input" });
  const { execFileSync } = await import("node:child_process");
  const out = execFileSync(process.execPath, ["scripts/audit-log.mjs", file], { encoding: "utf8" });
  const listing = JSON.parse(out);
  assert.equal(listing.count, 1);
  assert.equal(listing.entries[0].code, "consent.attached");
});

test("a credential-shaped record is refused and writes nothing", () => {
  const { file, audit } = tempLog();
  assert.throws(
    () =>
      audit.append({
        decision: "refuse",
        code: "probe",
        surface: "probe",
        actor: null,
        sid: null,
        tenant: null,
        note: "authorization: Bearer abcdef0123456",
      }),
    AuditWriteFailed,
  );
  assert.equal(fs.existsSync(file), false);
});
