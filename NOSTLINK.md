# NOSTLINK.md — The NostLink Eco Manual (hard constraints)

**Read this before building anything in this ecosystem.** Every repo's
`AGENTS.md` points here. Detail lives in the linked docs; this file is the
short, binding layer. If code and this file disagree, this file wins —
fix the code or get the owner to amend this file. Never silently drift.

Version: 1.1 · 2026-12-31 · Owner-approved constraints, consolidated.
(v1.1: Crucible verification layer adopted behind the QA gate, §8/§12;
Mycelium pattern mining §13, auto-apply OFF, no cycle timer.)

## 1. What NostLink is

AI-integration company, travel/hospitality first. Core product: a
versioned, hash-chained `CARD.md` — a dumb, owner-confirmed source of
truth any agent can read. The CARD holds no agent. SID is the separate
identity layer (one specialist per use case, no personality swapping).
Doors: QR/WebRTC thin router, Mesh, Phone. Iranti is the per-agent
private memory layer (recall, A2A grants, dream digests; MCP
`memory_*` tools), keyed to the agent npub; imported identities use
external owner-only key files — secrets never enter the Iranti DB.
Repo lead: SID lead. HQ (OpenBot on Contabo) is
the office/factory; proven agents duplicate into client instances.
Revenue target: 5 clients × $500 profit, then $10k/month.

## 2. Per-client universal schema/template — THE hard constraint

Everything is **one universal template, customized per client**:

- **Schema** = the contract: every tenant agent MUST have its own
  values for identity, voice, greeting, escalation, booking, specialist
  routes, doors, capabilities. Defined by CARD + `tenant_config.py`
  (`build_tenant_config(card)` in agent-voice).
- **Template** = the builder that stamps out each client's instance
  from the schema (landing, book, tour, caller, phone, mesh, directory
  card generators).
- **Per-agent identity, never shared:** every agent has its OWN
  npub/pubkey (its signature), inbox, phone page, Mesh contact, caller
  route. Caller dials the agent's npub directly. Shared/demo identity
  across tenants is a defect, full stop.
- **Null fails closed.** A missing tenant value means take-a-message /
  refuse / show null. It NEVER falls back to NostLink's CARD, the
  owner's phone number, another company's data, or a demo identity.
  Unknown tenant = refused, no tool runs.
- Generators MUST fail the build on missing tenant identity instead of
  defaulting. QA MUST check tenant output contains no other tenant's
  npub/phone/name.

## 3. CARD rules

- Draft = untrusted. Only owner-confirmed is truth.
- Null price stays null. Never invent prices, terms, contacts, hours.
- Inferred data never overwrites owner-confirmed. Contradictions open
  owner questions (Card Steward); resolution bumps version + hash chain.
- Public/private layers: public CARD/book customer-safe; private layer
  (scorecard detail, constraints, claims provenance) off web root,
  authenticated delivery at claim.
- Personal data/payment stay with the customer's agent, never in CARD.

## 4. Tiers (locked 2026-12-29 — only current prices)

| Tier | Price | Setup | Voice min | Shape |
|---|---|---|---|---|
| Base | $100 | $100 | 250 | phone agent, CARD, QR+directory, DNA book, escalation, missed-call text-back |
| Social | $299 | $299 | 500 | + digital footprint, daily post, 4 videos/mo, monthly scrape, review replies |
| Avatar/Growth | $500 | $500 | 1,000 | + custom voice/avatar, 12 videos/mo, weekly scrape, OpenBot instance |
| Business | $1,500 | $500 | 2,000 | + full CRM/ops, daily video, SID specialists/mascot |
| Enterprise | custom | custom | custom | no public price, never promise |

First/grandfathered clients: free onboarding. AutoPay −5%. Overage
25/20/15/12¢/min, human $1.50/min. Per-client accounts, never pooled.
Old Lean/Assistant/Full/Elite prices are dead — grep them out.
Phone service = tier 1, social = tier 2, full business = top tier.

