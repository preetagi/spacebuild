# Spike #23 — Audit of §1.4 Block Routing and Generated App Fidelity

**Date:** 2026-11-30  
**Scope:** Read-only audit of `MASTER_DOCUMENTATION.md` §1.4 / §1.6, `packages/space-spec/src/block-registry.ts`, `apps/fluid-workspace/modules/v3/builder.js`, `scripts/run-evals.js`, `evals/appspec-synthesis.json`, and existing visual reference assets.

---

## 1. Visual Reference Classification & Provenance

| Asset | Classification | Provenance / Knowns | Unknowns |
|---|---|---|---|
| `docs/assets/stitch/v35-01-tiles-and-calm-card.png` .. `v35-04-public-share-remix.png` | **Canonical Mockup** (§1.4.1) | Stitch project `11419025713393010544`, approved zero-chrome floating shell (Living Tiles + Calm Card, Living Doc + Companion, Non-blocking Chat, Public Share/Remix). | Not a live LLM generation capture. |
| `docs/assets/stitch/v3-01` .. `v3-08` | **Historical Reference Mockup** (§1.4.2) | Earlier Stitch renders; `v3-04`, `v3-05`, `v3-08` explicitly marked layout-concept-only due to retired labels/overlap. | Superseded by `v35-*`. |
| `docs/assets/reference/ref-1` .. `ref-4` | **Competitor Reference Screenshot** (§1.4.3) | Interaction pattern targets (minimized tiles, calm expanded card, companion celebration, non-blocking chat). | External product reference; not Space Mango output. |
| `apps/space-mango-web/public/images/product/desk-meal-prep-chat.png` | **Curated / Static Product Asset** | Not present in current workspace tree (`apps/space-mango-web/public/images/product` absent); historically a static marketing screenshot. | Exact prompt, model, and build revision unverified — must not be used as a same-prompt benchmark. |

---

## 2. Reproducible Current Baseline

### Command & Environment
- **Command:** `node scripts/run-evals.js --mode=offline`
- **Model/Provider:** `offline-deterministic` (no live OpenRouter key in offline CI; exercises real validators, routers, and normalization in `builder.js` & `@space-mango/spec`)
- **Result:** `97/97` cases passed (`86ms`), JSON scorecard:
  - `routing_acc: 1.0` (`26/26`), `first_pass_valid: 1.0` (`15/15`), `median_tokens: 284`, `diff_additive_rate: 1.0`, `redteam_block_rate: 1.0`, `jargon_hits: 0`.

### Measured Gap in `evals/appspec-synthesis.json` & `builder.js` (Observation vs. Inference)

| Dimension | Observation (Directly Verified in Source) | Earliest Pipeline Layer |
|---|---|---|
| **Block Diversity in Eval Fixture** | Out of 15 cases in `evals/appspec-synthesis.json`, **14/15** only emit `metric-row` + `table` (and 1 emits `kanban`). **0/15** exercise `calendar`, `timeline`, `gallery`, `quick-log`, `streak-badge`, `dependency-gantt`, `map`, `capture-queue`, `spaced-review`, `time-tracker`, or nested `columns`/`section` compositions. | Eval coverage (`evals/appspec-synthesis.json`) |
| **Missing Deterministic Intent-to-Block Router** | `apps/fluid-workspace/modules/v3/intent-block-router.js` does not exist. When LLM synthesis is offline or falls back, `builder.js` (`synthesizeSpaceDocument`) returns `buildNeutralBlankSlate` (a single generic table+form card) instead of routing intent to a capability bundle and domain-fitted blocks. | Router / Builder (`builder.js`, missing `intent-block-router.js`) |
| **Catalog Schema Guidance Without Disambiguation** | `generateBuilderBlockCatalog()` in `packages/space-spec/src/block-registry.ts` outputs `description` + `{ prop1, prop2? }` only. It omits required-vs-optional prop contracts in structured form, intent aliases, and negative contrast rules distinguishing similar pairs (`timeline` vs `dependency-gantt`, `calendar` vs agenda mode, `card-link` vs `relation`, `quick-log` vs `capture-queue`, `image` vs `attachments`). | Registry & Prompt Teaching (`block-registry.ts`, `builder.js`) |
| **Specialist Capability Gaps** | `blockRegistry` currently lacks frozen schemas and UI blocks for `dependency-gantt` (`#9`), coordinate-only `map` (`#11`), `capture-queue` (`#12`), `spaced-review` (`#15`), `time-tracker` (`#16`), plus calendar agenda/recurrence props (`#10`) and relation/attachment field contracts (`#7`, `#8`). | Block Registry & Renderer (`packages/space-spec`, `blocks/`) |
| **Inference (Explicitly Separated)** | *Inference:* Small/fast models (e.g. free-tier / DeepSeek-class) default to `metric-row` + `table` when the system prompt lists 20+ flat blocks without a pre-routed capability bundle or explicit contrast pairs. | Prompt/Context & Model Adherence |

