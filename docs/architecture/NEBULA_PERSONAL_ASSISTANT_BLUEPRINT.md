# Personal Nebula Assistant — Google Infrastructure Blueprint & Shared Contracts (T1–T4)

**Last Updated:** 2026-11-30  
**Runtime Stack (Updated from Legacy Postgres-Only Draft):**
- **System of Record:** Google Cloud SQL (PostgreSQL + Drizzle ORM — 46 live tables, `src/db/schema.ts`, `dist/db/index.js`)
- **Authentication & Identity:** Firebase Authentication (`apps/fluid-workspace/firebase-auth.js`, Google Sign-In & verified Bearer JWTs)
- **Realtime Transport & Presence:** Cloud Firestore Realtime (`ai-studio-bigturd-77e10a3d-aa48-4005-abe2-f2ec1816decf`) + cursor-resumable HTTP sequence polling (`GET /api/v3/nebula/requests/:id?afterSeq=N`) so `#34` remains transport-independent until `#35` reports
- **AI Orchestration:** Server-side Google Gemini SDK (`@google/genai`, default `gemini-4-hydrogen`) + OpenRouter fallback (`apps/fluid-workspace/modules/v3/nebula-llm.js`) + deterministic zero-LLM fast paths
- **Deployment:** Google Cloud Run modular host API (`npm start`) + separately runnable worker (`npm run worker` / `apps/fluid-workspace/worker.js`) from the same codebase

---

## T1 — Capability & Ownership Map (Source-Linked)

| Capability / Entry Point | Active Shipping Route / Module | State Owner (Google Infra) | Notes & Migration Decision |
|---|---|---|---|
| **Desk & V3 Space API** | `apps/fluid-workspace/server.js` → `modules/v3/router.js` + `router-extensions.js` | Cloud SQL (`spaces`, `space_revisions`, `space_records`, `space_members`, `space_docs`, etc.) | Canonical shipping Desk API. All existing block schemas (`@space-mango/spec`) and routes preserved. |
| **V3 Nebula Chat Path (Shipping)** | `POST /api/v3/nebula/turn` → `modules/v3/nebula-orchestrator.js` + `modules/v3/nebula-tools.js` | Cloud SQL (`nebula_threads`, `nebula_messages`, `v3_subagent_jobs`) | Retain with rollback switch (`NEBULA_V5_ENABLED`). Unified Personal Nebula endpoints mount at `/api/v3/nebula/requests*`. |
| **Legacy V2 Nebula Agent Path** | `apps/fluid-workspace/agents/nebula-agent.js` + `nebula-host.js` | Legacy session memory / workspace tools | Kept untouched for compatibility; new Personal Nebula Coordinator (`modules/nebula-core/coordinator.js`) adapts V3 tools & builder behind shared contracts rather than deleting legacy code prematurely. |
| **App Builder & Block Routing (`#23`, `#24`)** | `modules/v3/intent-block-router.js` + `modules/v3/builder.js` | Cloud SQL (`spaces`, `space_revisions`) | Reused directly by Personal Nebula (`T12`, `T14`). 140/140 routing evals green; full block catalog retained. |
| **Progressive Preview (`#34`, `#35`)** | `nebula_request_events` (`seq` cursor) + `nebula_jobs.checkpoint_json` | Cloud SQL + optional Cloud Firestore broadcast | Transport-independent (`T13`); client reconnects via `afterSeq` cursor or current snapshot without relying on a live browser stream. |
| **Sub-Agent Runtime & Usage** | `modules/v3/subagent-runtime.js` + `modules/nebula-core/store.js` | Cloud SQL (`ai_usage_ledger`, `nebula_usage_ledger`) | Unified under `request_id` parent attribution (`T3`, `T21`). |
| **App-Private Python Runtime (`#4`, `#17–#21`)** | `modules/v3/store/runtime.js`, `runtime-sandbox.js`, `runtime-boundary.js` | Cloud SQL (`space_runtime_artifacts`, `space_runtime_runs`) | Separate release gate (`#21`); strictly Owner/Editor only. |

---

## T2 — Request, Durable Job, Event & Fencing Contract

