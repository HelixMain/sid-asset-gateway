import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { AssetGateway } from "../src/gateway.ts";
import { RenderJobError, RenderJobQueue } from "../src/jobs.ts";
import { createHash } from "node:crypto";
import { InMemoryBackend } from "../src/backends/in-memory.ts";
import { sha256Hex } from "../src/crypto.ts";
import type { AssetBackend, KeyProvider } from "../src/types.ts";

/**
 * Render job lifecycle (§8): queued/running/succeeded/failed, mandatory failure
 * reasons, no silent empty output, content-addressed output storage with
 * provenance metadata.
 */

const NOW = 1_700_000_000;
const GENOME = "a".repeat(64);
const MANIFEST = "b".repeat(64);
const KEY_ID = "gateway-test-key";

function makeGateway(backends?: AssetBackend[]) {
  const key = new Uint8Array(randomBytes(32));
  const keyProvider: KeyProvider = { async getKey() { return key; } };
  return new AssetGateway({
    backends: backends ?? [new InMemoryBackend("blossom", () => NOW), new InMemoryBackend("walrus", () => NOW)],
    keyProvider,
    keyId: KEY_ID,
    now: () => NOW,
  });
}

function makeQueue(overrides: { backends?: AssetBackend[]; gateway?: AssetGateway } = {}) {
  let n = 0;
  const gateway = overrides.gateway ?? makeGateway(overrides.backends);
  const queue = new RenderJobQueue({
    gateway,
    now: () => NOW,
    newJobId: () => `job_${++n}`,
  });
  return { queue, gateway };
}

function enqueue(queue: RenderJobQueue, extra: Record<string, unknown> = {}) {
  return queue.enqueue({
    sidId: "sid_render_lifecycle",
    genomeHash: GENOME,
    manifestHash: MANIFEST,
    renderer: "flux",
    adapterVersion: "0.1.0a1",
    requestedBy: "sid_gatekeeper",
    tier: "A",
    samplerSeed: 42,
    unsupportedTraits: ["clothing"],
    ...extra,
  });
}

const CLIP = new TextEncoder().encode("pretend mp4 bytes for the lifecycle test");

test("a job walks queued -> running -> succeeded", async () => {
  const { queue } = makeQueue();
  const queued = enqueue(queue);
  assert.equal(queued.state, "queued");
  assert.equal(queued.attempts, 0);

  const running = queue.start(queued.jobId);
  assert.equal(running.state, "running");
  assert.equal(running.attempts, 1);
  assert.equal(running.startedAt, NOW);

  const done = await queue.succeed(queued.jobId, { bytes: CLIP, contentType: "video/mp4" });
  assert.equal(done.state, "succeeded");
  assert.equal(done.finishedAt, NOW);
  assert.equal(done.output?.sizeBytes, CLIP.length);
  assert.equal(done.output?.contentType, "video/mp4");
  assert.equal(done.output?.contentAddress, `sha256:${sha256Hex(CLIP)}`);
  assert.equal(done.failure, undefined);
});

test("successful output is content-addressed and retrievable", async () => {
  const { queue, gateway } = makeQueue();
  const job = enqueue(queue);
  queue.start(job.jobId);
  const done = await queue.succeed(job.jobId, { bytes: CLIP });

  const ref = done.output!.ref;
  assert.equal(ref.mapping.plaintextHash, sha256Hex(CLIP));
  assert.equal(done.output!.contentAddress, `sha256:${ref.mapping.plaintextHash}`);
  assert.ok(ref.mapping.locations.length >= 1);

  const fetched = await gateway.retrieve(ref);
  assert.deepEqual(Buffer.from(fetched.plaintext), Buffer.from(CLIP));
  assert.equal(fetched.verified, true);
});

test("provenance travels with the output and carries no secrets", async () => {
  const { queue } = makeQueue();
  const job = enqueue(queue);
  queue.start(job.jobId);
  const done = await queue.succeed(job.jobId, {
    bytes: CLIP,
    provenance: { genomeHash: GENOME, renderer: "flux", adapterVersion: "0.1.0a1" },
  });
  const provenance = done.provenance!;
  assert.equal(provenance.kind, "sid.asset-gateway/render-provenance");
  assert.equal(provenance.version, 1);
  assert.equal(provenance.jobId, job.jobId);
  assert.equal(provenance.sidId, "sid_render_lifecycle");
  assert.equal(provenance.genomeHash, GENOME);
  assert.equal(provenance.manifestHash, MANIFEST);
  assert.equal(provenance.tier, "A");
  assert.equal(provenance.samplerSeed, 42);
  assert.deepEqual([...provenance.unsupportedTraits], ["clothing"]);
  assert.equal(provenance.contentAddress, done.output!.contentAddress);
  assert.equal(provenance.renderedAt, NOW);
  assert.ok(!JSON.stringify(provenance).match(/-----BEGIN/));
});

test("the asset manifest entry for the output is produced too", async () => {
  const { queue } = makeQueue();
  const job = enqueue(queue);
  queue.start(job.jobId);
  const done = await queue.succeed(job.jobId, { bytes: CLIP });
  const entry = done.output!.entry;
  assert.equal(entry.kind, "sid.asset-gateway/entry");
  assert.equal(entry.plaintext_hash, `sha256:${sha256Hex(CLIP)}`);
  assert.equal(entry.content_type, "video/mp4");
});

