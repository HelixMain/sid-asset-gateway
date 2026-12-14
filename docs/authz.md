# sid-asset-gateway — authorisation map (§13)

The gateway is a **library, not a service**: no HTTP surface, no sessions, no
tokens. What it does enforce is a consent boundary, a key-reference boundary and
a per-SID attachment ledger. Callers supply `sidId` and `keyId` in-process, so
this map is honest about which checks exist and which cannot exist here.

| # | Entry point | File:line | Check performed | Test |
|---|---|---|---|---|
| 1 | `AssetGateway` constructor | `src/gateway.ts:113` → `assertKeyReference` at `src/gateway.ts:73` | `keyId` must be a reference, not key material (scheme or name; literal prefixes, whitespace, 64-hex and 43-44 base64 values refused) and the value is never echoed | `tests/authz.test.ts` "a literal credential as keyId is refused…" |
| 2 | `ConsentGate.attach` | `src/consent.ts:101` `validateConsent` | consent record required, correct kind, subject must equal the target SID (`:121`), valid past timestamp, not future-dated (`:131`), authorising party and scope present, scope covers the use | `tests/consent.test.ts` (14 rejection cases) |
| 3 | `ConsentGate.attach` | `src/consent.ts:159`, `:164` | revoked consent refused; expiry re-checked at attach time | "revoked consent is refused", "expired consent is refused" |
| 4 | `ConsentGate.assertStillCovered` | `src/consent.ts:229` | consent re-validated before a later render, not just at attach | "consent expiry is re-checked on use" |
| 5 | `ConsentGate.list` | `src/consent.ts:216` | per-SID ledger: another SID sees an empty set, a refused attach leaves no entry, `list` returns a copy | `tests/authz.test.ts` "another SID's consent authorises nothing…" |
| 6 | every refusal | `src/consent.ts` messages | the error names the reason and the SID subject; it never prints `grantedBy` or the consent text | same test asserts the authorising party is absent |

## Unauthenticated by absence (named, not invented)

- **No tenant model.** There is no company/tenant id in the gateway, so a
  "foreign tenant asset request" cannot be tested without inventing one. The
  boundary that does exist is per-SID: an attachment is keyed by `sidId`, and a
  consent for SID A never authorises SID B.
- **No HTTP endpoints.** Consent and asset routes over HTTP are a future surface
  (blocked with the rest of the Phase 6 acceptance). When they land they need
  the same consent gate plus tenant scoping; today there is no endpoint to
  protect.
- **No credential resolution.** `keyId` is handed to the caller's `KeyProvider`;
  this repo never resolves `vault:`/`env:`/`kms:`/`file:` references. Rotation
  of the key is the provider's act and is not represented here.
