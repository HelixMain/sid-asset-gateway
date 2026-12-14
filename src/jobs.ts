import { randomUUID } from "node:crypto";
import { sha256Hex } from "./crypto.ts";
import type { AssetGateway } from "./gateway.ts";
import { assertNoSecrets } from "./manifest.ts";
import type { AssetManifestEntry } from "./manifest.ts";
import type { AssetRef } from "./types.ts";

/**
 * Render job lifecycle (master checklist §8).
 *
 * A render is a job before it is an asset, and the job must be honest at every
 * step:
 *
 *   queued ──start──▶ running ──succeed(bytes)──▶ succeeded
 *                       │
 *                       └────fail(reason)──────▶ failed
 *
 * Rules:
 *
 * - **No silent empty output.** `succeed()` with zero bytes is a *failure*
 *   (`empty_output`), surfaced with its reason — a "successful" job with an
 *   empty clip is exactly the bug this type exists to prevent.
 * - **Failure reasons are mandatory.** `fail()` requires a non-empty message
 *   and a code from a fixed vocabulary; there is no "unknown failure".
 * - **Stored output is content-addressed.** A successful job stores its bytes
 *   through the asset gateway, so the output carries a `sha256:` content
 *   address, the gateway's addresses, and the manifest entry for the
 *   SID-associated asset manifest.
 * - **Provenance travels with the output.** Renderer, adapter version, genome
 *   hash, manifest hash, tier, seed, unsupported traits and the output content
 *   address are recorded on the job. No secrets: the provenance is checked with
 *   the same guard as the asset manifest.
 * - **The identity is checked, not assumed.** If the caller's provenance names a
 *   different genome hash than the job, the job fails with
 *   `identity_check_failed` instead of storing output for the wrong identity.
 * - **Terminal means terminal.** A succeeded/failed job never changes state;
 *   `retry()` creates a new linked job with its own attempt count.
 */

export type RenderJobState = "queued" | "running" | "succeeded" | "failed";

export type RenderFailureCode =
  | "renderer_error"
  | "empty_output"
  | "identity_check_failed"
  | "unsupported_requirement"
  | "storage_error"
  | "timeout"
  | "cancelled";

export const RENDER_FAILURE_CODES: readonly RenderFailureCode[] = [
  "renderer_error",
  "empty_output",
  "identity_check_failed",
  "unsupported_requirement",
  "storage_error",
  "timeout",
  "cancelled",
];

export interface RenderJobInput {
  /** SID the output belongs to. */
  readonly sidId: string;
  /** Canonical genome hash (64 lowercase hex) the render is bound to. */
  readonly genomeHash: string;
  readonly manifestHash?: string;
  readonly renderer: string;
  readonly adapterVersion: string;
  /** Who asked for the render (gatekeeper/tenant reference, not personal data). */
  readonly requestedBy: string;
  readonly tier?: "A" | "B";
  /** Diffusion sampler seed (a render knob, not key material). */
  readonly samplerSeed?: number;
  /** Traits the adapter already reported as unsupported for this render. */
  readonly unsupportedTraits?: readonly string[];
  /** Set when this job retries an earlier one. */
  readonly retryOf?: string;
}

export interface RenderProvenance {
  readonly kind: "sid.asset-gateway/render-provenance";
  readonly version: 1;
  readonly jobId: string;
  readonly sidId: string;
  readonly renderer: string;
  readonly adapterVersion: string;
  readonly genomeHash: string;
  readonly manifestHash?: string;
  readonly tier?: "A" | "B";
  readonly samplerSeed?: number;
  readonly unsupportedTraits: readonly string[];
  readonly renderedAt: number;
  /** `sha256:<hex>` of the output plaintext. */
  readonly contentAddress: string;
}

export interface RenderOutput {
  readonly assetId: string;
  readonly contentAddress: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly storedAt: number;
  /** Retrievable reference from the gateway. */
  readonly ref: AssetRef;
  /** Manifest entry for the SID-associated asset manifest. */
  readonly entry: AssetManifestEntry;
}

export interface RenderFailure {
  readonly code: RenderFailureCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly at: number;
}

export interface RenderJob {
  readonly jobId: string;
  readonly state: RenderJobState;
  readonly input: RenderJobInput;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly attempts: number;
  readonly startedAt?: number;
  readonly finishedAt?: number;
  readonly output?: RenderOutput;
  readonly provenance?: RenderProvenance;
  readonly failure?: RenderFailure;
}