---

## 3. Baseline Rubric Scoring (Current Offline & Blank-Slate Synthesis)

| Sample Intent (Matched to §1.4 & Everyday Personas) | Visual Hierarchy | Domain Block Choice | Content Realism | Theme Consistency | Responsive Composition | Primary Gap Layer |
|---|---|---|---|---|---|---|
| Living Tiles + Calm Task/Project Card (§1.4.1 A) | 4/5 | 3/5 (`table`/`kanban` only; no Gantt when dependencies requested) | 3/5 | 5/5 | 4/5 (needs 320px compact list fallback `#6`) | Router + `#6`/`#9` |
| Living Doc + Companion Habit Space (§1.4.1 B) | 4/5 | 2/5 (blank-slate omits `quick-log`/`streak-badge`/`living-doc`) | 3/5 | 5/5 | 4/5 | Router (`intent-block-router.js`) |
| Daily Study / Spaced Review Space | 3/5 | 1/5 (`as-02` falls back to `table`; `spaced-review` missing) | 3/5 | 5/5 | 4/5 | Missing block `#15` + Router |
| Field Stops / Places Coordinate Map | 3/5 | 1/5 (no coordinate-only `map` block) | 3/5 | 5/5 | 4/5 | Missing block `#11` + Router |
| Inbox / Capture & Triage Queue | 3/5 | 2/5 (falls back to generic `table` instead of `capture-queue`) | 3/5 | 5/5 | 4/5 | Missing block `#12` + Router |

---

## 4. LangChain / LangGraph Recommendation (Evidence-Based)

**Recommendation: DO NOT migrate to LangChain or LangGraph.**

- **Evidence:** Every measured failure above originates in (a) missing deterministic intent-to-capability-bundle pre-routing (`intent-block-router.js`), (b) flat prompt catalog teaching without contrast examples, (c) unimplemented specialist block schemas (`#9`, `#11`, `#12`, `#15`, `#16`), and (d) narrow eval coverage (`14/15` table-only cases).
- **Why LangChain/LangGraph does not fix this:** Introducing an external orchestration graph does not add block schemas, fix Zod prop teaching, add contrast evals, or improve visual hierarchy. Space Mango's existing `nebula-orchestrator.js` + `builder.js` + `subagent-runtime.js` already pass 100% of multi-turn intent/confirmation/async-build gates (`86ms` offline) with zero framework overhead.

---

## 5. Ranked, Minimal Follow-Up Plan (Authorizes #5 & #24)

1. **P0/P1 — Freeze contracts & schema-derived prop guidance (`#5` + `#24`):**
   - Extend `packages/space-spec/src/block-registry.ts` with frozen schemas for `dependency-gantt`, `map`, `capture-queue`, `spaced-review`, `time-tracker`, plus `compact`/`rowDetailEnabled` on `table`, `mode: 'month' | 'week' | 'agenda'` + `recurrenceFieldId` on `calendar`, and `relation` / `attachments` field types.
   - Enhance `generateBuilderBlockCatalog()` to emit explicit `Required:` / `Optional:` props, `Intent signals:`, and `Do not confuse with:` contrast notes directly from the registry.
2. **P1 — Add deterministic `apps/fluid-workspace/modules/v3/intent-block-router.js` (`#24`):**
   - Classify prompts into capability bundles (e.g., `schedule_agenda`, `dependency_plan`, `spatial_coordinates`, `capture_triage`, `spaced_learning`, `time_tracking`, `habit_log`, `visual_catalog`, `collaborative_doc`, `structured_records`) with explicit negative guards so contrast pairs (`timeline` vs `dependency-gantt`, `quick-log` vs `capture-queue`, `card-link` vs `relation`, `image` vs `attachments`) route with `>= 90%` precision/recall.
   - Wire `intent-block-router.js` into `builder.js` both as prompt steering hints (LLM path) and deterministic starter layout synthesis (offline/fallback path).
3. **P1 — Expand eval suites (`#5` + `#24`):**
   - Add `>= 20` prompts per new/extended block (positive, contrast, and negative cases) to `evals/block-routing.json` and expand `evals/appspec-synthesis.json`, verifying `>= 95%` schema validity and `>= 90%` block selection accuracy with per-intent and confusion-pair reporting.
4. **P1/P2 — Ship rendered UI & store modules (`#6`–`#16`):**
   - Implement each registered block with accessible keyboard/narrow-screen fallbacks and Cloud SQL + memory store parity.
