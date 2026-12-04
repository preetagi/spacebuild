---
name: carbon-pi-ticket-planner
description: >-
  Principal Product Architect workflow for Carbon-class reasoning agents to audit actual codebases
  against GTM/product goals, make Cut-vs-Fix architectural calls, de-noise MASTER_DOCUMENTATION.md,
  and author zero-collision multi-sprint tickets (with exact Owned Files, Guardrails, Workscopes,
  Positive + Negative Tests, and Autonomous Hydrogen PM orchestration contracts) that lightweight
  Hydrogen/flash build-and-test swarms can execute end-to-end without human micromanagement.
  Use whenever asked to research gaps, plan a PI/roadmap, clean up master docs, or write self-contained
  sprint tickets for autonomous execution.
---

# Carbon Principal Architect — Deep Gap Audit & Hydrogen Sprint Ticket Planner

Use this workflow when acting as a **Carbon (`pro`) Principal Product Architect** to turn founder/GTM goals or pre-launch readiness checks into a **de-noised `MASTER_DOCUMENTATION.md`** and a **zero-collision, multi-sprint ticket plan** executable autonomously by lightweight **Hydrogen (`flash`) PM + Build + Verifier agents**.

---

## Phase 1: Never Trust Docs — 3-Seam Parallel Code Audit

Documentation and `[DONE]` badges drift from reality. Before proposing goals or tickets, outline `MASTER_DOCUMENTATION.md` (`read_slices` / `ctx_execute`) and fan out **3 parallel `flash` `research` subagents** across orthogonal code seams (requiring `file:line` proof for every claim):

1. **Seam A — Production Infra, Auth, CSP, Spend Shield & DB Parity:**
   - Check `Dockerfile` + Cloud Run / deploy YAML (`$PORT` listeners on workers, missing runtime binaries like `python3`, `ingress: internal` vs `all`, `:free` dev LLM defaults leaking into prod).
   - Check **connection & spend math**: `pg.Pool.max × (web maxScale + worker maxScale) + dedicated LISTEN clients` vs DB `max_connections`; verify **every** AI route (new & legacy) enforces rate limits + daily spend caps.
   - Check **parent→child CSP inheritance** (`<iframe srcdoc>` inherits parent `script-src 'nonce-...'`!), OAuth state/token persistence across scale-to-zero (`Map` in RAM vs Postgres), SQL dialect drift (`auth.users` / `auth.uid()` on non-Supabase Postgres), and email-verification / password-reset edge cases.
2. **Seam B — Split-Brain Runtimes, Memory Cliffs & Background Durability:**
   - Check if multiple generations of chat, state, or memory run side-by-side in UI/backend (e.g., V4 + V5 clobbering drafts, `space_revisions` JSON vs `space_blocks` tables, disconnected memory stores).
   - Hunt silent `LIMIT 50` recall cliffs, unwired cron/reminder loops (`next_run_at = NULL`, `0` callers), and floating in-process Promises that become permanent `'running'` zombies when containers scale down.
3. **Seam C — GTM Claim Truth, Concurrency Data Loss, Mobile & Table-Stakes CRUD:**
   - Verify **frontend callers** exist for claimed backend features (`0`-caller telemetry `track()`, missing `onPinToCard` props, dead buttons).
   - Check multi-user concurrency (`expectedVersion` dropped in API clients, `409` caught and swallowed in editors), missing table-stakes CRUD (Rename/Delete/Archive, device photo upload vs raw URL input, CSV import), `< 768px` mobile layout traps (`touch-action: none`, fixed desktop card widths), and `/s/:token` OpenGraph unfurling.

---

## Phase 2: Principal Architect "Cut vs. Fix" Triage

Before writing tickets, eliminate accidental complexity so the team does not spend weeks finishing redundant plumbing:
- **Collapse Split-Brains:** Pick **one** canonical UI state model and **one** streaming agent pipeline; wire cross-cutting stores into it rather than maintaining dual writes.
- **Hide Unfinished Subsystems Behind Flags:** Gate half-built schedulers, sandboxes, or unconfigured OAuth providers (`ENABLE_* = 0`) instead of shipping broken tabs.
- **Guardrails First:** Lock explicit PI non-goals (e.g., `0` kernel graph churn for UI polish, `0` speculative ontology bloat, composition over new component sprawl).

