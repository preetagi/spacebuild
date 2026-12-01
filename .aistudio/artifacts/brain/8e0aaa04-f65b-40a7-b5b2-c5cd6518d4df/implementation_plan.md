# Agent-First Personal Nebula & Unified Contextual Memory

Shift Space Mango's Personal Nebula from manual management forms to a true **agent-first spatial workbench** ("Iron Man Holotable for everyone") in the existing light Desk theme — where Nebula conversationally creates, runs, and manages routines, contextual memory, shared-Space access, and connectors via interactive Cards, while Settings serves purely as a quiet inspection and override layer.

## User Review & Critical Decisions

> [!IMPORTANT]
> The three core product choices below were confirmed during clarification and govern this plan. Please review and approve before implementation begins.

- **Confirmed Decision 1 — Agent-First Control Model**: Nebula manages routines, contextual memory, shared-Space access, and connectors directly through natural chat and live interactive Desk Cards; Settings is demoted to a quiet secondary sheet strictly for inspecting, pausing, revoking, or adjusting what Nebula configured.
- **Confirmed Decision 2 — Unified Contextual Memory**: Unify Space Mango's bi-temporal memory graph (episodes, supersession, secret/PII redaction, synonym/trigram + graph-edge recall) with provenance-tracked derived context (`sourceSpaceId` and `ownershipKind`) plus automatic conversational extraction on every turn.
- **Confirmed Decision 3 — Light Theme Preservation**: Keep the current warm light Desk visual theme intact and upgrade only the agent-driven conversational flows, inline interactive Action Cards, and quiet Settings reconfiguration sheet.
- **Confirmed Operational Default — LLM Provider Routing**: Keep **OpenRouter** (`nvidia/nemotron-3.5-super-vl:free`) as primary during development with **Google Gemini** (`gemini-4-hydrogen`) as automatic backup, flipping to Gemini primary with OpenRouter Nemotron backup in production (`NODE_ENV=production` or `NEBULA_PRIMARY_PROVIDER=gemini`).

---

## 1. Overview & Core Concept

- **What It Does**: Users talk to Nebula in plain everyday language to organize their life, and Nebula handles the underlying mechanics automatically — extracting and updating personal context, setting up recurring summaries, scoping which shared Spaces it may read, checking connector boundaries, operating on records, and building or upgrading Spaces live on the Desk.
- **Target Audience / Persona**: Everyday novice users who want an approachable, calm personal assistant on a spatial desk without learning workflow builders, cron syntax, database schemas, or permission matrices.
- **Key Value**: Zero manual setup friction. Instead of filling out forms to configure routines, memories, or access rules, the user simply states their intent (*"Summarize what's due every weekday morning"*, *"Actually I switched to vegetarian"*, *"Stop using Ravi's grocery list in my briefings"*), and Nebula executes or presents a clean one-click confirmation Card right in the flow.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Conversational Routine Management (Agent-Owned)**
   - User types *"Check what needs my attention every morning at 8am"* in the Nebula Bar or Chat.
   - Nebula parses the cadence and purpose, stages the routine (disabled until explicitly confirmed), and renders an inline **Routine Action Card** right inside Chat with a single **Enable routine** / **Not now** decision.
   - Saying *"Pause my morning check"* or *"Run my morning check now"* immediately pauses or executes it and returns a crisp status card with deduplicated run confirmation.

2. **Automatic Contextual Memory & Supersession (Agent-Owned)**
   - User says *"Remember I prefer concise bullet updates and I'm vegetarian"* during normal conversation.
   - Nebula automatically strips any secrets/PII, stores a provenance-tagged memory episode plus structured subject-relation-object graph edges, and displays a quiet inline **Remembered** card with a one-click **Forget** button.
   - Later, when the user says *"Actually I switched to vegan"*, Nebula automatically supersedes the prior vegetarian episode (retaining bi-temporal history without polluting active recall) and uses the updated preference in future briefings and answers.
   - Asking *"What do you remember about me?"* surfaces an interactive **Memory Summary Card** where any item can be forgotten inline.

3. **Conversational Access & Space Lifecycle (Agent-Owned)**
   - User says *"Revoke Ravi's assistant access to Grocery Space"* or *"Don't use the shared Trip Space in my summaries"*.
   - Nebula enforces the dual-grant rule (owner sharing grant + recipient assistant-use grant), gates consequential sharing actions with a one-click **Host Confirmation Card**, and upon revocation immediately blocks reads, invalidates all `space_derived` memory episodes/edges for that Space, pauses dependent routines, and keeps personal `user_preference` memories intact.

4. **Connector Awareness & Boundary Enforcement (Agent-Owned)**
   - User asks *"Can you check my Google Calendar?"* or *"Connect my calendar"*.
   - Nebula replies with a clear **Connector Card** explaining the read-first Google Calendar boundary, confirming that external credentials never enter model prompts and any future external writes require explicit confirmation.

