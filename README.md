# sid-asset-gateway

SID asset gateway: content-addressed asset storage behind one interface,
with per-asset provenance/licence/consent metadata, per-company tenancy,
and signed public bundles versus private assets (see `docs/authz.md` for
the auth boundary map and what stays unauthenticated by absence).

## Install and test

Requires Node >= 24 (see `engines` in `package.json`).

```bash
npm ci            # or: npm install
npm test          # node --test tests/*.test.ts
npm run typecheck # tsc --noEmit
```

No third-party runtime dependencies; tests run offline against in-memory
test backends (live Blossom/Walrus credentials are not needed or used).

## Ports / network

This package binds no listener and opens no network connections itself.
Backends and the audit log are reached through the injected interfaces in
`src/`; the read-only audit listing is a local CLI (`scripts/audit-log.mjs`).