---

## Phase 3: De-Noise `MASTER_DOCUMENTATION.md` (Context Hygiene)

Lightweight Hydrogen agents fail when `MASTER_DOCUMENTATION.md` exceeds ~100 KB of mixed historical specs:
1. Measure per-heading byte sizes via `ctx_execute` before editing.
2. Keep **one** `MASTER_DOCUMENTATION.md` in strict **9-section order**:
   `1. Vision & System Overview` (incl. measurable GTM OKRs) → `2. Architecture Diagram & Module Map` → `3. Module Definitions` → `4. Agent Registry` → `5. API Contracts & Schemas` → `6. Data Ownership & Storage Model` → `7. Experimentation, Flags & Sprint Plan` → `8. Infrastructure & Deployment` → `9. Change Log with Version History`.
3. Strip superseded ticket prose and stale diagrams from **Sections 1–8** (target `< 80 KB` for Sections 1–8), while **preserving Section 9's append-only Change Log 100% verbatim** and prepending the new version entry.

---

## Phase 4: Compile Zero-Collision Hydrogen Sprint Tickets

Structure the PI into **4–5 sequential Sprints** with clear dependency intervals:
- **Sprint 1:** Prod Infra, Pool/Rate/Budget Shields & Funnel Telemetry
- **Sprint 2:** Core Split-Brain Unification, Scalable Memory/Search & Sandbox/CSP Fixes
- **Sprint 3:** Core AI Quality, Persona/Prompt Caching & Editor/Flow Polish
- **Sprint 4:** Live Multiplayer, Invites/Auth Hardening, CAS Concurrency & Full CRUD
- **Sprint 5:** Viral Share Unfurling, Mobile Responsive Polish & Real Prod-Server E2E + Canary Release

### Mandatory Rules for Every Ticket (`PI<N>-S<M>-<K>`)
1. **Zero Intra-Sprint File Overlap:** Within any Sprint `SM`, `Owned Files` sets across parallel tickets **must be 100% disjoint** (`A ∩ B = ∅`) so Hydrogen `workspace: "share"` subagents never merge-conflict.
2. **Every Ticket Must Include All 6 Fields:**
   - **Owned Files:** Exact comma-separated create/edit file path allowlist.
   - **Guardrails (Do NOT Touch):** Explicit forbidden files, bundle budgets, and security/privacy invariants.
   - **Workscope:** Numbered, concrete implementation steps naming exact files, functions, endpoints, tables, and root causes—zero vague "improve X" prose.
   - **Positive Tests:** Deterministic happy-path unit/integration/E2E assertions to add.
   - **Negative Tests:** Explicit adversarial/rejection assertions (`401`/`403`/`409`/`429`, PII strip, XSS/CSP block, unverified-email hijack block, stale lease handling).
   - **Verify Commands:** Exact CLI commands to prove the ticket passes.
3. **Include the Autonomous Hydrogen PM Orchestration Contract (`§7.4`):**
   - Specify: `3` parallel Hydrogen coding subagents per Sprint → `git diff --name-only` `Owned Files` boundary check before merge → read-only Hydrogen verifier subagent running all Positive/Negative tests + build + evals + bundle budget → auto-retry (`<= 3` attempts) → advance Sprint without prompting the human → emit **one Final Build Report** + `/goal` launch prompt.

---

## Phase 5: Mandatory Plan Validation

Before concluding, run the plan validator script and baseline repo checks:

```bash
python3 .agents/skills/carbon-pi-ticket-planner/scripts/verify-sprint-plan.py MASTER_DOCUMENTATION.md
```

Confirm `0` intra-sprint file overlaps, `100%` ticket field completeness, valid 9-section order, and green repo tests. When the user wants a portable prompt for future sessions, share [carbon-planner-prompt.md](./resources/carbon-planner-prompt.md).