## 5. Doors and routing

- Surfaces: nostlink / directory / mesh / phone / caller
  (`.nostlink.duckdns.org`, DuckDNS until domain purchased).
- Main ↔ Directory only. Phone/Caller/Mesh interlink. Per-company
  doors from the directory card: Main · DNA book · 3D Tour · Caller ·
  Phone · Mesh. Header Menu dropdown only — no Doors tab, no bottom
  bar, no public CARD/API tab.
- Every company: own landing (distinct, DNA palette/imagery), DNA
  book, agent, CARD, caller, phone, mesh, tour. Every link clickable
  to its actual destination. No identical stub pages.
- QR/WebRTC = thin CARD router: ~3-min cap, MCP handoff tools only,
  never does specialist work itself. **Anti-spam/rate-limit LAST**,
  only on owner word (owner tests by spamming; never lock him out).
- Humans keep their own SIP line; agent identity is npub/SID, gateway
  bridges to PSTN. Mesh needs no app download — browser/PWA + relay
  membership (closed relay, invite-claim, never open publicly).

## 6. Voice and agent behavior

- Greet as the tenant's AI assistant naturally, volunteer nothing,
  pricing only when asked, confirm a deal only if accurate, never
  invent, fail closed. English-only WebRTC/video for now.
- Natural flow is ours to tune: contractions, brief acknowledgments,
  one question at a time, answer-first-then-stop, filler before tool
  calls, pinned VAD, per-tenant voice from CARD.
- Tools declared only when enabled for that tenant; disabled tool
  execution refused server-side. Escalation: tenant's own number or
  recorded callback — never promise a live human pool until contracted.
- Booking only when CARD `booking.confirmed` + confirmed URL/backend;
  otherwise fail closed to message. `doors.book` is the flipbook.

## 7. Public surface rules

- **No vendor/model names publicly** (voice, model, relay, runtime):
  "Voice door — online", "Phone bridge", "NostLink relay". Check
  live API-rendered strings, not just static HTML. Legally required
  attribution is the only exception.
