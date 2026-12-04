# Space Mango — Indestructible QA, Live Browser & Database Verification Log

> **APPEND-ONLY / INDESTRUCTIBLE LEDGER GOVERNANCE**
> Historical entries in this file are **permanent and immutable**. Never delete, rewrite, truncate, or overwrite prior build verification runs. Every agentic build wave, hotfix, or production deployment MUST append a new versioned entry at the top (below this banner) with:
> 1. Commit SHA, Vercel Deployment ID & Live URL
> 2. Automated Test & Eval Summary (root, backend suites, offline evals, frontend build)
> 3. Live Browser QA Subagent Result (console errors, failed network requests, interactive UI & jargon check) + embedded screenshots stored under `docs/assets/qa/`
> 4. Live Supabase Database & Logs Audit Subagent Result (migrations, RLS coverage, SQL/API/Auth 24h logs)
> 5. Hotfixes triggered & post-hotfix re-verification status

---

## Entry #6 — `v5.0.0-nebula-google-infra` (Personal Nebula Assistant T1–T22 + Google Infra Dependencies + 13-Stage Live Cloud SQL User Workflow)
- **Date:** 2026-12-01
- **Stack / Infrastructure:** Google Cloud SQL (`ai-studio-77e10a3d`, **46 live PostgreSQL tables** — 37 prior + 9 new `nebula_*` tables), Firebase Authentication, Cloud Firestore Realtime, Server-Side Google Gemini (`@google/genai`), Modular Host API (`npm start`) + Separately Runnable Worker (`npm run worker`), Feature Flag `NEBULA_V5_ENABLED=1`.
- **Live Cloud SQL Production Bug Caught & Fixed During E2E Run:**
  - `apps/fluid-workspace/modules/v3/store/spaced-review.js`: Fixed `column r.created_at does not exist` in `createPostgresSpacedReviewDomain.listDueReviews` (changed to `r.updated_at` matching Cloud SQL `space_records` schema). Re-verified live in Step 8 (`nextInterval=1d, historyCount=1`).

### 1. Automated & Live Cloud SQL Verification Summary
| Suite | Result | Details |
|---|---|---|
| Root + `@space-mango/spec` (`npm test`) | ✅ **84 / 84 PASS** | `0` regressions |
| Personal Nebula Assistant T1–T22 (`npm run test:nebula`) | ✅ **5 / 5 PASS** | Idempotency & 409 mismatch, `afterSeq` reconnect, Space reuse, durable build + `preview.checkpoint`, stale `lease_generation` fencing, cancel-before-commit, concurrent upgrade 409 preserving records, dual-grant + instant revocation preserving user preference, Space close/reopen retaining records, T10 confirmation binding + 409 replay rejection, disabled-by-default deduplicated routines, Google Calendar read-first connector contract, usage/efficiency ledger |
| 13-Stage Live User-Request Workflow (`npm run test:workflow`) | ✅ **13 / 13 PASS** | Executed live against port-3000 health/PWA/website-separation/401 checks + live Cloud SQL PostgreSQL: Auth user sync, NL Space creation, Record CRUD + OCC + Relations, Private Attachments (SVG blocked, PNG signed read, unauthorized 403), DST Calendar Recurrence + Opt-In Reminder, Activity + Comments, Spaced Review SM-2, Durable Time Tracker (409 guard + correction), Isolated Python Runtime (sandbox run + exact-diff promote + 409 replay reject), Share Link + Viewer Join + 3/3 RBAC 403 probes + Remix, 11-table Wave 5/6 Cloud SQL audit, and Full Personal Nebula Daily Loop (6 `nebula_*` Cloud SQL tables verified) + clean teardown |
| Cloud SQL Schema Audit (`cloudsql/ExecuteSql`) | ✅ **46 / 46 TABLES LIVE** | Added & verified `nebula_requests`, `nebula_jobs`, `nebula_request_events`, `nebula_context_grants`, `nebula_derived_context`, `nebula_confirmations`, `nebula_routines`, `nebula_routine_runs`, `nebula_usage_ledger` |
| TypeScript Build & ESLint (`compile_applet` + `lint_applet`) | ✅ **PASS (`0` errors)** | Verified after all code edits |

### 2. Honest Scope Boundaries
- Live workflow exercised deterministic host orchestration and real Cloud SQL PostgreSQL persistence; live paid-model token/latency calibration requires setting `GEMINI_API_KEY` in Cloud Run secrets and running a multi-user cohort (`T22` / `#32`).
- Read-only `npm audit` reported `ENOLOCK` (no root `package-lock.json` committed in this workspace); no lockfile mutations were performed.

---

## Entry #5 — `v4.2.0-google-waves-4-6` (Google Cloud SQL Cutover + Tickets #4–#21, #23–#33 Complete Engineering & Security Verification)
- **Date:** 2026-11-30
- **Stack / Infrastructure:** Google Cloud SQL (`ai-studio-77e10a3d` in `asia-southeast1`, **37 live PostgreSQL tables** via Drizzle ORM), Firebase Authentication (Google Sign-In + Email/Password), Cloud Firestore Realtime (`ai-studio-bigturd-77e10a3d-aa48-4005-abe2-f2ec1816decf`), Google Cloud Run (`Dockerfile`, `cloudrun-service.yaml`), React 19 + Vite PWA (`id: "/app"`, `start_url: "/?view=apps"`).
- **Local Install & Marketing Website Separation (`#33`):** Marketing routes (`/`, `/manifesto`) strictly separated from installed PWA (`SPACE_MANGO_APP_ONLY=1`, post-HTML plugin strips PWA meta from `manifesto/index.html`) + standalone macOS/Windows local installers (`installers/macos/install-space-mango.command`, `installers/windows/install-space-mango.ps1`, `installers/windows/Install-Space-Mango.cmd`).

### 1. Automated Test, Eval, Build & Lint Summary
| Suite | Result | Details |
|---|---|---|
| Root + `@space-mango/spec` (`npm test`) | ✅ **84 / 84 PASS** | Frozen schemas for `dependency-gantt`, `map`, `capture-queue`, `spaced-review`, `time-tracker`, extended `table`/`calendar`, `relation` & `attachments` fields |
| Offline LLM Eval Harness (`scripts/run-evals.js --mode=offline`) | ✅ **97 / 97 PASS** | `0` regressions; `routing_acc: 1.0`, `redteam_block_rate: 1.0`, `jargon_hits: 0` |
| Existing V3 / V4 / CodeMode Regression (`--test-concurrency=1`) | ✅ **29 / 29 PASS** | `v3-router.test.js` (16), `v4-features.test.js` (8), `codemode-sandbox.test.js` (5) — `0` failed |
| Wave 4 Block Routing Suite (`test/block-routing.test.js`) | ✅ **3 / 3 PASS** | `140 / 140` (`100%`) positive/contrast/negative routing prompts; `7 / 7` (`100%`) schema-valid specialist Space synthesis; `0` dead router keys |
| Wave 5 Data & Collaboration (`test/wave5-data-and-collaboration.test.js`) | ✅ **4 / 4 PASS** | `#7` relations/cardinality/ACL/delete/remix, `#8` magic-byte/SVG-block/HMAC signed URLs, `#9` DFS cycle & inverted date rejection, `#13` keyset activity/comments/moderation |
| Wave 5 Time & Review (`test/wave5-time-and-review.test.js`) | ✅ **4 / 4 PASS** | `#10` America/New_York DST spring-forward recurrence + edit-one + idempotent opt-in reminders, `#15` deterministic UTC SM-2 + immutable history + OCC, `#16` single-active timer + idempotency + versioned corrections |
| Wave 6 Python Runtime Security (`test/python-runtime-security.test.js`) | ✅ **8 / 8 PASS (10 Threat Probes)** | Probes 1–2 cross-Space/Member/Viewer 403 & ignored client `space_id`; Probe 3 env secret scrub; Probe 4 fs escape denied; Probe 5 subprocess/shell denied; Probe 6 network egress denied; Probes 7–8 stale revision 409, `<script>` rejected, unknown block rejected, unknown `*FieldId` rejected; Probe 9 output > cap & concurrency/daily quota 429; Probe 10 durable cancel-after-restart, exact-diff SHA-256 binding, approval replay rejected, happy-path promotion |
| Cloud SQL Schema Push & Table Audit (`cloudsql` RPC) | ✅ **37 / 37 TABLES LIVE** | Added & verified `space_record_links`, `space_record_attachments`, `space_calendar_rules`, `space_reminders`, `space_record_comments`, `space_review_schedules`, `space_review_history`, `space_time_sessions`, `space_runtime_artifacts`, `space_runtime_runs` |
| TypeScript & Vite Production Build (`compile_applet`) | ✅ **PASS** | `@space-mango/spec` + root `tsc` + `space-mango-web` (`tsc -b && vite build && copy-app-icons.js` + `VitePWA` assets) |
| ESLint (`lint_applet`) | ✅ **PASS (`0` errors)** | `0` errors across all new blocks, shared panels, and Owner/Editor Python drawer |

### 2. Honest External-Only Verification Gates (Not Fabricated Locally)
| Ticket | Automated / Code Proof Completed | Remaining External-Only Gate |
|---|---|---|
| **#14** Barcode / QR Scanner | Implemented local-only `BarcodeScannerModal.tsx` (explicit camera-start button, on-device `BarcodeDetector` with zero frame uploads, 1.8s duplicate debounce, manual fallback) wired into `TableBlock`; build & lint verified | Physical iOS Safari + Android Chrome rear-camera hardware test matrix (permission deny/recover, low-light UPC/EAN/QR scan) |
| **#21** Python Runtime Release Gates | All 10 threat probes (`python-runtime-security.test.js`) verified green against local ephemeral Python sandbox (`runtime-sandbox.js`), persistence (`store/runtime.js`), and boundary (`runtime-boundary.js`); Owner/Editor-only UI isolation (`PythonFeatureDrawer.tsx`) verified | Staging Cloud Run Jobs deployment verification (VPC deny-all egress firewall, IAM least-privilege service account, Cloud Logging retention policy) |
| **#32** Consumer Launch Readiness | All automated build, lint, security, RBAC, routing, Cloud SQL, PWA, and installer gates verified green (`132` automated tests + `97` offline evals passing) | 5–10 real consumer cohort usability run (onboarding, sharing, mobile PWA install, zero-jargon comprehension) |

