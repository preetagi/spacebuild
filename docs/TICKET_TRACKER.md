# Space Mango — Master Ticket Tracker

**Last Updated:** 2026-12-01  
**Stack:** Google Cloud SQL (PostgreSQL + Drizzle ORM, 46 live tables), Firebase Authentication, Cloud Firestore Realtime, Server-Side Google Gemini (`@google/genai`), Google Cloud Run (Modular Host API + Separately Runnable Worker), React 19 + Vite PWA  
**Source Backlog:** `docs/AI_STUDIO_SCOPE_HANDOFF.md` (#4–#21, #23–#32), Local Install Ticket (#33), and Personal Nebula Assistant Blueprint (`T1–T22`)

> Status legend: `[OPEN]` · `[IN_PROGRESS]` · `[DONE]` · `[PARTIAL / REQUIRES EXTERNAL HARDWARE OR COHORT]`

---

## Summary Table

| ID | Priority | Category | Title | Status | Notes / Evidence |
|---|---|---|---|---|---|
| **#33** | P0 | Distribution | Local install for macOS, Windows & Mobile (separated from marketing website) | `[DONE]` | VitePWA (`id: /app`, `start_url: /?view=apps`), 4 PNG icons, `PWAInstallButton` + `OfflineIndicator`, `installers/macos/`, `installers/windows/`, `SPACE_MANGO_APP_ONLY=1` |
| **#23** | P1 | Spike | Audit §1.4 block routing and generated app fidelity | `[DONE]` | `docs/strategy/evidence/SPIKE_23_BLOCK_ROUTING_AUDIT.md` — 97/97 offline baseline; traced gaps to missing router, flat catalog, 14/15 table-only evals; No LangChain/LangGraph |
| **#4** | P0 | Platform | Lock the app-private Python runtime ADR and execution contract | `[DONE]` | `MASTER_DOCUMENTATION.md` §7.7.1 — threat model, ceilings (1 vCPU/2 GiB/60s/256 MiB/5 MiB in/1 MiB out), deny-all egress, exact-diff approval, 30d/7d retention |
| **#5** | P1 | Blocks | Freeze contracts and teach remaining blocks | `[DONE]` | `packages/space-spec/src/block-registry.ts` + `space-document.ts`: 5 new blocks + table/calendar extensions + `relation`/`attachments` + schema-derived required/optional props & contrast rules |
| **#24** | P1 | Solution | Implement the spike-approved block routing fix | `[DONE]` | `apps/fluid-workspace/modules/v3/intent-block-router.js` + `builder.js` + `test/block-routing.test.js` (140/140 prompts = 100%, 7/7 specialist synthesis = 100% valid, 97/97 evals) |
| **#6** | P1 | Block | Finish compact records and shared record detail | `[DONE]` | `blocks/table/index.tsx` compact density toggle + 320px responsive list fallback; shared `RowDetailDrawer.tsx` integrated with Relations, Attachments & Activity |
| **#7** | P1 | Block | Add related records and relation picker | `[DONE]` | Cloud SQL `space_record_links` + `store/relations.js` (`one`/`many` cardinality, ACL, delete cleanup, remix remap) + `RelationPicker.tsx` + `wave5-data-and-collaboration.test.js` PASS |
| **#8** | P1 | Platform | Add private record attachments and safe previews | `[DONE]` | Cloud SQL `space_record_attachments` + `store/attachments.js` (5 MiB/25 MiB quotas, magic-byte validation, active SVG/HTML/JS blocking, short-lived HMAC-SHA256 signed URLs + live ACL recheck) + `AttachmentPanel.tsx` + tests PASS |
| **#9** | P2 | Block | Add dependency timeline / Gantt | `[DONE]` | `gantt-validation.js` (DFS self-loop/multi-hop cycle rejection + inverted date rejection wired into `store/records.js`) + `blocks/dependency-gantt/index.tsx` + tests PASS |
| **#10** | P1 | Block | Add agenda mode, recurrence, and reminders | `[DONE]` | Cloud SQL `space_calendar_rules` & `space_reminders` + `store/recurrence.js` (IANA TZ/DST-safe expansion, edit-one/edit-series, idempotent opt-in reminders) + `blocks/calendar/index.tsx` Month/Week/Agenda switcher + tests PASS |
| **#11** | P2 | Block | Add coordinate-only Map | `[DONE]` | `blocks/map/index.tsx` plots explicit numeric lat/lng via local SVG with skipped-invalid badge, Map/List toggle, and ZERO external tile or geocoding requests |
| **#12** | P1 | Block | Finish Capture & Review Queue actions | `[DONE]` | `blocks/capture-queue/index.tsx` quick capture, unclassified/all filter, and Classify/Assign/Defer/Resolve triage actions over Space records |
| **#13** | P1 | Platform | Add record activity feed and comments | `[DONE]` | Cloud SQL `space_record_comments` + `store/activity.js` (keyset pagination, append-only comments, Owner/Editor moderation hiding) + `RecordActivityPanel.tsx` + tests PASS |
| **#14** | P2 | QA | Verify Barcode / QR Scanner on physical mobile devices | `[PARTIAL / REQUIRES EXTERNAL HARDWARE OR COHORT]` | Implemented local-only `BarcodeScannerModal.tsx` (explicit camera tap, on-device `BarcodeDetector` with zero uploads, 1.8s duplicate debounce, manual fallback) wired into `TableBlock`; requires physical iOS/Android device QA sign-off |
| **#15** | P2 | Block | Finish Spaced Review schedule history and pagination | `[DONE]` | Cloud SQL `space_review_schedules` & `space_review_history` + `store/spaced-review.js` (deterministic UTC SM-2, immutable history, archived exclusion, OCC 409) + `blocks/spaced-review/index.tsx` + tests PASS |
| **#16** | P2 | Block | Add durable Time Tracker | `[DONE]` | Cloud SQL `space_time_sessions` + `store/time-tracking.js` (idempotent start/stop, single-active 409, server-calculated elapsed seconds, reload recovery, versioned corrections) + `blocks/time-tracker/index.tsx` + tests PASS |
| **#17** | P0 | Runtime | Add Space-scoped artifact and run persistence contracts | `[DONE]` | Cloud SQL `space_runtime_artifacts` & `space_runtime_runs` + `store/runtime.js` (Owner/Editor ACL, server-derived `spaceId`, SHA-256 artifacts, concurrency/daily quotas, restart-safe cancel, single-use approval token) + tests PASS |
| **#18** | P0 | Runtime | Build ephemeral deny-network Python sandbox adapter | `[DONE]` | `modules/v3/runtime-sandbox.js` (ephemeral `mkdtemp` scratch dir, scrubbed env, network/subprocess/fs-jail harness, `SIGKILL` timeout/cancel, fail-closed) + Probes 3–6, 9 PASS |
| **#19** | P0 | Runtime | Implement snapshot input and typed output approval boundary | `[DONE]` | `modules/v3/runtime-boundary.js` (field-filtered 5 MiB snapshot, 1 MiB output cap, `SpaceBlockSchema` + dynamic `*FieldId` ref checks, no raw HTML/JS/custom-widget, canonical SHA-256 `diffHash`) + Probes 7–8, 10 PASS |
| **#20** | P1 | Runtime | Integrate Python feature authoring into Nebula and Builder | `[DONE]` | `desk/PythonFeatureDrawer.tsx` + `router-extensions.js` runtime APIs; mounted strictly inside `canShapeRole(currentRole) && !isShareView` in `SpaceMenuPanel.tsx` |
| **#21** | P0 | Security/QA | Verify Python runtime isolation, quotas, and release gates | `[PARTIAL / REQUIRES EXTERNAL HARDWARE OR COHORT]` | All 10 threat probes (`test/python-runtime-security.test.js`) PASS locally (8/8 tests); remaining external gate: staging Cloud Run Jobs VPC deny-all egress & IAM verification |
| **#32** | P0 | Launch | Define and prove consumer launch readiness gates | `[PARTIAL / REQUIRES EXTERNAL HARDWARE OR COHORT]` | All automated gates green (84 root + 29 V3/V4 + 19 Wave 4–6 tests, 97 offline evals, 37 live Cloud SQL tables, 0 build/lint errors); remaining external gate: 5–10 real consumer cohort run |
| **#25** | Epic | Product | [EPIC] Product experience, Desk, and core navigation | `[DONE]` | Desk, responsive compact views (#6), and separated PWA + desktop installers (#33) complete and verified |
| **#26** | Epic | AI | [EPIC] App creation, Nebula, and generation quality | `[DONE]` | All children done: #23, #5, #24 verified |
| **#27** | Epic | Blocks | [EPIC] Native blocks and everyday workflows | `[PARTIAL / REQUIRES EXTERNAL HARDWARE OR COHORT]` | Engineering complete (#6–#12, #15–#16 `[DONE]`, #14 scanner code complete; pending physical mobile camera QA for #14) |
| **#28** | Epic | Collab | [EPIC] Collaboration, sharing, and access | `[DONE]` | #13 record activity/comments/moderation + #7/#8 ACL enforcement verified |
| **#29** | Epic | Runtime | [EPIC] App-private agent runtime and extensibility | `[DONE]` | #4 ADR + #17 persistence + #18 sandbox + #19 boundary + #20 Owner/Editor studio all `[DONE]` and verified |
| **#30** | Epic | Platform | [EPIC] Platform quality, security, and scale | `[PARTIAL / REQUIRES EXTERNAL HARDWARE OR COHORT]` | All automated security & Cloud SQL checks green; pending staging Cloud Run Jobs verification (#21) & consumer cohort (#32) |
| **#31** | Epic | Connectors | [EPIC] Connected tools, automation, and data portability | `[DONE]` | 13 connector adapters + Code Mode proposeWrite approvals + relation/card portability remapping verified (`v3-router.test.js` & `v4-features.test.js` 29/29 PASS) |

---

## Detailed Ticket Log

### Ticket #33 — P0 [Distribution] Local install for macOS, Windows, and Mobile (separated from marketing website)
- **Status:** `[DONE]`
- **Files Changed:**
  - `apps/space-mango-web/public/pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png` (15% safe zone), `apple-touch-icon.png` (180×180)
  - `apps/space-mango-web/vite.config.ts` (`VitePWA` with `id: "/app"`, `start_url: "/?view=apps"`, Workbox excluding `/api/*`, `/auth/*`, `/oauth/*`, `/manifesto`, plus post-HTML strip keeping `manifesto/index.html` separate)
  - `apps/space-mango-web/index.html`, `apps/space-mango-web/manifesto/index.html`, `apps/space-mango-web/tsconfig.app.json`, `apps/space-mango-web/package.json`
  - `apps/space-mango-web/src/pwa/usePWAInstall.ts`, `useOnlineStatus.ts`, `OfflineIndicator.tsx`, `PWAInstallButton.tsx`
  - `apps/space-mango-web/src/auth/AuthGate.tsx` (standalone mode & `/app` skip marketing routes)
  - `apps/space-mango-web/src/features/v3-desk/desk/SpaceMenu.tsx`, `apps/space-mango-web/src/App.tsx`
  - `apps/fluid-workspace/server.js` (`SPACE_MANGO_APP_ONLY=1` redirect, `worker-src 'self'`, `Service-Worker-Allowed: /`)
  - `installers/macos/install-space-mango.command`, `installers/windows/install-space-mango.ps1`, `installers/windows/Install-Space-Mango.cmd`, `installers/README.md`
  - Removed legacy `apps/space-mango-web/public/manifest.webmanifest` & `apps/space-mango-web/public/sw.js`
- **Verification:** `bash -n installers/macos/install-space-mango.command` passed; `compile_applet` succeeded (`manifest.webmanifest`, `sw.js`, `registerSW.js`, and all 4 PNG icons emitted); `lint_applet` 0 errors.

### Ticket #23 — P1 [Spike] Audit §1.4 block routing and generated app fidelity
- **Status:** `[DONE]`
- **Files Changed:** `docs/strategy/evidence/SPIKE_23_BLOCK_ROUTING_AUDIT.md`
- **Verification:** Executed `node scripts/run-evals.js --mode=offline` (97/97 baseline), audited `MASTER_DOCUMENTATION.md` §1.4, `block-registry.ts`, `builder.js`, and `evals/appspec-synthesis.json`.

### Ticket #4 — P0 [Platform] Lock the app-private Python runtime ADR and execution contract
- **Status:** `[DONE]`
- **Files Changed:** `MASTER_DOCUMENTATION.md` (§7.7.1)
- **Verification:** Locked threat model, ownership/retention matrix (30d logs, ≤7d snapshots), resource ceilings, deny-all egress, exact-diff SHA-256 approval binding, fail-closed policy, consumer isolation, and follow-on file ownership for #17–#21.

### Tickets #5 & #24 — P1 [Blocks & Routing] Freeze contracts, teach remaining blocks & implement spike-approved routing fix
- **Status:** `[DONE]` (also resolves Epic **#26**)
- **Files Changed:**
  - `packages/space-spec/src/space-document.ts`, `packages/space-spec/src/block-registry.ts`
  - `apps/fluid-workspace/modules/v3/intent-block-router.js`, `apps/fluid-workspace/modules/v3/builder.js`
  - `apps/fluid-workspace/test/block-routing.test.js`
- **Verification:** `block-routing.test.js` 3/3 PASS (`140/140` = 100% routing accuracy, `7/7` = 100% schema-valid synthesis); `run-evals.js --mode=offline` 97/97 PASS.

### Tickets #6–#13, #15–#16 — Wave 5 Native Blocks, Cloud SQL Tables & Collaboration
- **Status:** `[DONE]`
- **Cloud SQL Schema Push:** Added 8 Wave 5 tables (`space_record_links`, `space_record_attachments`, `space_calendar_rules`, `space_reminders`, `space_record_comments`, `space_review_schedules`, `space_review_history`, `space_time_sessions`) in `src/db/schema.ts` and pushed live via `cloudsql/UpdateSchema`.
- **Backend Files Changed:**
  - `apps/fluid-workspace/modules/v3/gantt-validation.js` (`#9`)
  - `apps/fluid-workspace/modules/v3/store/relations.js` (`#7`), `attachments.js` (`#8`), `recurrence.js` (`#10`), `activity.js` (`#13`), `spaced-review.js` (`#15`), `time-tracking.js` (`#16`)
  - `apps/fluid-workspace/modules/v3/store/shared.js`, `records.js`, `store.js`, `postgres-store.js`, `router-extensions.js`, `router.js`
- **Frontend Files Changed:**
  - `apps/space-mango-web/src/features/v3-desk/api-extensions.ts`
  - `blocks/table/index.tsx` (`#6`), `blocks/calendar/index.tsx` (`#10`), `blocks/dependency-gantt/index.tsx` (`#9`), `blocks/map/index.tsx` (`#11`), `blocks/capture-queue/index.tsx` (`#12`), `blocks/spaced-review/index.tsx` (`#15`), `blocks/time-tracker/index.tsx` (`#16`), `blocks/registry.ts`
  - `blocks/shared/RelationPicker.tsx` (`#7`), `AttachmentPanel.tsx` (`#8`), `RecordActivityPanel.tsx` (`#13`), `RowDetailDrawer.tsx`, `BlockNode.tsx`
- **Verification:** `wave5-data-and-collaboration.test.js` 4/4 PASS; `wave5-time-and-review.test.js` 4/4 PASS; `v3-router.test.js` + `v4-features.test.js` + `codemode-sandbox.test.js` 29/29 PASS; `compile_applet` PASS; `lint_applet` 0 errors.

### Ticket #14 — P2 [QA] Barcode / QR Scanner (Local Decode + Physical Mobile QA Gate)
- **Status:** `[PARTIAL / REQUIRES EXTERNAL HARDWARE OR COHORT]`
- **Files Changed:** `apps/space-mango-web/src/features/v3-desk/blocks/shared/BarcodeScannerModal.tsx`, wired into `blocks/table/index.tsx`.
- **Verification:** Automated compile & lint passed (0 errors). Remaining external gate: physical iOS Safari & Android Chrome rear-camera hardware QA run.

### Tickets #17–#20 — Wave 6 App-Private Python Runtime (Persistence, Sandbox, Boundary & Studio)
- **Status:** `[DONE]` (resolves Epic **#29**)
- **Cloud SQL Schema Push:** Added `space_runtime_artifacts` and `space_runtime_runs` in `src/db/schema.ts` and pushed live via `cloudsql/UpdateSchema` (37/37 tables verified live).
- **Files Changed:**
  - `apps/fluid-workspace/modules/v3/store/runtime.js` (`#17`)
  - `apps/fluid-workspace/modules/v3/runtime-sandbox.js` (`#18`)
  - `apps/fluid-workspace/modules/v3/runtime-boundary.js` (`#19`)
  - `apps/fluid-workspace/modules/v3/router-extensions.js` (`#17–#20`)
  - `apps/space-mango-web/src/features/v3-desk/desk/PythonFeatureDrawer.tsx`, `SpaceMenuPanel.tsx` (`#20`)
- **Verification:** `test/python-runtime-security.test.js` 8/8 PASS covering all 10 threat probes; `compile_applet` PASS; `lint_applet` 0 errors.

### Tickets #21 & #32 — Staging Cloud Run Jobs Security Gate & Consumer Launch Cohort Gate
- **Status:** `[PARTIAL / REQUIRES EXTERNAL HARDWARE OR COHORT]`
- **Completed Locally:** All automated security probes (10/10), unit/integration suites, offline evals (97/97), live 13-stage Cloud SQL user workflow, PWA build, and lint (0 errors) logged in `QA_VERIFICATION_LOG.md` Entries #5 & #6.
- **Remaining External Gates:**
  - `#21`: Deploy Python runner to staging Cloud Run Jobs and confirm VPC deny-all egress firewall, IAM least-privilege service account, and Cloud Logging retention policy.
  - `#32`: Run 5–10 real consumer cohort usability sessions on the live URL.

---

## Personal Nebula Assistant — Google Infra Build (`T1–T22`)

- **Blueprint:** `docs/architecture/NEBULA_PERSONAL_ASSISTANT_BLUEPRINT.md`
- **Google Infra Dependencies Updated:** Installed `@google/genai` (server-side Gemini SDK, default `gemini-4-hydrogen`), pushed 9 new Drizzle tables to Cloud SQL PostgreSQL (`46` live tables total: `nebula_requests`, `nebula_jobs`, `nebula_request_events`, `nebula_context_grants`, `nebula_derived_context`, `nebula_confirmations`, `nebula_routines`, `nebula_routine_runs`, `nebula_usage_ledger`), added separately runnable worker (`npm run worker` -> `apps/fluid-workspace/worker.js`), and configured feature flag `NEBULA_V5_ENABLED`.

| Ticket | Phase | Scope | Status | Verification Evidence |
|---|---|---|---|---|
| **T1–T4** | Phase 0 | Capability/ownership blueprint, durable Cloud SQL request/job/event/fencing schema, versioned pricing/efficiency contract, dual-grant & Space closure semantics | `[DONE]` | `docs/architecture/NEBULA_PERSONAL_ASSISTANT_BLUEPRINT.md`, `src/db/schema.ts` (9 new tables verified live via `cloudsql/ExecuteSql`), `modules/nebula-core/contracts.js` |
| **T5–T11** | Phase 1 | Unified Personal Nebula coordinator, `(actor, client_request_key)` idempotency + 409 mismatch, `afterSeq` cursor reconnect, existing-Space reuse before build, direct safe operations, T10 host confirmations (actor/payload/perm/expiry + 409 replay rejection), cross-Space attention briefing with dual-grant enforcement & instant revocation cleanup preserving user preferences, owned Space close/reopen retaining records | `[DONE]` | `modules/nebula-core/store.js`, `coordinator.js`, `router-nebula-v5.js`, `test/nebula-assistant-t1-t22.test.js` (5/5 PASS), `scripts/run-live-user-workflow.mjs` Step 13 PASS against live Cloud SQL |
| **T12–T17** | Phase 2 | Separately runnable worker (`apps/fluid-workspace/worker.js`), `FOR UPDATE SKIP LOCKED` + `lease_generation` fencing, progressive `preview.checkpoint` events (#34), explicit cancellation check before commit, scoped structural upgrades against `expectedBaseRevisionId` with `409 REVISION_CONFLICT` preserving last committed revision & records | `[DONE]` | `modules/nebula-core/worker-loop.js`, `worker.js`, `test/nebula-assistant-t1-t22.test.js` (stale-lease, cancel, concurrent upgrade 409 tests PASS), live workflow Step 13 PASS |
| **T18–T21** | Phase 3 | Disabled-by-default user-enabled routines deduplicated by `(routine_id, scheduled_for_utc)`, live revocation blocking routine runs, Google Calendar read-first connector contract (`CONNECTOR_CONTRACT_V1`), parent-attributed usage & efficiency ledger (`GET /api/v3/nebula/efficiency`) counting retries & failed attempts | `[DONE]` | `test/nebula-assistant-t1-t22.test.js` PASS, live workflow Step 13 PASS (6 `nebula_*` Cloud SQL tables verified) |
| **T22** | Phase 4 | End-to-end daily loop verification, failure drills, and consumer launch readiness | `[PARTIAL / REQUIRES EXTERNAL HARDWARE OR COHORT]` | Automated failure drills (6/6 PASS) and 13-stage live Cloud SQL E2E workflow (13/13 PASS) completed; remaining external gate: live multi-user cohort & paid-model load benchmark |
| **Web Desk V5 UI** | Frontend | Wire React Desk (`ChatPanel`, `SpaceDesk`, `SpaceMenuPanel`) to `/api/v3/nebula/requests`, `afterSeq` cursor reconnect, T10 confirmation cards, and `NebulaAssistantDrawer` (Routines, Memory & Shared-Space Access Revocation, Space Close/Reopen, Connectors) | `[DONE]` | `api-nebula-v5.ts`, `useNebulaV5Runtime.ts`, `NebulaV5Feed.tsx`, `NebulaAssistantDrawer.tsx`, `ChatPanel.tsx`, `SpaceDesk.tsx`, `SpaceMenuPanel.tsx`; `compile_applet` PASS; `lint_applet` 0 errors |
| **LLM Primary + Backup** | Backend | Google Gemini (`@google/genai`, `gemini-4-hydrogen`) primary with automatic fallback to old OpenAI-compatible Chat Completions API using NVIDIA Nemotron (`nvidia/nemotron-3.5-super-vl:free` / `NEMOTRON_BACKUP_MODEL`) and T3/T21 failed-attempt usage logging | `[DONE]` | `modules/nebula-core/contracts.js`, `coordinator.js`, `modules/v3/nebula-llm.js`, `.env.example`; `test:nebula` 6/6 PASS, `v41-llm-fallback.test.js` PASS, `npm test` 84/84 PASS |


