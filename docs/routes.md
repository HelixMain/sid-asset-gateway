# Route decision: asset storage (2026-12-14)

Licences do not block this repo's build/tests; paperwork is Bino's.

- **Free/local default**: in-memory/test backends ship in-repo
  (`src/backends/in-memory.ts`) and Blossom/Walrus adapters are behind
  the same interface (`src/backends/blossom.ts`, `walrus.ts`,
  `src/mapping.ts`). Content addressing and the consent gate are
  route-independent.
- **Premium/backup override**: durable backup targets (e.g. R2/B2,
  SeaweedFS) are registry/operator-selected behind the mapping layer,
  declared `enabled: false` until configured, credentials as vault
  references only — never keys in code/docs/logs, and a backend
  reference is never resolved to a credential (§13 tests).
- Per-company tenancy, quota/metering hooks and signed public bundles
  apply identically on every route; swapping a backend changes storage,
  not identity or consent state.
