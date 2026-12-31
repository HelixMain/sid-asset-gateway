# NOSTLINK.md — The NostLink Eco Manual (hard constraints)

**Read this before building anything in this ecosystem.** Every repo's
`AGENTS.md` points here. Detail lives in the linked docs; this file is the
short, binding layer. If code and this file disagree, this file wins —
fix the code or get the owner to amend this file. Never silently drift.

Version: 1.0 · 2026-12-30 · Owner-approved constraints, consolidated.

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

## 12. Coordination + memory layers (2026-12-31)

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
