# AGENTS.md — sid-asset-gateway (NostLink)

Before building anything here, read [NOSTLINK.md](NOSTLINK.md) — the binding
NostLink eco manual (hard constraints). If code and NOSTLINK.md disagree,
NOSTLINK.md wins. SID satellite: content-addressed asset storage for SID.

Hard rules that apply in this repo:

- Per-client universal schema/template; every agent has its OWN
  npub/pubkey, inbox, phone page, Mesh contact, and caller route. Shared or
  demo identity across tenants is a defect.
- Null fails closed: never fall back to NostLink's CARD, another company's
  data, or a demo identity. Never invent prices, terms, contacts, or hours.
- No vendor/model names in public-facing text. No legacy HelixMain/iadooh/
  omokoda public branding. Palette: ink `#0B2E35`, coral `#FF5A3C`,
  amber `#FFC24B`, paper `#F7F3EA`.
- Secrets never in chat, logs, repos, or public pages. Archive before deleting.
- All NostLink work pushes to the HelixMain GitHub account; reconcile remote
  HEAD before pushing (fast-forward only). QA gate: builder + separate
  security/anti-slop checker before anything is called done.