test("FAILURE PATH: a renderer error is recorded with its reason, not an empty success", () => {
  const { queue } = makeQueue();
  const job = enqueue(queue);
  queue.start(job.jobId);

  const failed = queue.fail(job.jobId, {
    code: "renderer_error",
    message: "renderer exited 1: CUDA out of memory",
    retryable: true,
  });
  assert.equal(failed.state, "failed");
  assert.equal(failed.failure?.code, "renderer_error");
  assert.match(failed.failure!.message, /CUDA out of memory/);
  assert.equal(failed.failure?.retryable, true);
  assert.equal(failed.failure?.at, NOW);
  assert.equal(failed.output, undefined);
  assert.equal(failed.finishedAt, NOW);

  // The failure is permanent for this job.
  assert.throws(
    () => queue.fail(job.jobId, { code: "timeout", message: "later" }),
    /already failed/,
  );
  // ... and it can never be turned into a success.
  return queue
    .succeed(job.jobId, { bytes: CLIP })
    .then(() => assert.fail("a failed job must not succeed"))
    .catch((error) => assert.match(error.message, /from state failed/));
});

test("FAILURE PATH: empty output is a failure (empty_output), never a silent success", async () => {
  const { queue } = makeQueue();
  const job = enqueue(queue);
  queue.start(job.jobId);

  await assert.rejects(
    () => queue.succeed(job.jobId, { bytes: new Uint8Array(0) }),
    /failed: empty_output/,
  );
  const after = queue.get(job.jobId);
  assert.equal(after.state, "failed");
  assert.equal(after.failure?.code, "empty_output");
  assert.match(after.failure!.message, /no output bytes/);
  assert.equal(after.output, undefined);
});

test("FAILURE PATH: output for a different identity is refused", async () => {
  const { queue } = makeQueue();
  const job = enqueue(queue);
  queue.start(job.jobId);

  await assert.rejects(
    () =>
      queue.succeed(job.jobId, {
        bytes: CLIP,
        provenance: { genomeHash: "c".repeat(64) },
      }),
    /identity_check_failed/,
  );
  const after = queue.get(job.jobId);
  assert.equal(after.state, "failed");
  assert.equal(after.failure?.code, "identity_check_failed");
  assert.equal(after.output, undefined);
});

test("FAILURE PATH: a storage error is surfaced as storage_error", async () => {
  const broken: AssetBackend = {
    name: "blossom",
    async put() {
      throw new Error("quota exceeded");
    },
    async get() {
      throw new Error("unused");
    },
  };
  const { queue } = makeQueue({ backends: [broken] });
  const job = enqueue(queue);
  queue.start(job.jobId);

  await assert.rejects(
    () => queue.succeed(job.jobId, { bytes: CLIP }),
    /failed: storage_error/,
  );
  const after = queue.get(job.jobId);
  assert.equal(after.state, "failed");
  assert.equal(after.failure?.code, "storage_error");
  assert.match(after.failure!.message, /quota exceeded/);
});

test("a failure without a reason is refused", () => {
  const { queue } = makeQueue();
  const job = enqueue(queue);
  queue.start(job.jobId);
  assert.throws(
    () => queue.fail(job.jobId, { code: "renderer_error", message: "   " }),
    /non-empty message/,
  );
  assert.throws(
    () => queue.fail(job.jobId, { code: "mystery" as any, message: "x" }),
    /unknown failure code/,
  );
  assert.equal(queue.get(job.jobId).state, "running");
});

test("a queued job can be cancelled, and nothing starts afterwards", () => {
  const { queue } = makeQueue();
  const job = enqueue(queue);
  const cancelled = queue.fail(job.jobId, {
    code: "cancelled",
    message: "cancelled before the renderer started",
  });
  assert.equal(cancelled.state, "failed");
  assert.equal(cancelled.failure?.code, "cancelled");
  assert.throws(() => queue.start(job.jobId), /from state failed/);
});

test("invalid transitions are refused with the state named", () => {
  const { queue } = makeQueue();
  const job = enqueue(queue);
  queue.start(job.jobId);
  assert.throws(() => queue.start(job.jobId), /from state running/);
  assert.throws(() => queue.retry(job.jobId), /only finished jobs retry/);
});

test("terminal states are immutable and retry creates a linked job", async () => {
  const { queue } = makeQueue();
  const job = enqueue(queue);
  queue.start(job.jobId);
  const done = await queue.succeed(job.jobId, { bytes: CLIP });

  assert.throws(
    () => queue.fail(job.jobId, { code: "timeout", message: "late" }),
    /already succeeded/,
  );

  const retried = queue.retry(job.jobId);
  assert.equal(retried.state, "queued");
  assert.equal(retried.input.retryOf, job.jobId);
  assert.equal(retried.jobId !== done.jobId, true);
  assert.equal(queue.get(job.jobId).state, "succeeded");
});

test("enqueue validates the identity binding", () => {
  const { queue } = makeQueue();
  assert.throws(() => enqueue(queue, { genomeHash: "not-a-hash" }), /64-hex genomeHash/);
  assert.throws(() => enqueue(queue, { sidId: "" }), /requires a sidId/);
  assert.throws(() => enqueue(queue, { renderer: "" }), /requires a renderer/);
  assert.throws(() => enqueue(queue, { manifestHash: "xyz" }), /manifestHash must be 64-hex/);
});

test("listing filters by SID and state, and returns copies", async () => {
  const { queue } = makeQueue();
  const a = enqueue(queue);
  enqueue(queue, { sidId: "sid_other" });
  queue.start(a.jobId);

  assert.equal(queue.list().length, 2);
  assert.equal(queue.list({ sidId: "sid_render_lifecycle" }).length, 1);
  assert.equal(queue.list({ state: "running" }).length, 1);

  const snapshot = queue.get(a.jobId) as any;
  snapshot.state = "failed"; // mutating the copy must not touch the queue
  assert.equal(queue.get(a.jobId).state, "running");
});