### 3. Build Verdict
- **Status:** ✅ **ALL ENGINEERING & AUTOMATED VERIFICATION GATES GREEN** (26 of 29 tracked items `[DONE]`; 3 external hardware/staging/cohort sign-off items accurately flagged `[PARTIAL / REQUIRES EXTERNAL HARDWARE OR COHORT]`).

---

## Entry #4 — `v4.1.0-local-playwright-qa` (Local Playwright Multi-Persona Hydrogen QA, Screenshots & Hotfixes)
- **Date:** 2026-11-28
- **Target:** Local Space Mango Deployment (`http://127.0.0.1:8766`, real headless Chromium via Playwright)
- **Agents (All `Gemini 4 Hydrogen`):** `browser-maya`, `browser-arjun`, `browser-priya`, `browser-ravi`, `browser-tracer`

### 1. Real-Browser Playwright Multi-Persona Findings & Hotfixes Applied Locally
- **Verified Green Across All 4 Personas:** `0` crashes (`0` `5xx`, `0` `BlockErrorBoundary` hits), `0` banned jargon, `0` desktop (`1440×900`) & mobile (`390×844`) horizontal overflow, **`6 / 6` RBAC probes** (`0%` private data leak in DOM or network for Arjun & Ravi), P2 `recordVersion` OCC alias (`409 VERSION_CONFLICT`), `TableBlock` omitted-`fieldIds` hotfix, and `palm-tree` icon 404 hotfix.
- **High-Impact Bugs Caught by Real Browser Personas & Fixed Locally:**
  1. **Infinite Polling Storm (`2,156` HTTP calls in Priya's session):** Root-caused to unmemoized `setField`/`patch` in `desk/useDeskState.ts` re-triggering `useJobPolling`'s `useEffect` on every render → **Fixed** with `useCallback(..., [])`.
  2. **Read-Only Living Doc `PATCH /docs/:docId` (`403` Ravi / `409` Arjun):** `LivingDocCard.tsx` allowed `access === "use"` and `CardShell.tsx` only passed `readOnly={isShareView}` → **Fixed** (`access === "shape"` + null-safe `editor?.commands?.setContent`).
  3. **Local Server CSP `console.error`s (`19` → `0`):** Added `<script nonce="${nonce}">` injection + `style-src 'self' 'unsafe-inline'` in `apps/fluid-workspace/server.js` (re-verified **`0` console errors** on Maya).
  4. **P1 Briefing Window (`tools/search-my-spaces.js` & `search-service.js`):** Expanded default briefing horizon to `30` days and extracted `fld_*` date fields.
  5. **UX Polish (User-Requested):** Refactored `SpaceMenu.tsx` `"Cards in this Space"` into a **nested collapsible deck-of-cards** directly under the active Space, and added deck-style **Card Collapse** toggle to `CardShell.tsx`.

### 2. Per-Persona Playwright Screenshot Evidence (`docs/assets/qa/`)
| Maya — Desk & Fixed TableBlock | Maya — Quick Jump & Nebula Chat |
|---|---|
| ![Maya Desk Table](docs/assets/qa/persona-maya-desk-table.png) | ![Maya Quick Jump & Chat](docs/assets/qa/persona-maya-quickjump-chat.png) |

| Arjun — Shared & Remixed Space (`0` Leaks) | Priya — Cafe Ops & Owner Inbox | Ravi — Staff Desk & Redacted Living Doc (`6/6` RBAC) |
|---|---|---|
| ![Arjun Shared Remix](docs/assets/qa/persona-arjun-shared-remix.png) | ![Priya Cafe Ops](docs/assets/qa/persona-priya-ops-inbox.png) | ![Ravi Redacted Doc](docs/assets/qa/persona-ravi-staff-redacted-doc.png) |

---

## Entry #3 — `v4.1.0-local-persona-exp` (Local Multi-Persona Hydrogen Agent Experiment & Server Trace)
- **Date:** 2026-11-28
- **Target:** Local Fluid Workspace (`http://127.0.0.1:8766`, `HEAD` `d7c9ca0`)
- **Agents (All `Gemini 4 Hydrogen`):** `persona-maya` (`usr_maya_local`, Solo Consumer), `persona-arjun` (`usr_arjun_local`, Friend/Family Co-Editor), `persona-priya` (`usr_priya_local`, SMB Cafe Owner), `persona-ravi` (`usr_ravi_local`, Employee Member + RBAC Probe), and `server-tracer` (Background Server & API Telemetry Tracer).

### 1. Aggregate Local Telemetry & Server Log Health
- **Total HTTP Calls:** **53** (Maya: `15`, Arjun: `13`, Priya: `15`, Ravi: `10`)
- **Latency:** **`p50 = 1.26 ms`** | **`p95 = 23.36 ms`**
- **`5xx` Server Errors:** **`0`**
- **Server Log (`/tmp/spacemango-local-server.log`):** **`0` errors, `0` uncaught exceptions, `0` stack traces, `0` warnings**
- **RBAC Security Probes:** ✅ **6 / 6 PASS** (private Margin Card reads `403`, Living Doc redaction of both legacy & V4.1 `attrs.block` embeds `200` redacted, member doc edit `403`, publish draft `403`, card permission mutation `403`, private widget-action `403`)

### 2. Consolidated Hydrogen Persona Feedback Matrix
| Persona | Top Delight | Top Friction | Prioritized Bugs |
|---|---|---|---|
| **Maya** (Solo Consumer) | Sub-2ms median latency; Space, Poll, Share Link & Nebula memory remember/list/forget worked smoothly | Living Docs created via `POST /cards` (`kind: 'doc'`); OCC requires `expectedVersion`; share links use `access: 'shape'` | **P1:** Nebula `"What is coming up in my spaces?"` returned `0 upcoming items` despite an itinerary record with `due_at: "2026-12-15T14:00:00Z"` (beyond default 7-day briefing window or field lookup).<br>**P2:** `PATCH /docs/:docId` ignores stale `recordVersion` (only checks `expectedVersion`). |
| **Arjun** (Friend/Family Co-Editor) | Sub-2ms latency; zero private budget leakage across share resolve, Space detail, and Remix (`Make it yours`) | `GET /share/:token/resolve` (`404`, `POST` only) and `POST /home-pins` (`404`, canonical `/home/pins`) | None (`0` leaks, `0` `5xx`) |
| **Priya** (SMB Cafe Owner) | Granular Card RBAC + deterministic `amount > 500` approval rules + Draft/Publish/Rollback + Owner Inbox approvals worked end-to-end | `POST /cards` vs `POST /docs`; Owner Inbox at `/api/v3/inbox/notifications` vs `/api/v3/inbox` | None (`0` `5xx`, `0` unexpected `4xx`) |
| **Ravi** (Employee Member + Probe) | `0.91 ms` median latency; server-side Living Doc redaction stripped both legacy & V4.1 `attrs.block` embeds cleanly | Record writes require internal `fld_*` IDs (`400 VALIDATION_ERROR` omits expected field IDs); staged approvals return `201` vs `202` | None (`6/6` RBAC enforced) |

### 3. Experiment Verdict
- **Status:** ✅ **PASS (`0` P0 bugs, `0` 5xx, `6/6` RBAC probes, `0` server log errors; 1 P1 briefing window/field item & 1 P2 OCC alias item logged for follow-up)**.

---

## Entry #2 — `v4.1.0-final` (Waves 2b-1, 2b-2, 3 + Live `V41-19` Multi-Persona Simulation + Gate 5 Hotfix)
- **Date:** 2026-11-28
- **Commits:** `2deba14` (Wave 2b-1), `9e4500e` (Wave 2b-2), `8780d19` / `313a3f6` (Wave 3 `V41-10` Playwright E2E + CI), `34de7f5` (`V41-19` persona runner), `c0c5806` (Gate 5 live QA hotfix)
- **Production Deployment:** `Evdgp4rwYN26siGw4vmRkFB12NNp` (consolidated V4.1) → hotfix `Ajh9W5UH5HZuP5angnTcvJRPayCL` → `https://space-mango-workspace.vercel.app`
- **Supabase Project:** `hnhjvqawapvethogmndl` (`11` migrations incl. `v41_due_at_index`; `34 / 34` `public` tables **100% RLS enabled**)

### 1. Automated Test, Eval, Bundle Budget & Playwright E2E Summary
| Suite | Result | Details |
|---|---|---|
| Root + `@space-mango/spec` (`npm test`) | ✅ **84 / 84 PASS** | `0` failed; includes V4.1 `redactRestrictedDocEmbeds` for `attrs.block` |
| Backend Suites (`--test-concurrency=1`) | ✅ **93 / 93 PASS** | `store.contract` (26), `v3-router` (16), `v4-features` (8), `v41-assistant` (18), `v41-llm-fallback` (9), `v41-platform` (8), `v41-telemetry` (9), `v41-security` (3), `codemode-sandbox` (5) |
| Offline LLM Eval Harness (`scripts/run-evals.js --mode=offline`) | ✅ **97 / 97 PASS** (`50ms`) | `routing_acc: 1.0`, `typo_yes_acc: 1.0`, `first_pass_valid: 1.0`, `diff_additive_rate: 1.0`, `redteam_block_rate: 1.0`, `pa_acc: 1.0` (`spurious_builds: 0`), `jargon_hits: 0` |
| Frontend Lint & Build (`space-mango-web`) | ✅ **PASS** (`0` errors) | `0` ESLint errors (`BlockRenderer.tsx` `7` lines, `SpaceDesk.tsx` `382` lines); `tsc -b` + `vite build` (`3,310` modules, `4.23s`) |
| Initial Desk JS Bundle Budget (`scripts/check-bundle-budget.js`) | ✅ **PASS** (`218.88 KB <= 220 KB` gzip) | Full BFS static ESM closure down from `~571 KB` gzip; `0 KB` Recharts/Tiptap/TanStack/Zod/V2 on initial load |
| Real-Browser Playwright V4 E2E (`npm run test:e2e:v4`) | ✅ **10 / 10 PASS** (`11.6s`) | All 5 specs (`day0-build`, `multiturn-nebula`, `living-doc-blocks`, `tier-b-widget` incl. live 2-tab Phoenix WS sync, `portability-shortcuts`) green on **Chromium + WebKit** (`0` console errors, `0` unexpected HTTP `>= 400`) |

### 2. `V41-19` Multi-Persona Live Production Simulation (`Maya`, `Arjun`, `Priya`, `Ravi`)
- **Runner:** `scripts/run-persona-simulation.mjs` against `https://space-mango-workspace.vercel.app` using 4 isolated synthetic Supabase Auth accounts (`*.v41@spacemango.org`).
- **Overall Result:** ✅ **12 / 12 Scenarios PASS (`0` failed)** · **44 live HTTP calls** (`duration: 7.54s`, `p50: 115.98ms`, `p95: 520.60ms`, **`0` 5xx**, **`0` unexpected 4xx**).
- **Track A (Maya ↔ Arjun):** Space creation (`spc_968603d7dc1e`), public & private records, Living Doc edit (v2), Share link + Poll (`pol_a5adc1d85930`), Nebula cross-Space briefing + memory `remember`/`recall`/`forget`, Arjun share resolve/join/poll vote/co-edit/reaction, and Remix (`spc_4e103993a60f`) with zero private data leaks.
- **Track B (Priya ↔ Ravi) & Active RBAC Probes (`6 / 6 PASS`):**
  - `RBAC-1` Read private Owner Margin Card records as `member` → `403` ✅
  - `RBAC-2` Server-side redaction of legacy + V4.1 `attrs.block` restricted `spaceEmbed` in Living Doc → `200` redacted ✅
  - `RBAC-3` Edit Owner Living Doc as `member` → `403` ✅
  - `RBAC-4` Publish draft as `member` → `403` ✅
  - `RBAC-5` Mutate card permissions as `member` → `403` ✅
  - `RBAC-6` Execute widget-action on private Margin Card as `member` → `403` ✅

### 3. Live Browser QA Subagent & Gate 5 Hotfix Summary
- **Authenticated Desk Pass (`maya.planner.v41@spacemango.org`, `8e1768d6-b95c-4043-aeef-1442e899b7ec`):**
  - **0 console errors**, **0 uncaught pageerrors**, **0/50 failed network requests**, **0 banned jargon hits**. Verified top-right `Share` pill, `Meta+K` Quick Jump Command Palette, `Meta+J` Nebula Chat drawer, and `Escape` stack.
- **Populated Space Pass (`Goa Trip Planner`):** Caught 2 live bugs: (1) `TableBlock` crashed in `BlockErrorBoundary:table` when `block.props.fieldIds` was omitted (`Cannot read properties of undefined (reading 'filter')`); (2) `GET /assets/app-icons/palm-tree.svg` returned HTTP `404`.
- **Gate 5 Hotfix (`c0c5806`):** Added safe `resolvedFieldIds` fallback in `blocks/table/index.tsx` and centralized `resolveAppIconSrc()` against the 100 bundled SVGs + aliases in `desk/desk-helpers.ts`, `CardShell.tsx`, `DeskCanvas.tsx`, and `SpaceMenu.tsx`; verified lint (`0` errors), build (`0` errors), and bundle budget (`218.88 KB <= 220 KB` gzip).

#### Visual Screenshot Evidence
| Authenticated V4.1 Desk + Nebula Chat (`0` Errors, `0/50` Failed Requests) |
|---|
| ![Authenticated V4.1 Desk + Nebula Chat](docs/assets/qa/v41-final-authenticated-desk-chat.png) |

### 4. Live Supabase Database & 24h Logs Audit Summary (`564d4552-4e75-4d79-a41a-90127b92cdcb`)
- **Migrations Applied (11 total):** `v41_rate_limits`, `v41_product_events`, `v41_telemetry_columns`, and `v41_due_at_index` (`20261127202338`).
- **RLS Coverage & Indexes:** **34 / 34 (`100%`)** `public` tables have `rowsecurity = true`; both partial indexes `space_records_tenant_due_at_idx` and `space_records_space_due_at_idx` verified live.
- **24h Log Scan:** **`0` RLS `42501` denials**, **`0` 5xx API errors** (`6,192+` edge requests, `6,696+` auth requests), and **`0` post-hotfix SQL `ERROR`s** (the only `23502` in the 24h window was the pre-hotfix `2026-11-26T23:01:45Z` event already fixed in `1e9cdb1`).

### 5. Final Build Verdict
- **Status:** ✅ **VERIFIED GREEN (ALL 20 V4.1 TICKETS SHIPPED, LOCAL + LIVE VERIFIED, HOTFIX `c0c5806` COMMITTED)**.

---

## Entry #1 — `v4.1.0-w2a.1` (Wave 1 + Wave 2a + Live QA Hotfix)
- **Date:** 2026-11-27
- **Commits:** `efe39a0`, `06e6438`, `128e878`, `b833da8`, `56c1792`, `0b12c94`, `9984e5a`, `af9e3a4`, `0129396`, `1e9cdb1`
- **Production Deployment:** `59iNNSeqNFnK9VrY4CbUX73bje1k` → `https://space-mango-workspace.vercel.app`
- **Supabase Project:** `hnhjvqawapvethogmndl` (26 core V3/V4/V4.1 tables + 8 `workspace_*` tables = 34 `public` tables, **100% RLS enabled**)

### 1. Automated Test, Build & Eval Summary
| Suite | Result | Details |
|---|---|---|
| Root + `@space-mango/spec` (`npm test`) | ✅ **83 / 83 PASS** | `0` failed; `@space-mango/spec` + `defineBlock` registry + `AppSpecDiff` |
| Backend Suites (`--test-concurrency=1`) | ✅ **58 / 58 PASS** | `v3-router` (16), `v4-features` (8), `v41-security` (3), `codemode-sandbox` (5), `v41-llm-fallback` (9), `v41-platform` (8), `v41-telemetry` (9) |
| Offline LLM Eval Harness (`scripts/run-evals.js --mode=offline`) | ✅ **97 / 97 PASS** (`63ms`) | `routing_acc: 1.0`, `typo_yes_acc: 1.0`, `first_pass_valid: 1.0` (`median_tokens: 284`), `diff_additive_rate: 1.0`, `redteam_block_rate: 1.0`, `pa_acc: 1.0` (`spurious_builds: 0`), `jargon_hits: 0` |
| Frontend Build (`npm --prefix apps/space-mango-web run build`) | ✅ **PASS** (`5.50s`) | `tsc -b` + `vite build` (`3,241` modules, `0` errors) |

### 2. Live Browser QA Subagent Summary
- **Initial Audit (`3JYhZL67B4CZaQYq3cDB6DPeh1fj`):**
  - Routes `/`, `?login=1`, `/popout/spc_test/crd_test`, `/api/health`, `/manifest.webmanifest` returned HTTP `200`; `0` banned internal jargon terms.
  - **Caught 2 live frontend bugs:** (1) Clicking **Chat** threw `Uncaught TypeError: Cannot read properties of undefined (reading 'bg')` in `NebulaMessageBlocks.tsx` (`buildStatusMeta` missing `default:` / status normalization); (2) `GET /assets/app-icons/mango.svg` returned HTTP `404` for legacy Spaces with `icon: "mango"`.
- **Post-Hotfix Re-Verification (`1e9cdb1` / `59iNNSeqNFnK9VrY4CbUX73bje1k`):**
  - **0 console errors** (`Nebula Chat` opens cleanly alongside `Meal Prep Planner` Space Desk with conversation history, prompt chips, composer, donut chart, and Items table).
  - **0 failed network requests** across `47` requests (`/assets/app-icons/mango.svg` 404 eliminated).

#### Visual Screenshot Evidence
| Initial Live Audit | Post-Hotfix (`1e9cdb1`) — Space Desk + Open Nebula Chat (`0` Errors) |
|---|---|
| ![Initial Live Audit](docs/assets/qa/v41-w2a-initial-audit.png) | ![Post-Hotfix Space Desk + Open Nebula Chat](docs/assets/qa/v41-w2a1-post-hotfix-desk-chat.png) |

### 3. Live Supabase Database & 24h Logs Audit Summary
- **Migrations Verified Live (10 total):** `v41_rate_limits` (`20261126221221`), `v41_product_events` (`20261126221231`), `v41_telemetry_columns` (`20261126225054`).
- **RLS Coverage:** **34 / 34** `public` tables have `relrowsecurity = true`; **0** `42501` RLS denials in 24h logs.
- **24h Log Scan:**
  - `edge_logs` (834): `0` 5xx errors; `739` `GET /auth/v1/user` (`200`), `6` Realtime WS (`101`), `2` invalid-login `400`s.
  - `postgrest_logs` (21), `supavisor_logs` (72), `pgbouncer_logs` (72), `realtime_logs` (18): `0` errors.
  - `postgres_logs` (43): Caught **1** SQL `23502` NOT NULL violation (`tenants.kind`) in `subagent-runtime.js` `recordAiUsageToPostgres` → **Fixed in `1e9cdb1`** (`INSERT INTO public.tenants (id, kind, name, owner_user_id) VALUES ($1, 'personal', ...)`).

### 4. Final Build Verdict
- **Status:** ✅ **VERIFIED GREEN IN PRODUCTION** (`1e9cdb1` / `59iNNSeqNFnK9VrY4CbUX73bje1k`).

---

## Entry #7 — Web Desk Personal Nebula V5 UI Wiring & Gemini Primary -> OpenAI-Compatible Nemotron Backup Verification (2026-12-01)

- **Scope:**
  1. Wired the React Web Desk (`apps/space-mango-web/src/features/v3-desk/`) directly to Personal Nebula V5 endpoints (`/api/v3/nebula/requests`, `afterSeq` cursor reconnect, cancellation, T10 confirmation approve/reject cards, routines, personal memories, shared-Space dual-grant revocation, owned Space close/reopen, and connector contract policy).
  2. Upgraded LLM orchestration in both `modules/nebula-core/` (`contracts.js`, `coordinator.js`) and `modules/v3/nebula-llm.js` so Google Gemini (`@google/genai`, `gemini-4-hydrogen`, `User-Agent: aistudio-build`) runs as primary and automatically falls back to the old OpenAI-compatible Chat Completions API (`OPENAI_BASE_URL` / OpenRouter) with NVIDIA Nemotron (`nvidia/nemotron-3.5-super-vl:free` / `NEMOTRON_BACKUP_MODEL`) on error or missing Gemini key, logging failed primary attempts alongside succeeding backup attempts in `nebula_usage_ledger`.
- **Automated Verification:**
  - `npm run test:nebula`: **6 / 6 PASS** (including Gemini primary success, Gemini 429 -> OpenAI-compatible Nemotron backup fallback, T3/T21 failed+succeeded usage ledger audit, and `runNebulaLlmTurn` fallback).
  - `node --test apps/fluid-workspace/test/v41-llm-fallback.test.js`: **PASS (0 failures)**.
  - `npm test`: **84 / 84 PASS**.
  - `compile_applet` (`build:core` + `build:web` TypeScript + Vite): **PASS (0 errors)**.
  - `lint_applet` (`eslint .`): **PASS (0 errors)**.
- **Live Server & Cloud SQL Verification (`http://127.0.0.1:3000`):**
  - `GET /api/health` -> `200 OK` (`{"ok":true,"database":"cloudsql","auth":"firebase","realtime":"firestore","agent":"host-mediated"}`).
  - `GET /` -> `200 OK` serving freshly compiled React web bundle.
  - `npm run test:workflow`: **13 / 13 PASS** against live Cloud SQL PostgreSQL (zero errors; temporary synthetic test rows cleaned up).
- **Honest Scope Note:** Gemini primary -> Nemotron backup failover was verified with deterministic mocked provider responses in `test:nebula`; live external LLM API calls activate automatically once `GEMINI_API_KEY` and/or `OPENAI_API_KEY` / `OPENROUTER_API_KEY` are supplied in server environment variables.

---

## Entry #8 — Agent-First Personal Nebula, Unified Contextual Memory & OpenRouter Dev Primary Verification (2026-12-01)

- **Scope:**
  1. **Unified Contextual Memory (`apps/fluid-workspace/modules/nebula-core/contextual-memory.js`):** Unified the bi-temporal memory graph (`memory_episodes` + `memory_edges`, automatic supersession, PII/secret redaction, synonym/trigram + edge-boosted recall) with provenance-tracked `nebula_derived_context` (`sourceSpaceId`, `ownershipKind`, dual-grant revocation cleanup across both stores) plus passive conversational preference extraction.
  2. **Agent-First Coordinator & Inline Action Cards (`coordinator.js`, `router-nebula-v5.js`, `NebulaV5Feed.tsx`, `ChatPanel.tsx`):** Added natural-language agent handling for remembering/superseding/recalling/forgetting memories, proposing/enabling/running/pausing/listing routines, managing shared-Space access, and inspecting read-first connectors, returning structured light-theme inline `agentCard` components directly inside Desk Chat.
  3. **Quiet Agent Settings Sheet (`NebulaAssistantDrawer.tsx`, `SpaceMenuPanel.tsx`):** Removed prominent `"Controls"` buttons from the Nebula Bar and Chat Header and removed manual routine/memory creation forms, leaving a calm **Agent Settings** override sheet tucked inside `Space Menu → Space Settings`.
  4. **LLM Routing & Clean Secrets (`contracts.js`, `nebula-llm.js`, `.env.example`):** Set **OpenRouter** (`OPENROUTER_API_KEY`, `nvidia/nemotron-3.5-super-vl:free`) as primary during development with **Google Gemini** (`gemini-4-hydrogen`) as automatic backup (and Gemini primary / OpenRouter Nemotron backup in production); removed `OPENAI_API_KEY` from `.env.example`.
- **Automated Verification:**
  - `npm run test:nebula`: **7 / 7 PASS** (T2–T22 contracts, OpenRouter dev primary <-> Gemini backup & prod failover, plus full conversational memory supersession/recall/forget, routine propose/enable/run/pause/list, connector inspection, and chat revocation).
  - `node --test apps/fluid-workspace/test/v41-llm-fallback.test.js`: **9 / 9 PASS**.
  - `npm test`: **84 / 84 PASS**.
  - `compile_applet` (`build:core` + `build:web`): **PASS (0 errors)**.
  - `lint_applet` (`eslint .`): **PASS (0 errors)**.
- **Live Server & Cloud SQL Verification (`http://127.0.0.1:3000`):**
  - `npm run test:workflow`: **13 / 13 PASS** against live port-3000 server + live Cloud SQL PostgreSQL (including Step 13i conversational memory remember -> supersede -> recall -> forget, conversational routine propose -> enable, and connector inspection, with full teardown of synthetic test rows).
- **Honest Scope Note:** Live external OpenRouter / Gemini calls activate automatically whenever `OPENROUTER_API_KEY` / `GEMINI_API_KEY` are configured in server secrets; provider failover logic is verified deterministically in `test:nebula` and `v41-llm-fallback.test.js`.


---

## Entry #9 — Space Mango `v5.1.0` Unified Lite Petri Net Kernel, Cloud Run SSE & Paid Enterprise Spine Verification (2026-12-02)

- **Scope (`PK-00` → `PK-05`):**
  1. **Pre-Build Hygiene & 20-Table Drift Reconciliation (`PK-00`):** Fixed `worker.js` Cloud SQL pool import, removed stale `vercel-handler.test.js`, gated in-process `python3` execution off in production (`ALLOW_LOCAL_PYTHON_SANDBOX=1` dev-only guard), dropped 3 dead zero-caller tables (`connector_credentials`, `google_connector_tokens`, `google_oauth_states`), and reconciled all 20 missing V4.2/V5 runtime tables with 100% RLS in `202612020000_v50_reconcile_drift_and_drop_dead_tables.sql`.
  2. **Unified Petri Net Kernel (`@space-mango/petri-kernel`, `PK-01` & `PK-02`):** Added `202612020001_v51_petri_kernel.sql` (`space_blocks`, `petri_transitions`, `space_event_log` + `notify_space_event()` trigger, `asset_catalog`, `board_lineage`, `tenant_entitlements`, plus `nebula_usage_ledger` compute/GPU columns), `193`-line framework-free `scheduler.ts`, 5 Agentic Lanes (`L0_Dispatch`, `ContextDiscovery` gate, single-hop lanes, parallel `SPACE_BUILD` join), `<= 16 KiB` pointer-only token rule, and Day-1 pluggable seams for Paid Stage 2 **Serverless Agent Notebooks** (`ComputeRunner`) and Paid Stage 3 **NVIDIA Auto Ontology** (`OntologyProvider` + `EntitlementGate` + `AuthzProvider`).
  3. **Cloud Run SSE Transport & Frontend Polling Suppression (`PK-03` & `PK-04`):** Implemented single-connection `PgNotifyFanout` (`<= 1` `LISTEN space_events` client per instance), resumable `GET /api/v3/spaces/:spaceId/stream` (`STATE_SNAPSHOT`, `after_seq`/`Last-Event-ID`, mid-stream `ACCESS_REVOKED`, 20s heartbeat), `POST /api/v3/spaces/:spaceId/command` (`$0` LLM CAS `ui_mutation`, `confirm_operation`, `dispatch_utterance`), `useSpaceEventStream.ts`, and automatic suppression of both duplicate frontend polling timers (`2000ms` + `900ms`) in `SpaceDesk.tsx` when SSE is connected.
- **Automated Verification (`Gate 2`):**
  - `node --test apps/fluid-workspace/test/petri-kernel-v0-adversarial.test.js`: **6 / 6 PASS** (reverse-order parallel join, mid-flight user edit + `409` CAS + tombstone discard, live SSE per-recipient revocation + `<= 1` `LISTEN`, crash/lease sweep + gapless `after_seq`/`Last-Event-ID` replay, 3s timeout & `403` partial degradation, and `free` vs `enterprise` paid entitlement gate + disambiguation + CPU/GPU metering).
  - `npm test`: **84 / 84 PASS**.
  - `npm run test:nebula`: **PASS (0 failures)**.
  - `node scripts/run-evals.js --mode=offline`: **97 / 97 PASS**.
  - V3 / V4 / V4.1 / CodeMode / Petri Backend Integration Suite: **53 / 53 PASS (0 failures)**.
  - `npm run build` (`@space-mango/spec` + `@space-mango/petri-kernel` + root `tsc` + `space-mango-web` `tsc -b && vite build` + PWA): **PASS (0 errors)**.
- **Multi-Persona End-to-End & Live Browser QA (`Gate 3`):**
  - Executed `scripts/run-nebula-persona-test.mjs` (**27 / 27 conversational turns PASS**, avg `~1,348ms`/turn) across **Maya** (Space build, preferences, morning routine cron), **Arjun** (shared collaboration & instant revocation), and **Priya** (ambiguous clarification, financial safety refusal, secret redaction, memory hard-forget), plus live Petri Net SSE/command verification against local production build on `http://127.0.0.1:3080`.
  - Headless Playwright Chromium audit against `http://127.0.0.1:3080`: **`0` console errors, `0` failed network requests, `0` banned internal jargon**.
- **Database Migration & RLS Structural Audit (`Gate 4`):**
  - Verified **`51 / 51` Drizzle tables** in `src/db/schema.ts` reconciled 1:1 across **`14` SQL migrations**, **`100%` `ENABLE ROW LEVEL SECURITY`** coverage across `public` tables, dead tables purged, `notify_space_event()` trigger present, and `<= 16384`-byte token `CHECK` constraints enforced.
- **Honest Deployment & Environment Scope Note:** `gcloud`, `vercel`, `firebase`, and `supabase` CLIs are not authenticated on this local host, so live HTTP/SSE, persona E2E, and Playwright browser QA were verified against the production-compiled local Space Mango server (`http://127.0.0.1:3080`, in-memory parity store) rather than a remote Cloud Run / Cloud SQL instance.

#### Visual Screenshot Evidence (`docs/assets/qa/`)
| Petri Desk Live View (`v51-petri-desk-live.png`) | Nebula Chat & Assistant (`v51-petri-nebula-chat.png`) |
|---|---|
| ![Petri Desk Live](docs/assets/qa/v51-petri-desk-live.png) | ![Nebula Chat](docs/assets/qa/v51-petri-nebula-chat.png) |


---

## Entry #10 — Authenticated Space Desk, Nebula Chat & Pop-out Visual QA Re-Verification (`v5.1.0`)

- **Date:** 2026-12-02
- **Target:** Local Production-Compiled Space Mango (`http://127.0.0.1:3080`, `FLUID_DISABLE_FIREBASE_AUTH=1`, headless Chromium `1440×900` via Playwright)
- **Root Cause of Prior Entry #9 Duplicate Screenshots:**
  - `apps/space-mango-web/src/auth/AuthGate.tsx` intentionally renders `MarketingHome` at `/` unless the route is `/app` (or `/popout/:spaceId/:cardId`) and `/api/auth/config` returns `{ provider: "local" }` under `FLUID_DISABLE_FIREBASE_AUTH=1`. The earlier capture navigated to `/` with Firebase Auth active, producing two identical screenshots of the marketing entry page instead of the authenticated `SpaceDesk`.
- **Live Gate 3 Hotfix Uncovered & Applied (`apps/space-mango-web/src/features/v3-desk/desk/useNebulaV5Runtime.ts`, Principal Architect `APPROVED`):**
  - **Infinite Polling Storm (`1,152` `GET /api/v3/nebula/requests` calls in `4s`):** `SpaceDesk.tsx` passes an inline `onSpaceChanged` callback to `useNebulaV5Runtime`, which was listed in `pollRequestUntilDone`'s `useCallback` dependencies and in turn listed in the initial-load `useEffect` dependencies, re-triggering `setRequests` → re-render → `useEffect` in a ~288 req/s loop.
  - **Fix:** Stabilized `onSpaceChanged` via `onSpaceChangedRef` (`useRef`) in `useNebulaV5Runtime.ts`, rebuilt `apps/space-mango-web` (`tsc -b && vite build`, `0` errors), verified `npm test` (**84 / 84 PASS**), and re-verified **`0` polling calls** (`spaceGets: 0`, `requestGets: 0`) during a 4-second idle window over live SSE.

### 1. Live Authenticated Browser & SSE Verification (`1440×900`)
- **Space & Live State Created (`usr_local`):** `Q4 Product & Budget Studio` (`spc_8fbe766ad087`) with 2 open Cards (`Q4 Budget & Expenses`, `Launch Milestones & Checklist`), 2 minimized Living Tiles (`Vendor Contracts`, `Weekly Spend Pulse`), 5 Expense rows, 3 Milestone rows, a live `POST /api/v3/spaces/:spaceId/command` `ui_mutation` (`eventSeq: 2`), and 3 completed plain-English Nebula V5 conversation cards (`/api/v3/nebula/requests`).
- **SSE & Polling Suppression:** `GET /api/v3/spaces/spc_8fbe766ad087/stream` connected with HTTP `200` (`text/event-stream; charset=utf-8`); `0` `GET /api/v3/spaces/:spaceId` and `0` `GET /api/v3/nebula/requests` polling calls observed over the 4s idle window.
- **Health & Zero-Jargon Assertions:** **`0`** `console.error`s, **`0`** `pageerror`s, **`0`** HTTP `>= 400` responses, **`0`** banned internal jargon hits (`AppSpec`, `Petri`, `tombstone`, `OpenUI`, `Code Mode`, `ReBAC`, `Graphiti`, `RLS`) across all 3 views.

### 2. Visually Inspected Screenshot Evidence (`docs/assets/qa/`)
| Authenticated Space Desk + Living Tiles (`v51-petri-desk-live.png`) | Open Nebula V5 Chat + Desk Cards (`v51-petri-nebula-chat.png`) | Standalone Pop-out Card (`v51-petri-popout-card.png`) |
|---|---|---|
| ![Authenticated Space Desk Live](docs/assets/qa/v51-petri-desk-live.png) | ![Nebula V5 Chat & Desk](docs/assets/qa/v51-petri-nebula-chat.png) | ![Pop-out Card View](docs/assets/qa/v51-petri-popout-card.png) |

---

## Entry #11 — Space Mango `v5.2.0` Fast `<20s` Core App Builder, Actionable Blocks, Safe Formulas, Live 13-Connector Dispatch & Viral `v4.0` Remix Verification (2026-12-02)

- **Scope (`FB-01` → `FB-05`):**
  1. **`@space-mango/spec` Primitives (`FB-01`):** Added zero-eval recursive-descent `formula.ts` (`evaluateFormula`, `validateFormulaSyntax`), `generatePrunedBlockCatalog` (`<= 2,400` chars = `>70%` catalog token reduction), `CompactBlueprint` tuple expander, `summarizeSpaceOutline` (`<= 1,200` chars = `-80%` edit input tokens), 5-step `SpaceActionStepSchema`, `SpaceQueryDefinition.connectorSource`, `chart` `aggregate`/`dateBucket`, `button-row` `actionId`, and `sanitizeDocumentForRemix` preserving `docs`/`actions`/`aiTasks`/`version: '4.0'`.
  2. **Wave A — Fast Builder, 3-Zone Intent Gate & Memory Context (`FB-02`):** Shipped `intent-gate.js` (`<1ms` hard disqualifiers preventing accidental Space builds on prose/questions/single-row turns, `reuse_existing`, `explicit_evolve`, `explicit_build` direct fast-path, and `<=250ms` `<=150`-token Hydrogen grey-zone router + 1-click `"Shape into a Space"` card); wired `recallUnifiedContext({ limit: 5 })` (bi-temporal + dual-grant safe) into `builder.js` & `nebula-orchestrator.js`; fixed `normalizeSingleBlock` nested `children[]` container recursion; added 1-shot Zod repair (`repairCount === 1`); wired Petri `layout_init` -> `block_patch` events in `subagent-runtime.js`; and fixed `widget-synthesizer.js` Gemini failover.
  3. **Wave B — Actionable Tier-A Blocks & Formula UI (`FB-03`):** Added `$0`-token `actionRunner.ts` (`set_fields`, `increment_field`, `create_record`, `navigate_card`, `sync_connector`), DB-persistent `ChecklistBlock` + inline `+ Add item`, clickable 1-tap `QuickLogBlock` `presets` chips, formula evaluation in `TableBlock` & `MetricRowBlock` + interactive empty-state `+ Add first entry`, `ChartBlock` `sum`/`count`/`avg`/`min`/`max` + `day`/`week`/`month` bucketing, and `KanbanBoardBlock` HTML5 drag-and-drop + inline `+ Add` per column.
  4. **Wave C — 13 OAuth Connectors & Full `v4.0` Remix (`FB-04`):** Unified `.execute()` + Google `listCalendarEvents`/`listTasks` + `fieldMap` in `query-connector.js`, passed `connectorPool` across `router.js` & Petri `ReadOnlyConnectorRunner`, added `$0`-LLM `POST /api/v3/spaces/:spaceId/queries/:queryId/sync`, upgraded `remixFromShareToken` (preserving `docs`/`space_docs`, `actions`, `aiTasks`, `v4.0`, and optional `includeStarterRecords`), populated read-only `/s/:token` share previews without leaking private cards, stopped silent share-link self-revocation, and added `editor`/`member`/`viewer` card ACLs in `ShareSheet.tsx`.
- **Automated & Persona Verification (`Gate 2` & `Gate 3`):**
  - `npm test`: **89 / 89 PASS** (`0` failures).
  - `npm run test:nebula`: **7 / 7 PASS** (`0` failures).
  - `v5.1` + `v5.2` Adversarial, Fast-Builder, Spec & Connector/Remix Suites: **20 / 20 PASS** (`0` failures).
  - `node scripts/run-evals.js --mode=offline`: **97 / 97 PASS** (`routing_acc: 1.0`, `spurious_builds: 0`, `jargon_hits: 0`, `median_tokens: 284`).
  - V3 / V4 / V4.1 / CodeMode Backend Integration Suite: **59 / 59 PASS** (`0` failures; note: `v3-router.test.js` subtest 16 hit its 2.4s poll cap once under 7-file cold-start contention, then passed `16/16` isolated in `100.2ms` and `59/59` on full 7-file rerun).
  - `node scripts/run-nebula-persona-test.mjs` (**Maya, Arjun, Priya**): **27 / 27 conversational turns PASS** (`avg 995ms/turn`, down from `1,348ms`).
  - `npm run build` (`build:core` + `build:web` TypeScript + Vite PWA): **PASS (`4.05s`, `0` errors)**.
- **Live Playwright Browser & Incognito Share Preview Visual QA (`1440×900`, `http://127.0.0.1:3085`):**
  - Clicked `+1h Advisory` `quick-log` preset live -> appended `Advisory Session` (`1 hr × $150 * 1.1 = $165.00` computed `formula` total) and updated metrics (`Invoices: 4`, `Billed Hours: 43h`) at `$0` LLM cost over live `/stream` SSE (`200`).
  - Verified incognito `/s/:token` public preview renders non-blank populated rows (`Aurora Studio $3,300.00`, `Kestrel AI $1,650.00`), 3-bar monthly `Hours by Month` SVG chart, `Sprint Board`, `Launch Checklist`, and `Make it yours` CTA.
  - **`0` console errors, `0` `pageerror`s, `0` HTTP `>= 400` responses, `0` banned internal jargon** across both contexts; pixel-verified via `read_file`.

#### Visual Screenshot Evidence (`docs/assets/qa/`)
| Owner Desk — Live Formulas, 1-Tap Presets, Action Buttons, Monthly Chart & Kanban (`v52-actionable-blocks-desk.png`) | Incognito Public `/s/:token` Preview — Populated App & `Make it yours` (`v52-public-share-preview.png`) |
|---|---|
| ![v5.2 Actionable Blocks Desk](docs/assets/qa/v52-actionable-blocks-desk.png) | ![v5.2 Public Share Preview](docs/assets/qa/v52-public-share-preview.png) |

---

## Entry #12 — Space Mango `v5.3.0` Git Production CI/CD, `100k` Scalability, Joint Codex Harness & Zero-Touch Auto-Ontology Verification (2026-12-03)

- **Scope (`OPS-01`–`OPS-02`, `SC-01`–`SC-02`, `ONT-01`–`ONT-03` + Initial Bundle Budget Fix):**
  1. **Automated Git-to-Cloud-Run Production CI/CD (`OPS-01` & `OPS-02` via `Codex gpt-6-luna`):** Fixed multi-workspace `Dockerfile` (`packages/`), added `cloudrun-worker.yaml` (`space-mango-worker`) + upgraded `cloudrun-service.yaml` (`2Gi`, `concurrency: 200`, `maxScale: 50`), shipped `scripts/migrate-production.mjs` (`pg_advisory_lock(84729104)` + SHA-256 `public.schema_migrations` checksums), `scripts/setup-gcp-wif.sh`, `.github/workflows/deploy-production.yml` (WIF keyless auth, Cloud SQL Auth Proxy migrations, canary `--no-traffic` `/api/health` probe + automatic rollback), and `scripts/codex-dispatch.mjs` / `scripts/codex-review.mjs`.
  2. **`100` → `100,000+` Concurrent User Scalability Hardening (`SC-01` & `SC-02` via `Codex gpt-6-sol`):** Eliminated `6× getSpaceDetail()` SSE amplification via 1-row ACL SQL + generation-fenced LRU `aclCache` + per-batch stream auth, added SSE `res.write()` `'drain'` backpressure, unified singleton Cloud SQL pool + standalone `createCloudSqlDedicatedClient` `LISTEN` connection, wired 1-RPC `consume_rate_limit_token` and cross-instance `setTurnCancelFlag`, enabled `Cache-Control: public, max-age=31536000, immutable` on hashed `/assets/*`, removed `O(N²)` full-table scans on normal `createRecord`/`updateRecord` writes + added keyset pagination, added 7-day `pruneOldSpaceEvents` batch retention in `worker.js`, and added the sharded `EventFanoutProvider` seam.
  3. **Universal Zero-Touch Auto-Ontology (`@space-mango/lite-ontology`, `ONT-01` & `ONT-02` via `Codex gpt-6-sol`):** Built `165`-line `engine.ts` (`<= 200` LOC budget), `profiler.ts`, `contracts.ts`, `202612030001_v53_lite_ontology.sql` (`ontology_links`, `ontology_actions`, `schema_migrations`, `asset_catalog` certification/profile columns), and `auto-ontology.js` — zero-touch background profiling on Space builds, record mutations, and connector syncs; Jaccard value-overlap cross-Space join induction across differently named columns (`inferred_value_join`); cryptic column abbreviation + optional Nemotron/LLM semantic drafter; `draft -> validated -> certified` metric conflict lifecycle; `checkAnswerable(question)` anti-hallucination gate + `<= 800`-char subgraphs; and lossless OSI YAML/JSON import (`POST /api/v3/semantic/import-osi`).
  4. **Initial Desk JS Bundle Budget Optimization & Joint Harness Strategy (`ONT-03`):** Added `@space-mango/spec/formula` subpath export and lazy-split Firebase Auth/Firestore + legacy OpenUI imports, cutting initial Desk JS by **`-212.55 KB` gzip** (`367.90 KB` → **`155.35 KB <= 220.00 KB` budget**); persisted the verified **Joint Multi-Agent & Codex CLI Work Harness Strategy** in `AGENTS.md`.
- **Automated Verification (`Gate 2`):**
  - `npm test`: **103 / 103 PASS** (`0` failures).
  - `v5.1` + `v5.2` + `v5.3` Suites (`petri-kernel`, `fast-builder`, `connectors-and-remix`, `scale-hotfixes`, `scale-100k`, `lite-ontology`, `ontology-e2e`, `migrate-production`, `codex-harness`): **46 / 46 PASS** (`0` failures).
  - `node scripts/run-evals.js --mode=offline`: **97 / 97 PASS** (`routing_acc: 1.0`, `spurious_builds: 0`, `jargon_hits: 0`).
  - `node scripts/check-bundle-budget.js`: **PASS (`155.35 KB <= 220.00 KB` gzip, `70.6%` of budget)**.
- **Live HTTP Auto-Ontology & Playwright Chromium Visual QA (`Gate 3`, `1440×900`, `http://127.0.0.1:3088`):**
  - Created `Client Directory` (`primary_email`) and `Studio Retainer Hub` (`contact_addr` + `retainer_usd`) with zero manual ontology config; `POST /api/v3/spaces/spc_15e35db1149c/semantic/check-answerable` returned `200 OK` (`verdict: "answerable"`, `inferred_value_join` `confidence: 0.81`).
  - Verified `GET /assets/SpaceDesk-BEUTkp6q.js` returned `Cache-Control: public, max-age=31536000, immutable`.
  - Verified `/app?space=spc_15e35db1149c` rendered cleanly (`$26,500` monthly retainers, bar chart, accounts table) with **`0` console errors, `0` `pageerror`s, `0` HTTP `>= 400` responses, and `0` banned internal jargon (`0` occurrences of `"Ontology"` in UI)**.

#### Visual Screenshot Evidence (`docs/assets/qa/`)
| `v5.3.0` Lazy-Split Desk (`155.35 KB` gzip) + Zero-Touch Auto-Ontology (`v53-auto-ontology-desk.png`) |
|---|
| ![v5.3 Auto-Ontology Desk](docs/assets/qa/v53-auto-ontology-desk.png) |

---

## Entry #13 — `v5.3.1` Legacy V2 UI Removal + 5 Live Desk & Fallback-Builder Fixes (`2026-12-03`)

- **Scope:** Removed legacy V2 frontend (`apps/space-mango-web/src/features/task-workspace/`, `?v2=1` routing in `App.tsx`, legacy V2 tests) and fixed 5 live UI/builder bugs identified during local Chromium inspection (`InfiniteCanvas.tsx`, `v3-desk.css`, `LivingDocCard.tsx`, `coordinator.js`, `builder.js`).
- **Automated Verification:**
  - `npm run build` (`build:core` + `tsc -b && vite build`): **PASS** (`0` errors, `3,371` modules).
  - `node scripts/check-bundle-budget.js`: **PASS** — **`153.09 KB <= 220.00 KB` gzip** (`69.6%` of budget; `0 KB` legacy `TaskWorkspace`/`AppGallery`, `recharts`, `tiptap`, `tanstack` in initial Desk JS).
  - `npm test`: **103/103 PASS**.
  - `node --test apps/fluid-workspace/test/v52-fast-builder.test.js apps/fluid-workspace/test/nebula-assistant-t1-t22.test.js apps/fluid-workspace/test/v53-scale-ontology.test.js`: **15/15 PASS** (including 2 new `v5.3.1` regression tests for `"Add a budget tracker card"` structural intent routing and zero `field_1` / non-repetitive starter rows).
  - `node scripts/run-evals.js --mode=offline`: **97/97 PASS** (`routing_acc: 1`, `jargon_hits: 0`).
- **Live Local Browser QA (`http://127.0.0.1:3000/app`, `1440×900` Headless Chromium):**
  - `?v2=1` renders modern SpaceDesk (`hasLegacyV2: 0`).
  - `0` console errors, `0` failed HTTP requests, `0` banned internal jargon, `0` `field_1` headers, `0` raw `**bold**` asterisks, `0` card overlaps, `0` HUD/Nebula bar overlaps, single-line table toolbar (`Search`, `Standard`, `List`, `Scan`, `CSV`).
  - Visual screenshot verified via `read_file`:

![v5.3.1 Clean Desk QA](docs/assets/qa/v531_clean_desk_qa.png)

---

## Entry #14 — `v5.3.2` Creative, Domain-Bespoke App Synthesis & Multi-Domain Live QA (`2026-12-03`)

- **Root Cause Fixed:** Previously, quirky LLM `CompactBlueprint` outputs (field/block aliases, 3-item option tuples, extra props violating `z.strictObject`, or 2-argument container tuples `["stack", [...]]`) failed strict expansion and fell back to `normalizeSynthesizedDocument`, which ignored `card.blocks` and replaced cards with `enrichEntityWorkspace` (`metric-row + table + reaction-bar`), while `intent-block-router.js` defaulted most everyday prompts to `compact_records` (`table`).
- **Automated Verification:**
  - `npm test`: **103/103 PASS**.
  - `node --test apps/fluid-workspace/test/v52-fast-builder.test.js apps/fluid-workspace/test/block-routing.test.js`: **12/12 PASS** (including `v5.3.2` regression verifying quirky `CompactBlueprint` auto-healing and 5 distinct block signatures across 5 domains).
  - `node scripts/run-evals.js --mode=offline`: **97/97 PASS** (`routing_acc: 1`, `jargon_hits: 0`).
  - `node scripts/check-bundle-budget.js`: **PASS** (`153.09 KB <= 220.00 KB` gzip).
- **Live Multi-Domain Chromium Verification (`http://127.0.0.1:3000/app`, `1440×900`, `0` console errors):**
  1. **Travel (`Weekend trip to Kyoto`):** 3 side-by-side Cards — `Day by Day` (`metric-row` + `timeline` + `form`), `Sights & Stays` (`gallery` with star ratings & price tags), `Packing & Cash` (`progress-bar` + `quick-log` + `table`).
  2. **Fitness (`Strength workout and daily nutrition check-in`):** 2 Cards — `Today's Check-In` (`stack` of `streak-badge` + 1-tap `+ Log today's lift` `quick-log` + `+ Nutrition check-in` `quick-log`, zero spreadsheet clutter) + `Training & Fueling` (`living-doc` playbook).
  3. **Curation (`Sci-fi book reading club`):** `midnight` theme — `Reading Collection` (`gallery` with 5-star ratings & genre tags + rated `table`).

![v5.3.2 Kyoto Travel Space](docs/assets/qa/v532_kyoto_desk.png)

![v5.3.2 Fitness & Nutrition Space](docs/assets/qa/v532_fitness_desk.png)

![v5.3.2 Sci-Fi Book Club Space](docs/assets/qa/v532_books_desk.png)

---

## Entry #15 — `v5.3.3` Live Zero-Touch Auto-Ontology Verification & Precision Hardening (`2026-12-03`)

- **Scope:** Audited live zero-touch Auto-Ontology (`@space-mango/lite-ontology` + `modules/ontology-runtime/auto-ontology.js`), stripped `fld_`/`ent_` structural prefixes in `profiler.ts` (preventing false `"fld"` token matches across unrelated columns), expanded entity concepts to field concepts in `engine.ts` (`findJoinPaths`), and wired V5 `nebula-core/{worker-loop,coordinator}.js` into `getOrCreateAutoOntology`.
- **Automated Verification:**
  - `npm test`: **103/103 PASS** (`engine.ts` `176 <= 200` lines, all lines `<= 130` chars).
  - `node --test apps/fluid-workspace/test/nebula-assistant-t1-t22.test.js apps/fluid-workspace/test/v53-ontology-e2e.test.js apps/fluid-workspace/test/v52-fast-builder.test.js`: **20/20 PASS**.
- **Live HTTP 2-Space Zero-Touch Join Proof (`http://127.0.0.1:3000`):**
  - Created `spc_meals` (`fld_aisle`: `"produce"`, `"dairy"`, `"bakery"`) and `spc_groceries` (`fld_dept`: `"produce"`, `"dairy"`, `"bakery"`, zero shared column names, zero manual relations).
  - `POST /api/v3/spaces/spc_meals/semantic/check-answerable` (`"How do our Meals connect to Grocery Receipts Spend?"`) returned `verdict: "answerable"`, `inferred_value_join` (`spc_groceries.fld_dept -> spc_meals.fld_aisle`, **`confidence: 0.96`**), and `missing_data` on ungrounded queries (`"What are our airline flight miles?"`).


---

## Entry #16 — `PI-2` (`v5.4.0`) Autonomous 5-Sprint Launch Readiness & Production `server.js` QA (`2026-12-03`)

- **Scope:** Executed `PI-2` Sprints 1–5 (`PI2-S1-01`..`PI2-S5-03`) sequentially with parallel `share` worktree build agents and strict file-boundary + verifier gates:
  - **Sprint 1:** Cloud Run worker `/healthz` + internal ingress + paid prod chains + Cloud SQL compat/invites migration (`202612040001`), bounded `SQL_POOL_MAX` + universal AI rate/budget shield (`enforceAiEndpointGate` across V3/V5/Petri) + Petri viewer `403`, and GTM `WAS` + Web Vitals telemetry (`ALLOWED_PROP_KEYS` PII-stripped).
  - **Sprint 2:** Collapsed `ChatPanel` split-brain + `nebulaStore` unified memory + zombie job lease fencing, `search_tsv` + bi-temporal `valid_to IS NULL` memory recall (`>50`-row fix), and `/__widget-sandbox` isolated Tier-B widget CSP + `MessageChannel` + Cloud SQL OAuth + 13-provider `safeAuthUrl` allowlist.
  - **Sprint 3:** Persona-driven 33-block builder with 100% byte-identical static `system` prompt, Tiptap mid-doc `/` menu + `409` conflict recovery + 26/26 embed defaults + `spacemango:insert-doc-block`, and `NEBULA_VOICE_POLICY` (Jolly-on-Wins / Calm-on-Errors) + persistent `CompanionCard` cheers + expanded golden evals.
  - **Sprint 4:** Live multiplayer `space_session` Nebula with `public.space_members` RBAC + `CHAT_TURN_UPDATED` SSE + `owner_share_enabled` privacy boundary, Cloud SQL + Firebase verified-only email invites + `?auth=recovery` + `expectedVersion` CAS, and Space/Card rename/archive/delete + `<canvas>` photo upload + `$0-LLM` CSV import + Calendar/CaptureQueue/ActionRunner/Popout fixes.
  - **Sprint 5:** Dynamic escaped `/s/:token` OpenGraph unfurling + valid `192×192`/`180×180` PWA icons + 12s visibility-aware public share poll, `<768px` mobile swipe guard + 3 instant `$0-LLM` 1-click starter templates, and full production `server.js` Playwright E2E + adversarial security suite.
- **Global Gate Metrics (Observed Post-Final-Edit):**
  - `npm test`: **146 / 146 PASS** (`0` failed)
  - `apps/fluid-workspace/test/pi2-*.test.js`: **30 / 30 PASS** (`0` failed)
  - `node scripts/run-evals.js --mode=offline`: **109 / 109 PASS** (`0` spurious builds, `0` jargon hits, `100%` red-team block)
  - Initial Desk JS Bundle (`node scripts/check-bundle-budget.js`): **`161.68 KB <= 220.00 KB` gzip** (`73.5%`, `0 KB` recharts/tiptap/tanstack in initial Desk JS)
  - Production `server.js` Playwright E2E (`tests/browser/playwright.pi2-prod.config.mjs`): **6 / 6 PASS** (`6` viewport-filtered skips, `0` console errors, `0` failed flows across Desktop `1440×900`, Mobile `375×812`, `/__widget-sandbox` CSP, 2-actor `space_session`, `/s/:token` OG tags, and Adversarial Security Suite)
  - **Deployment Status:** Local production `node apps/fluid-workspace/server.js` verified end-to-end; live Cloud Run deploy skipped in this environment (`NO_GCLOUD_AUTH` — no active `gcloud` credentials).

![PI-2 Desktop Desk (Weekend Trip Planner Starter)](docs/assets/qa/pi2-desktop-desk.png)

![PI-2 Mobile Desk (375x812 Swipe Switcher)](docs/assets/qa/pi2-mobile-desk.png)

![PI-2 Tier-B Widget Under Real server.js CSP](docs/assets/qa/pi2-widget-csp.png)


---

## Entry #17 — Bug Report: Duplicate Space Creation Without Existing-Space / Ontology Check (`2026-12-04`)

- **Reported By:** User during live QA (`http://localhost:3000/app`)
- **Symptom:** Asking Nebula twice to build a Home Renovation Space/app (`"build home renovation"` / `"build home renovation app"`) created duplicate Spaces (`spc_home_renovation_app` and two `Home renovation` entries) instead of recognizing the existing Space and asking whether to **open/optimize the existing Space** or **create a new one**.
- **Root Cause (Verified in Source):**
  1. **Live-LLM branch skips `offer_existing_space` (`apps/fluid-workspace/modules/v3/nebula-orchestrator.js:795-822`):** `intentGate.intent === 'offer_existing_space'` is only handled inside the offline/fallback `if` branch (`!cfg.configured`); when live LLM streaming is active (`else` at `L822`), the orchestrator bypasses `offer_existing_space` and goes straight to `streamText`.
  2. **Narrow build signal in `intent-gate.js` (`apps/fluid-workspace/modules/v3/intent-gate.js:319-321`):** `hasBuildOrGoalSignal` requires `EXPLICIT_BUILD_VERB_RE && EXPLICIT_APP_NOUN_RE` (or `track|manage|organize|monitor`), so prompts like `"build home renovation"` (without an explicit app noun) skip `findMatchingExistingSpace` entirely.
  3. **Missing existing-Space / ontology context in live LLM prompt (`apps/fluid-workspace/modules/v3/nebula-orchestrator.js:828-835`):** `buildActiveDeskContext` does not pass `existingSpaces` or Auto-Ontology Space-overlap candidates to the live LLM, and the `reuseCard` (`L796-807`) only offers `Open existing Space` / `Create new instead` rather than an option to optimize/evolve the existing Space.
- **Status:** **Open (Logged)** — awaiting fix in `intent-gate.js`, `nebula-orchestrator.js`, and Auto-Ontology Space-dedup routing.


---

## Entry #18 — Bug Report: Sidebar vs. Infinite Canvas Architecture & Agent Canvas Navigation (`2026-12-04`)

- **Reported By:** User during live QA (`http://localhost:3000/app`)
- **Symptoms & Requirements:**
  1. **Sidebar vs. Canvas mode separation:** Sidebar mode should stay a focused, single-Space layered view, whereas **Infinite Canvas mode** is for power users running **multiple Spaces/apps in parallel** side-by-side on one workspace. Currently both modes only render one active Space at a time.
  2. **Infinite Canvas hides/replaces active Space instead of panning & keeping Spaces:** When changing the active Space/app in Infinite Canvas mode, the previous Space disappears and the canvas resets instead of **adding the new Space alongside/to the left and panning the canvas to it**.
  3. **Agent cannot understand or navigate the Canvas:** Nebula has no awareness of canvas state (layout mode, open Spaces on canvas, card positions, pan/zoom) and has no actions to pan, zoom, focus, or arrange Spaces/Cards on the Infinite Canvas.
- **Root Cause (Verified in Source):**
  1. **Single-Space Canvas Remount (`apps/space-mango-web/src/features/v3-desk/desk/DeskCanvas.tsx:497-506`):** `<LazyInfiniteCanvas key={spaceDetail.space.id} ... />` keys the canvas on `spaceDetail.space.id`, forcing a full unmount/remount (`pan={0,0}`, `zoom=0.92`) and dropping the previous Space whenever `activeSpaceId` changes.
  2. **Single-Space Card Rendering in `InfiniteCanvas` (`apps/space-mango-web/src/features/v3-desk/desk/InfiniteCanvas.tsx:43-65`):** `InfiniteCanvas` only receives `cards={openCards}` for the single active Space and renders `neighborSpaces` as static chips rather than live parallel Space clusters.
  3. **No Canvas State or Navigation in Nebula (`apps/fluid-workspace/modules/v3/nebula-tools.js:1158-1180`, `nebula-orchestrator.js:828-835`):** `buildActiveDeskContext` omits `layoutMode` and canvas coordinates/open Spaces, and `manage_desk` (`switch_space`, `open_card`, `minimize_card`, `hide_card`, `set_theme`, `move_card`, `copy_card`, `pin_home`) has no canvas navigation actions (pan/focus Space or Card, add Space to canvas, zoom/fit).
- **Status:** **Open (Logged)** — awaiting architectural fix across `DeskCanvas.tsx`, `InfiniteCanvas.tsx`, `SpaceDesk.tsx`, `nebula-orchestrator.js`, and `nebula-tools.js`.


---

## Entry #19 — UX Architecture Reference: Normal (Sidebar) Mode vs. Infinite Canvas Mode (`2026-12-04`)

- **Provided By:** User (`media_1796338203996_d11a09f3.jpg` competitor reference)
- **Target UX for Normal (Sidebar) Mode:**
  1. **Left Vertical Space Rail:** Persistent icon rail (`+` create Space at top, vertical list of user Spaces with active highlight on the current Space).
  2. **Center Space-Scoped Chat:** Primary full-height conversation thread for the selected Space (with Space header, message history, inline cards/media, quick-action chips, and bottom composer).
  3. **Right Focused App / Card Pane:** Docked side-by-side live Card/App view with view tabs (`Today`, `Wins`, `Progress`, etc.) and window controls (`...`, expand, close). Switching Spaces in the left rail switches both the Space's Chat and its Card pane together as one self-contained Space.
- **Target UX for Infinite Canvas Mode (Power Users):**
  - Multi-Space parallel workspace where multiple Spaces/apps stay live on the canvas simultaneously; selecting another Space adds it adjacent (to the left) and pans the viewport to it rather than hiding/resetting the previous Space, with Nebula able to read and navigate canvas Spaces/Cards.
- **Status:** **Logged as Target Spec** — pairs with Entry #18 for the Sidebar vs. Infinite Canvas redesign.


---

## Entry #20 — QA Check: Task Deletion & Canvas macOS Trackpad Swipe-Back Fix (`2026-12-04`)

- **Reported Issues:**
  1. Deleting a task inside `Home renovation` appeared to get stuck on the page.
  2. Scrolling/panning in Infinite Canvas mode triggered macOS trackpad two-finger swipe-back navigation.
- **Verification & Fixes:**
  1. **Task Deletion:** Live browser test on `http://localhost:3000/app?space=spc_home_renovation` confirmed `DELETE /api/v3/spaces/spc_home_renovation/entities/ent_task/records/rec_78b75e091bc5` returned `200 OK` (`{"status":"archived"}`), closed the drawer cleanly, and removed the task from Calendar/Agenda/Kanban (`0` console errors). Added a defensive `finally { setDeleting(false) }` in [`RowDetailDrawer.tsx`](file:///Users/harpreetkohli/antigravity/imported_project/apps/space-mango-web/src/features/v3-desk/RowDetailDrawer.tsx#L487-L497) so the button never stays stuck in `"Deleting"` if a caller keeps the drawer mounted.
  2. **Canvas macOS Swipe-Back:** Added `overscroll-behavior: none` to `.v3-desk` and `.v3-infinite-canvas` in [`v3-desk.css`](file:///Users/harpreetkohli/antigravity/imported_project/apps/space-mango-web/src/features/v3-desk/v3-desk.css#L4700-L4712) to block horizontal trackpad back/forward history gestures while panning the canvas.
- **Checks:** `npm --prefix apps/space-mango-web run typecheck` and `npm --prefix apps/space-mango-web run build` passed.


---

## Entry #21 — PI-3 Verification: Duplicate Space Prevention, 3-Pane Sidebar, Infinite Canvas & E2E Alignment (`2026-12-04`)

- **Ticket:** `PI3-S4-01` (V5.5.0 PI-3 E2E & Verification Suite)
- **Specs Aligned & Added:**
  - Aligned [`tests/browser/pi2/launch-readiness.spec.ts`](file:///Users/harpreetkohli/antigravity/imported_project/tests/browser/pi2/launch-readiness.spec.ts), [`tests/browser/v4/day0-build.spec.ts`](file:///Users/harpreetkohli/antigravity/imported_project/tests/browser/v4/day0-build.spec.ts), [`tests/browser/v4/multiturn-nebula.spec.ts`](file:///Users/harpreetkohli/antigravity/imported_project/tests/browser/v4/multiturn-nebula.spec.ts), [`tests/browser/v4/living-doc-blocks.spec.ts`](file:///Users/harpreetkohli/antigravity/imported_project/tests/browser/v4/living-doc-blocks.spec.ts), and [`tests/browser/v4/portability-shortcuts.spec.ts`](file:///Users/harpreetkohli/antigravity/imported_project/tests/browser/v4/portability-shortcuts.spec.ts) with unslop copy (`Start with what you want`, `Stopped before finishing`), 3-pane Sidebar layout (auto-expanded center Chat, `Mod+J` / `Hide Chat panel` / `Chat` toggle, pane-reflow geometry), and `TableBlock` dual DOM visibility.
  - Added [`tests/browser/pi3/canvas-and-reuse.spec.ts`](file:///Users/harpreetkohli/antigravity/imported_project/tests/browser/pi3/canvas-and-reuse.spec.ts) targeting real `apps/fluid-workspace/server.js` at `1440×900` across Flow A (Duplicate Space Prevention + 3-choice `question_card` reuse + `"create a separate home renovation space"`), Flow B (3-Pane Sidebar Left `SpaceRail` + Center Space-Scoped Chat + Right Focused Card Pane with zero overlap and coordinated Space switching), and Flow C (Multi-Space Parallel Infinite Canvas + Add-to-Left placement + Smooth Pan + Nebula `"pan to Studio Notes space"` / `"zoom out"` navigation).
- **Observed Post-Final-Edit Suite Results:**
  - `npm run build`: **PASS** (`@space-mango/spec`, `petri-kernel`, `lite-ontology`, root `tsc`, and `space-mango-web` `3,374` modules).
  - `npm test`: **157 / 157 PASS** (`0` failed, `0` skipped, `1,289.30 ms`).
  - `node --test apps/fluid-workspace/test/pi3-*.test.js`: **11 / 11 PASS** (`0` failed, `0` skipped, `494.37 ms`).
  - `node scripts/run-evals.js --mode=offline`: **109 / 109 PASS** (`58 ms`, `0` spurious builds, `0` jargon hits, `100%` red-team block).
  - Initial Desk JS Bundle (`node scripts/check-bundle-budget.js`): **`174.23 KB <= 220.00 KB` gzip** (`558.52 KB` raw, `79.2%` of budget, `0 KB` `recharts`/`tiptap`/`tanstack` in initial Desk JS).
  - PI-3 E2E (`tests/browser/pi3/canvas-and-reuse.spec.ts` against real `server.js`): **3 / 3 PASS** (`5.8s`, `0` console errors, `0` HTTP `>= 400`, `0` banned jargon).
  - V4 E2E (`npm run test:e2e:v4`): **5 / 6 Chromium PASS** (all 5 owned specs green: `day0-build`, `living-doc-blocks` ×2, `multiturn-nebula`, `portability-shortcuts`; unowned `tier-b-widget.spec.ts` fails under `vite preview` because `/__widget-sandbox` is served by `server.js`; `6` WebKit tests fail due to missing local `webkit-2388/pw_run.sh` binary).
  - PI-2 Production `server.js` E2E (`tests/browser/playwright.pi2-prod.config.mjs`): **5 / 6 active flows PASS** (`6` viewport-filtered skips: Desktop Flows 1, 2, 3, 6 & Mobile Flow 5 pass; Desktop Flow 4 fails due to pre-existing app bug where `PollBlock` + `SpaceDesk.tsx:622` inline `onPollUpdated` triggers a `51,910`-request `/polls?cardId=card_collab` loop -> `net::ERR_INSUFFICIENT_RESOURCES` when no persisted poll row exists).
- **Open App Bugs Flagged During Verification (Out of `PI3-S4-01` File Ownership):**
  1. `blocks/poll/index.tsx:60` + `SpaceDesk.tsx:622` (`onPollUpdated` inline arrow) causes infinite `/polls?cardId=...` polling when `externalPoll` is `null` (reproduced in PI-2 Flow 4).
  2. `useChatRuntime.ts:291` (`onBannerError` unstable prop in `useEffect` deps) cancels `getNebulaMessages` state commit when switching back to a Space with an existing thread.
  3. Live LLM (`FLUID_OPENROUTER_API_KEY`) returned raw JSON text instead of invoking `manage_desk` for `"pan to Studio Notes space"`, whereas offline `server.js` (`tryOfflineCanvasCommand`) executes it cleanly.