export interface SucceedInput {
  readonly bytes: Uint8Array;
  readonly contentType?: string;
  /** Provenance the renderer supplied; genomeHash must match the job. */
  readonly provenance?: {
    readonly genomeHash?: string;
    readonly renderer?: string;
    readonly adapterVersion?: string;
  };
}

export interface FailInput {
  readonly code: RenderFailureCode;
  readonly message: string;
  readonly retryable?: boolean;
}

export interface RenderJobQueueConfig {
  readonly gateway: AssetGateway;
  readonly now?: () => number;
  readonly newJobId?: () => string;
}

export class RenderJobError extends Error {
  readonly state: RenderJobState | undefined;
  constructor(message: string, state?: RenderJobState) {
    super(message);
    this.state = state;
  }
}

const HEX64 = /^[0-9a-f]{64}$/;
const TERMINAL: readonly RenderJobState[] = ["succeeded", "failed"];

export class RenderJobQueue {
  private readonly gateway: AssetGateway;
  private readonly now: () => number;
  private readonly newJobId: () => string;
  private readonly jobs = new Map<string, RenderJob>();

  constructor(config: RenderJobQueueConfig) {
    this.gateway = config.gateway;
    this.now = config.now ?? (() => Math.floor(Date.now() / 1000));
    this.newJobId = config.newJobId ?? (() => `job_${randomUUID()}`);
  }

  /** Create a queued job. Validation happens here, before any work. */
  enqueue(input: RenderJobInput): RenderJob {
    if (!input.sidId) throw new RenderJobError("a render job requires a sidId");
    if (!HEX64.test(input.genomeHash)) {
      throw new RenderJobError("a render job requires a 64-hex genomeHash");
    }
    if (input.manifestHash !== undefined && !HEX64.test(input.manifestHash)) {
      throw new RenderJobError("manifestHash must be 64-hex when supplied");
    }
    if (!input.renderer) throw new RenderJobError("a render job requires a renderer");
    if (!input.adapterVersion) throw new RenderJobError("a render job requires an adapterVersion");
    if (!input.requestedBy) throw new RenderJobError("a render job requires a requestedBy");

    const now = this.now();
    const job: RenderJob = {
      jobId: this.newJobId(),
      state: "queued",
      input: { ...input, unsupportedTraits: [...(input.unsupportedTraits ?? [])] },
      createdAt: now,
      updatedAt: now,
      attempts: 0,
    };
    this.jobs.set(job.jobId, job);
    return clone(job);
  }

  get(jobId: string): RenderJob {
    const job = this.jobs.get(jobId);
    if (!job) throw new RenderJobError(`unknown render job ${jobId}`);
    return clone(job);
  }

  list(filter: { sidId?: string; state?: RenderJobState } = {}): readonly RenderJob[] {
    return [...this.jobs.values()]
      .filter((job) => (filter.sidId ? job.input.sidId === filter.sidId : true))
      .filter((job) => (filter.state ? job.state === filter.state : true))
      .map(clone);
  }

  /** queued -> running. Records the attempt. */
  start(jobId: string): RenderJob {
    const job = this.requireJob(jobId);
    if (job.state !== "queued") {
      throw new RenderJobError(
        `cannot start job ${jobId} from state ${job.state}; only queued jobs start`,
        job.state,
      );
    }
    const now = this.now();
    const next: RenderJob = {
      ...job,
      state: "running",
      attempts: job.attempts + 1,
      startedAt: now,
      updatedAt: now,
    };
    this.jobs.set(jobId, next);
    return clone(next);
  }