- No HelixMain/iadooh/omokoda public branding; legacy hosts 301 to
  canonical. One DNA-pack logo/namespace/palette everywhere
  (ink #0B2E35, coral #FF5A3C, amber #FFC24B, paper #F7F3EA).
- Demo/unclaimed labeled as such; prices null; nothing sent to
  prospects/partners without explicit owner approval per batch/target.
- Tour pages are photo fallback until real 3D (splat/360) exists —
  never call them 3D walkthroughs. Splat = tour-pipeline submodule,
  never a standalone app; specify before building.

## 8. Build discipline

- **Check what exists first** — repos, templates, DNA pack, HQ seats,
  held access (root SSH, logins, credits). Never freestyle a
  replacement when a branded template exists. Never duplicate apps.
- **Specify before building** anything new: home, reused components,
  integration points. Brainstorming ≠ build authorization.
- **QA gate:** builder uses anti-slop/UI-UX/specialist modules, then a
  SEPARATE security/anti-slop checker verifies formatting, layout,
  links, tenant isolation before done. Checker ≠ builder. No slop out.
  **Crucible makes the verdict falsifiable (adopted 2026-12-31):**
  builder asserts each done-claim with an executable falsifier
  (`claim.build`, kind 47001; vacuous falsifiers refused); checkers
  commit blind first (47008, ALL commitments before ANY reveal —
  sequential commit-reveal caps `n_eff` ≈2.16 and never reaches
  Supported), then probe + attest signed with `blind_nonce` (47002).
  Gate = **3 fresh independent checkers** (2 fresh reach only
  `n_eff` ≈1.96 < `min_n_eff` 2.0; 2 suffice only with earned
  calibration). Same model/host/transcript = discounted toward one
  witness. Only resolve verdict **`Supported`** may be reported done;
  `Contested` → back to builder with dissent, `Insufficient` = gate
  never ran, `Decayed` = recheck. Enforce mechanically:
  `crucible/nostlink/scripts/qa-gate-check.py` exits 0 only on
  Supported, fail-closed otherwise. Flow doc:
  `crucible/docs/nostlink-qa-gate.md`. Never set
  `CRUCIBLE_ALLOW_DEMO_KEYS` in HQ seats; agents sign with own keys.
- **Definition of done:** AAA+ enterprise, turnkey, wired end-to-end,
  tested live, committed, secret-swept, pushed (reconcile remote HEAD
  first — gh-push rewrites SHAs), owner real-phone proof for caller/
  mesh/phone. Staging/synthetic/packet ≠ done; say so plainly.
- Secrets: never in chat, logs, repos, or public pages. Archive before
  deleting. Two GitHub accounts never conflated (HQ = HelixMain,
  Muse = cryptonomicsed-byte). **ALL NostLink work pushes to the
  HelixMain account (owner rule 2026-12-31); anything pushed to
  cryptonomicsed-byte must also be pushed to HelixMain.**
  cryptonomicsed-byte is personal/other repos only. NostLink on Contabo is the only
  OpenBot instance; Helixmain/Techgnosis instances are gone, no rebuild.
- Specialist modules: consolidated canonical modules (one anti-slop,
  one UI/UX, per-language) loaded into SID — installation is not
  invocation; prove use.

## 9. Build order

CARD first (boring, structured, reliable) → per-agent identity/doors →
harden SID → avatar. Prove/harden DNA + CARD first: that's the moat.
Partners after a paying pilot. Heavy-AI companies get the
complementary angle (QR/mesh/directory/standard), not replacement.

## 10. Detail docs (read before the relevant work)

- CARD protocol bible: `CARD-BIBLE.md` (client kit) — protocol only.
- DNA book format: `~/workspace/custom-skills/dna-book/SKILL.md`,
  `TEMPLATE-SPEC.md` (nostlink-dna-portfolio).
- Tiers/economics: `tier-map-2026-12-29.md`, `tier-full-map-2026-12-29.md`,
  `tier-exact-costs-2026-12-29.md` (client kit).
- Checklist: `full-checklist-2026-12-29.md` (client kit).
- HQ packets: `Shared/Library/` on Contabo — evidence, not canon;
  verify live before quoting. Gate counts conflict; never quote a
  bare fraction without naming the list.
- Memory: `~/MEMORY.md` + `~/memory/topics/` detail files.

## 11. Owner gates (never self-approve)

Spending, signups/terms, publishing, contacting people, credentials,
KYC, legal/payment decisions, VoiceBit submission, outreach batches,
domain purchase, anti-spam enablement, relay opening. Everything else
necessary: just do it, silently, and report what still needs doing.

## 12. Coordination + memory + verification layers (2026-12-31)

- **Waggle** (`HelixMain/agentic-waggle`, Contabo
  `/opt/helixmain/repos/agentic-waggle`): live stigmergic coordination —
  sniff/claim/mark/release/dance, decaying traces. Daemon `waggled`
  loopback-only `127.0.0.1:7779` (`helix-waggled.service`, journal
  `/opt/helixmain/data/waggle`), never public. MCP bridge
  `mcp/waggle_mcp.py` (11 tools, `WAGGLE_URL=http://127.0.0.1:7779`).
  Agent IDs = per-agent npubs; HQ seats `hq://seat/<slug>` until minted.
  Resources MUST be `nostlink://hq/...` or
  `nostlink://tenant/<slug>/...` — never cross tenant prefixes, unknown
  tenant fails closed. Loop: sniff → claim → work → mark → release.
  Traces decay: never prices/PII/secrets/owner-confirmed facts in Waggle.
  `cryptonomicsed-byte/waggle` (token bounty market) is archived/dead —
  Bondhive is that lane's successor; do not revive.
- **Iranti**: durable per-agent memory/recall + A2A grants (separate
  layer, wiring in progress). CARD = truth, SID = identity,
  Waggle = live coordination, Iranti = memory. No layer substitutes
  for another.
- **Crucible** (`HelixMain/crucible`, Contabo
  `/opt/helixmain/repos/crucible`): verification/falsification layer
  behind the QA gate (§8) — builder asserts with an executable
  falsifier (kind 47001), separate checkers commit blind (47008,
  all commits before any reveal) then attest (47002), resolve gates
  done; only `Supported` is done, 3 fresh independent checkers
  required, `n_eff` discounts same-model herding. Roster policy
  `nostlink/policy.json` (13 registry agents, `min_n_eff` 2.0,
  verified-blind required, owner = oracle authority kind 47010;
  regenerate roster on mint/retire). Kinds 47001–47010 live on the
  closed relay via allowlist patch
  `nostlink/buzz-crucible-allowlist.patch`; patched image
  `nostlink/buzz:0.4.0-crucible` deployed 2026-12-31 (live probe
  10/10, rollback = stock image tag; deploy notes
  `docs/buzz-allowlist.md`). If publish fails, keep the signed log
  locally and fail closed. MCP server `mcp/crucible-mcp.mjs` for
  checker seats. CARD = truth, SID = identity, Waggle =
  coordination, Iranti = memory, Crucible = entitled-to-believe.
  No layer substitutes for another.

## 13. Mycelium — pattern mining (2026-12-31)

- **What:** agents leave traces; miners surface recurring workflows,
  failure bursts, cross-agent patterns; findings wait for review.
  CARD = truth, SID = identity, Waggle = live coordination,
  Iranti = memory, Mycelium = pattern mining. No layer substitutes.
- **Live:** https://mycelium.nostlink.duckdns.org/ — owner-only basic
  auth (user `owner`, password root-only
  `/root/.nostlink-mycelium-basic-auth.txt` on Contabo, rotated
  2026-12-31), gateway loopback-only `127.0.0.1:8811`
  (`helix-mycelium.service`, DB `/opt/helixmain/data/mycelium/`),
  never public without the auth edge. DuckDNS wildcard covers the
  subdomain; no new DNS record needed.
- **Auto-apply OFF by default (hard rule):** a cycle never applies a
  finding unless the operator opts in with `--auto-apply` or
  `MYCELIUM_AUTO_APPLY=1`. Skipped high-confidence findings report as
  `auto_apply_skipped`. No cycle timer is enabled; enabling one keeps
  `MYCELIUM_AUTO_APPLY=0` unless owner says otherwise. Cycle-timer
  proposal (NOT enabled, owner decision pending):
  `mycelium-cycle-proposal-2026-12-31.md` in the QA-gate workspace
  packet / HQ packet — proposal only until owner says enable.
- **Tenant isolation (hard rule):** every trace/finding carries a
  `tenant` (default `nostlink`, `MYCELIUM_TENANT`); agent npub rides
  in `agent`. Reads, gateway lists, and mining are tenant-scoped —
  cross-tenant mining must never leak one client's patterns to
  another. `tenant="*"` is explicit internal all-tenants only.
- **Trading trimmed:** dashboard wallets/picks/pools/council/
  on-device/wallet-AR views deleted; gateway council/picks/
  pool-health/predictions/wallet/token/vetoes routes removed;
  trading miners deregistered — only the 4 agent-ops miners run
  (recurring_workflow, anomaly, cross_agent, opportunity). Trading
  modules remain in-tree unregistered; do not re-register without
  owner word.
- **Repos:** `HelixMain/mycelium` (private, creation+push packet in
  HQ Handoffs `mycelium-push-packet-2026-12-31.md`, HEAD `837b375`)
  + `HelixMain/mycelium-tools` (substrate, HEAD `c9628af`).
  Contabo clones `/opt/helixmain/repos/mycelium{,-tools}`.
  NostLink palette (ink/coral/amber/paper), no vendor/model names
  on public surfaces.