5. **Quiet Settings Reconfiguration Sheet (Secondary Override)**
   - The prominent `"Controls"` button is removed from the Nebula Bar and Chat Header so the Desk remains uncluttered and agent-first.
   - Inside `Space Menu → Space Settings → Agent Settings`, a clean secondary sheet lets users inspect and adjust existing routines (pause/resume/run), forget memories, revoke Space access, close/reopen owned Spaces, and inspect connector policies without acting as a primary creation wizard.

### Visual Identity & Theme

- **Aesthetic Direction**: Warm, calm, light-mode spatial workbench — preserving Space Mango's existing Desk look and feel while upgrading agent responses into tactile, scannable interactive Cards.
- **Color Palette & Mood**: Preserves existing light Desk CSS tokens (`--sm-canvas`, `--sm-surface`, `--sm-ink`, `--sm-ink-muted`, warm mango/amber primary accents, crisp slate borders, rose accents strictly for destructive/revocation actions) with WCAG AA text contrast across all Cards.
- **Typography & Hierarchy**: Clean sans-serif hierarchy with semibold 13–14px Card titles, relaxed 12–13px plain-English body copy, unboxed inline metadata separated by `·` (zero static pill clutter), and `tabular-nums` on timestamps and counts.
- **Component Styling & Layout**: Single-elevation rounded cards (`rounded-xl border border-slate-200 bg-white`), zero decorative left accent stripes (`border-l-4`), zero fake telemetry or health bars, and direct primary/secondary action buttons inside every Agent Action Card.
- **Interactive Feedback & Motion**: Subtle inline spinner during active agent execution with a live `preview.checkpoint` progress line and one-click Cancel, optimistic UI feedback when confirming/forgetting/pausing inline, and calm banner notices on state transitions.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1 — Agent Intent Routing for Routines, Memory, Access & Connectors**
  - *Chosen Approach*: Extend the deterministic-first Personal Nebula coordinator with dedicated agent intents (`manage_routine`, `manage_memory`, `manage_access`, `inspect_connectors`) plus automatic passive memory extraction on conversational turns, returning structured `cardType` payloads for inline Chat rendering.
  - *Why*: Fast, zero-latency deterministic execution for unambiguous commands (lower token spend, predictable safety gates), with OpenRouter Nemotron / Gemini synthesizing natural replies enriched by recalled contextual memory.
  - *Alternatives Considered*: Pure LLM tool-calling loop for every turn — passed over as default because deterministic intent guards prevent missed confirmation gates and reduce latency/cost on everyday commands.

- **Decision 2 — Unifying Temporal Graph Memory with Provenance Context**
  - *Chosen Approach*: Bridge `memory_episodes` + `memory_edges` (bi-temporal supersession, secret/PII redaction, synonym/trigram + edge-boosted recall) with `nebula_derived_context` (Space provenance and dual-grant revocation cleanup) inside a single unified memory service invoked by the Personal Nebula coordinator.
  - *Why*: Gives Nebula rich temporal recall (knowing *what changed* when a user updates a preference) AND strict privacy isolation (revoking a shared Space immediately cleans every Space-derived memory across both stores while preserving personal preferences).
  - *Alternatives Considered*: Deploying `pgvector` HNSW embeddings immediately — deferred so zero new PostgreSQL extension/DDL risk is introduced while keeping the recall interface cleanly extensible to vector scoring later.

- **Decision 3 — Demoting Manual Forms to Quiet Reconfiguration Settings**
  - *Chosen Approach*: Remove manual creation forms from the primary Desk workflow and keep Settings focused on inspecting/adjusting active state (toggle, forget, revoke, close/reopen), while all creation and everyday changes flow through Nebula Chat & interactive Cards.
  - *Why*: Directly fulfills the "Iron Man Holotable for everyone" vision — novice users talk to their assistant instead of configuring admin dashboards, while power users still have a clean audit/override panel in Settings.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Flow