  /**
   * running -> succeeded, storing the bytes through the gateway.
   *
   * Empty output and storage errors are recorded as *failures* with reasons,
   * then thrown, so no caller can mistake them for a rendered clip.
   */
  async succeed(jobId: string, input: SucceedInput): Promise<RenderJob> {
    const job = this.requireJob(jobId);
    if (job.state !== "running") {
      throw new RenderJobError(
        `cannot succeed job ${jobId} from state ${job.state}; only running jobs finish`,
        job.state,
      );
    }

    if (!input.bytes || input.bytes.length === 0) {
      this.recordFailure(job, "empty_output", "renderer produced no output bytes");
      throw new RenderJobError(
        `job ${jobId} failed: empty_output (renderer produced no output bytes)`,
        "failed",
      );
    }

    const reportedHash = input.provenance?.genomeHash;
    if (reportedHash !== undefined && reportedHash !== job.input.genomeHash) {
      this.recordFailure(
        job,
        "identity_check_failed",
        `output provenance names genome ${reportedHash} but the job is bound to ${job.input.genomeHash}`,
      );
      throw new RenderJobError(
        `job ${jobId} failed: identity_check_failed (output is for a different identity)`,
        "failed",
      );
    }

    const contentType = input.contentType ?? "video/mp4";
    let stored;
    try {
      stored = await this.gateway.store({
        assetClass: "generated_media",
        plaintext: input.bytes,
        contentType,
      });
    } catch (error) {
      const message = `output storage failed: ${(error as Error).message}`;
      this.recordFailure(job, "storage_error", message);
      throw new RenderJobError(`job ${jobId} failed: storage_error (${message})`, "failed");
    }

    const contentAddress = `sha256:${sha256Hex(input.bytes)}`;
    const now = this.now();
    const provenance: RenderProvenance = {
      kind: "sid.asset-gateway/render-provenance",
      version: 1,
      jobId,
      sidId: job.input.sidId,
      renderer: input.provenance?.renderer ?? job.input.renderer,
      adapterVersion: input.provenance?.adapterVersion ?? job.input.adapterVersion,
      genomeHash: job.input.genomeHash,
      ...(job.input.manifestHash ? { manifestHash: job.input.manifestHash } : {}),
      ...(job.input.tier ? { tier: job.input.tier } : {}),
      ...(job.input.samplerSeed !== undefined
        ? { samplerSeed: job.input.samplerSeed }
        : {}),
      unsupportedTraits: job.input.unsupportedTraits ?? [],
      renderedAt: now,
      contentAddress,
    };
    assertNoSecrets(provenance, "$", { allow: ["samplerSeed"] });

    const output: RenderOutput = {
      assetId: stored.ref.assetId,
      contentAddress,
      contentType,
      sizeBytes: input.bytes.length,
      storedAt: now,
      ref: stored.ref,
      entry: stored.manifest,
    };

    const next: RenderJob = {
      ...job,
      state: "succeeded",
      updatedAt: now,
      finishedAt: now,
      output,
      provenance,
    };
    this.jobs.set(jobId, next);
    return clone(next);
  }

  /** queued (cancel) or running (failure) -> failed, with a mandatory reason. */
  fail(jobId: string, input: FailInput): RenderJob {
    const job = this.requireJob(jobId);
    if (!RENDER_FAILURE_CODES.includes(input.code)) {
      throw new RenderJobError(
        `unknown failure code ${String(input.code)}; expected one of ${RENDER_FAILURE_CODES.join(", ")}`,
      );
    }
    if (!input.message || !input.message.trim()) {
      throw new RenderJobError("a failure requires a non-empty message");
    }
    if (job.state === "succeeded") {
      throw new RenderJobError(`job ${jobId} already succeeded; a failure cannot replace output`, "succeeded");
    }
    if (job.state === "failed") {
      throw new RenderJobError(`job ${jobId} already failed`, "failed");
    }
    const failed = this.recordFailure(job, input.code, input.message.trim(), input.retryable ?? false);
    return failed;
  }

  /** New queued job linked to a finished one; the old job stays terminal. */
  retry(jobId: string): RenderJob {
    const job = this.get(jobId);
    if (!TERMINAL.includes(job.state)) {
      throw new RenderJobError(
        `cannot retry job ${jobId} in state ${job.state}; only finished jobs retry`,
        job.state,
      );
    }
    return this.enqueue({ ...job.input, retryOf: jobId });
  }

  private requireJob(jobId: string): RenderJob {
    const job = this.jobs.get(jobId);
    if (!job) throw new RenderJobError(`unknown render job ${jobId}`);
    return job;
  }

  private recordFailure(
    job: RenderJob,
    code: RenderFailureCode,
    message: string,
    retryable = false,
  ): RenderJob {
    const now = this.now();
    const next: RenderJob = {
      ...job,
      state: "failed",
      updatedAt: now,
      finishedAt: now,
      failure: { code, message, retryable, at: now },
    };
    this.jobs.set(job.jobId, next);
    return clone(next);
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
