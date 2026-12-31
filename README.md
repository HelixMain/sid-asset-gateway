# sid-asset-gateway

> **NostLink** — part of the NostLink ecosystem. Read [NOSTLINK.md](NOSTLINK.md) (the binding eco manual) and [AGENTS.md](AGENTS.md) before building anything here. Brand palette: ink `#0B2E35` · coral `#FF5A3C` · amber `#FFC24B` · paper `#F7F3EA`.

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

Checked locally on 2026-12-28 on Node v22.14.0: `npm test` at `2026-12-28T14:14:20Z`, 27 pass, 0 fail; `npx tsc --noEmit` at `2026-12-28T14:14:22Z`, exit 0. `package.json` declares Node `>=24`; the host ran the suite because the test script passes `--experimental-strip-types`.

## Staging E2E

In-memory backends only. No Blossom or Walrus request. The key stays in the process and is not printed. Embodiment fields are not written into the manifest.

```sh
cd /opt/helixmain/repos/sid-asset-gateway
date -u +%Y-%m-%dT%H:%M:%SZ
node --experimental-strip-types --input-type=module <<'JS'
import { randomBytes } from "node:crypto";
import { AssetGateway } from "/opt/helixmain/repos/sid-asset-gateway/src/gateway.ts";
import { InMemoryBackend } from "/opt/helixmain/repos/sid-asset-gateway/src/backends/in-memory.ts";

const plaintext = new TextEncoder().encode("local-e2e-fixture");
const key = new Uint8Array(randomBytes(32));
const gateway = new AssetGateway({
  backends: [
    new InMemoryBackend("blossom", () => 1700000000),
    new InMemoryBackend("walrus", () => 1700000000),
  ],
  keyProvider: { async getKey() { return key; } },
  keyId: "local-e2e-key",
  now: () => 1700000000,
});
const { ref, manifest } = await gateway.store({
  assetClass: "reference_sheet",
  plaintext,
  contentType: "text/plain",
});
const back = await gateway.retrieve(ref);
const match = Buffer.from(back.plaintext).equals(Buffer.from(plaintext));
const manifestText = JSON.stringify(manifest);
const forbidden = ["head_params_hash", "body_params_hash", "expression_map", "consent_ref", "private_key", "password"];
const present = forbidden.filter((name) => manifestText.includes(`"${name}"`));
const locations = ref.mapping.locations.map((item) => item.backend).sort();
const ok = match && back.verified === true && present.length === 0 && locations.join(",") === "blossom,walrus";
console.log(JSON.stringify({
  ok,
  locations,
  verified: back.verified,
  plaintextMatch: match,
  embodimentFieldsInManifest: present,
  liveNetwork: false,
}));
process.exit(ok ? 0 : 1);
JS
```

Result at `2026-12-28T14:14:26Z`, exit 0:

```json
{"ok":true,"locations":["blossom","walrus"],"verified":true,"plaintextMatch":true,"embodimentFieldsInManifest":[],"liveNetwork":false}
```

## Owner-only

- **TBD-owner:** live Blossom and Walrus servers. Reason: no credentials were used. The local path uses in-memory doubles.
- **TBD-owner:** whether `engines.node` should stay `>=24`. Reason: this host is v22.14.0, and the test script relies on the experimental type-stripping flag.

## Ports / network

This package binds no listener and opens no network connections itself.
Backends and the audit log are reached through the injected interfaces in
`src/`; the read-only audit listing is a local CLI (`scripts/audit-log.mjs`).