1. **Identity & Idempotency:**
   - Every mutation/assistant request accepts `clientRequestKey`, derives `actor` strictly from Firebase Auth (`principal.subject`), and persists into `nebula_requests` **before acknowledging long work**.
   - Unique index `UNIQUE (actor_user_id, client_request_key)` enforces idempotency:
     - Same actor + same key + same canonical `payload_hash` → returns existing request snapshot (`deduplicated: true`).
     - Same actor + same key + **different** `payload_hash` → rejects with `409 IDEMPOTENCY_PAYLOAD_MISMATCH`.
2. **State Machine:**
   - Request states: `queued` → `clarifying` | `running` | `awaiting_confirmation` → `committing` → `completed` | `failed` | `conflict` | `cancelled`.
   - **No success event is ever emitted before the associated Cloud SQL commit.**
3. **Durable Job Queue & Lease-Generation Fencing:**
   - Request + initial event + job insert atomically in one transaction.
   - Worker claims jobs atomically (`FOR UPDATE SKIP LOCKED` in Cloud SQL), increments `lease_generation`, sets `lease_expires_at`, and releases the DB connection during external provider calls.
   - Final commit verifies `lease_generation` matches the claimed token, checks `cancel_requested_at IS NULL`, and verifies `expected_base_revision_id` matches head revision before committing (stale lease → rejected with `STALE_LEASE_GENERATION`; stale revision → `409 REVISION_CONFLICT`, preserving last committed revision & records).
4. **Separate Capacity Lanes & Sizing Formula:**
   - Lanes: `interactive` (reserved slots, default `2`), `build`, `routine`.
   - Sizing formula: `occupied_slots = peak_jobs_per_sec * mean_job_duration_sec + burst_headroom`, capped by Cloud SQL pool size, provider concurrency (`NEBULA_PROVIDER_MAX_CONCURRENCY`), and token throughput.
   - Move from Cloud SQL queue to Google Cloud Tasks / Pub/Sub only when multi-instance measurements show queue age or dispatch contention threatens latency targets.

---

## T3 — Efficiency Baseline & Versioned Pricing Contract

- Every model attempt (including retries, routing, retrieval summaries, failed attempts, and child worker jobs) records a row in `nebula_usage_ledger` linked to `request_id` and `job_id`.
- Pricing status is explicitly labeled:
  - `known`: exact per-1M-token rate from versioned `MODEL_PRICING_TABLE` (`v1-2026-11`).
  - `estimated`: provider returned usage without exact model rate.
  - `unknown`: provider omitted usage or unrecognized model (`cost_microcents = 0`, counted separately—never hidden).
- Cost numerator includes **failed and repaired attempts**; denominator is **successful user outcomes** per intent.
- Deterministic fast paths handle known explicit actions, greetings, attention summaries, routine toggles, and matched Space lookups at **$0 LLM cost**.

---

## T4 — Dual-Grant Permissions, Provenance & Space Closure Semantics

1. **Dual-Grant Access Control:**
   - For any Space owned by User A and shared with User B, assistant access requires **BOTH**:
     1. `owner_share_enabled = true` (Owner A's sharing grant)
     2. `recipient_assistant_enabled = true` (Recipient B's assistant-use grant)
   - Enforced by host code at **retrieval time** AND re-checked immediately **before effects, publication, or routine execution**.
2. **Provenance & Instant Revocation:**
   - Every derived summary/memory row in `nebula_derived_context` stores `source_space_id`, `source_record_id`, `ownership_kind` (`user_preference` vs `space_derived`), and `provenance_json`.
   - Revoking either grant sets `revoked_at`, immediately blocks reads & in-flight results, invalidates (`invalidated_at = NOW()`) all `space_derived` context rows sourced from that Space for that recipient, and pauses/blocks subsequent routine runs for that recipient/Space — while preserving `user_preference` memories owned by the user!
3. **Space Closure Semantics:**
   - Closing an owned Space marks it `closed` (removed from active Desk/search) while **retaining all records, revisions, and user-owned personal context**.
   - The owner may `reopen` the Space at any time or separately delete records/memories.

---

## T20 — First External Connector Contract (Google Calendar Read-First)

- Connectors expose scoped OAuth grants (`read` vs `approved_write`), inspectable status, and immediate revocation.
- **No OAuth access tokens, refresh tokens, or client secrets ever enter model context.**
- Proposed first external extension after `#32` consumer readiness: Google Calendar read-only (`calendar.readonly`) for daily attention briefings; external writes and outbound communication strictly require `T10` host confirmation.