```
┌─────────────────────────────────────────────────────────────────────────┐
│                       Space Mango Light Desk UI                         │
│                                                                         │
│  ┌──────────────────────────────┐   ┌────────────────────────────────┐  │
│  │  Nebula Bar & Chat Sidebar   │   │  Space Menu → Space Settings   │  │
│  │  • Natural-language composer │   │  • Quiet Agent Settings sheet  │  │
│  │  • Inline Agent Action Cards │   │    (inspect, pause, forget,    │  │
│  │    - Routine Confirm / Run   │   │     revoke, close/reopen)      │  │
│  │    - Memory Saved / Recall   │   └───────────────┬────────────────┘  │
│  │    - Access Grant / Revoke   │                   │                   │
│  │    - Connector Boundary      │                   │                   │
│  │    - Build / Upgrade Card    │                   │                   │
│  └──────────────┬───────────────┘                   │                   │
└─────────────────┼───────────────────────────────────┼───────────────────┘
                  │  /api/v3/nebula/requests +        │  Adjust / Override
                  │  confirmations / routines /       │  endpoints
                  │  context / grants / connectors    │
                  ▼                                   ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                  Host API & Personal Nebula Coordinator                 │
│                                                                         │
│  ┌─────────────────────────┐     ┌───────────────────────────────────┐  │
│  │ Deterministic-First     │────▶│  Unified Contextual Memory Engine │  │
│  │ Agent Intent Router     │     │  • Passive preference extraction  │  │
│  │ • routines (create/run/ │     │  • Secret/PII sanitization        │  │
│  │   pause/list)           │     │  • Bi-temporal supersession       │  │
│  │ • memory (remember/     │     │  • Graph edges + trigram recall   │  │
│  │   recall/forget)        │     │  • Provenance-safe revocation     │  │
│  │ • access (allow/revoke) │     └──────────────────┬────────────────┘  │
│  │ • connectors (inspect)  │                        │                   │
│  │ • build / upgrade / act │     ┌──────────────────▼────────────────┐  │
│  └────────────┬────────────┘     │  Dual-Provider LLM Orchestrator   │  │
│               │                  │  • Dev: OpenRouter Nemotron #1    │  │
│               │                  │         → Gemini #2 backup        │  │
│               │                  │  • Prod: Gemini #1                │  │
│               │                  │         → OpenRouter Nemotron #2  │  │
│               ▼                  └──────────────────┬────────────────┘  │
│  ┌──────────────────────────────────────────────────▼────────────────┐  │
│  │           Cloud SQL PostgreSQL (46 Live Tables)                   │  │
│  │  nebula_requests · nebula_jobs · nebula_request_events            │  │
│  │  memory_episodes · memory_edges · nebula_derived_context          │  │
│  │  nebula_routines · nebula_routine_runs · nebula_context_grants    │  │
│  │  nebula_confirmations · nebula_usage_ledger · spaces/records      │  │
│  └───────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────┘
```

### Data Model & State

- **Unified Memory State**: Combines `memory_episodes` (bi-temporal `valid_from`/`valid_to`, `superseded_by_id`, sanitized `content`, `space_id`) and `memory_edges` (`subject`, `relation`, `object`, `episode_id`) with `nebula_derived_context` (`source_space_id`, `ownership_kind`, `status`). When access to a shared Space is revoked, both `nebula_derived_context` rows and Space-linked `memory_episodes`/`memory_edges` for that recipient and Space are invalidated atomically while `user_preference` memories stay active.
- **Agent Action Payloads**: Each `nebula_requests.result_json` includes an optional structured `agentCard` descriptor (`kind`: `routine`, `memory`, `access`, `connector`, `space_action`, or `confirmation`) so the Chat feed renders live interactive Desk Cards that survive page reloads via `GET /api/v3/nebula/requests`.
- **Dual-Provider Usage Ledger**: Every primary and backup LLM attempt (including failed primary attempts) continues to record into `nebula_usage_ledger` with provider, model ID, tokens, latency, and cost.

### Interactive Component & State Mapping

- **Unified Composer & Quick Prompts**: Submits plain-English intents to `/api/v3/nebula/requests` with idempotent `clientRequestKey`, `spaceId`, and `expectedBaseRevisionId`; automatically re-polls `afterSeq` across reloads and refreshes the active Space when builds/edits/records commit.
- **Inline Routine Action Card**: Renders proposed or active routines directly in Chat with working **Enable**, **Pause/Resume**, and **Run now** buttons wired to `/api/v3/nebula/routines/:id` and `/run`.
- **Inline Memory Action Card**: Displays newly extracted/superseded facts or recalled memories with working **Forget** buttons wired to `/api/v3/nebula/context/:id` (and bi-temporal hard-forget).
- **Inline Access & Confirmation Cards**: Renders T10 host confirmations (**Confirm** / **Cancel**) and dual-grant access changes (**Allow** / **Revoke**) wired directly to `/api/v3/nebula/confirmations/:id/*` and `/api/v3/nebula/grants/*`.
- **Quiet Agent Settings Sheet**: Accessible only from `Space Menu → Space Settings`, providing calm read-and-adjust toggles (pause routines, forget memories, revoke Space access, close/reopen Space, view connector boundaries) with zero clutter on the main Desk canvas.

### End-to-End Verification Strategy

- **Automated Backend & Memory Integration Tests**: Verify conversational routine lifecycle (create → confirm/enable → deduplicated run → pause), unified memory lifecycle (auto-extract → supersession → contextual recall inside LLM prompt → hard-forget), dual-grant revocation wiping Space-derived episodes & edges while preserving personal preferences, and OpenRouter/Gemini dual-provider failover.
- **Live Port-3000 + Cloud SQL End-to-End Workflow**: Extend the live workflow script to exercise the full agent-driven conversational loop against the live server and Cloud SQL database, confirming zero leaked test rows, zero console/lint/TypeScript errors, and healthy live rendering.
