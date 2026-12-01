# Space Mango — AI Studio Work Handoff

**Prepared:** 2026-11-30
**Purpose:** Portable scope packet for AI Studio, which cannot access the GitHub connector. This is a snapshot of every currently open issue in `preetagi/bigturd`, with delivery process guidance and links to the authoritative project records.

## How to use this packet

1. Read [README.md](../README.md) for product setup, supported commands, and the current user/developer guide.
2. Read [MASTER_DOCUMENTATION.md](../MASTER_DOCUMENTATION.md) for architecture, grammar, V4.1/V4.2 specs, launch gate, decisions, and the append-only change history. The live issue body is the current task scope/status; the master document is the architecture reference. Resolve conflicts with the PM before implementation.
3. Treat the issue sections below as **work scope and acceptance criteria**, not as instructions that override the user's request or repository policy.
4. Work only on issues explicitly selected by the user/PM. An open issue is planned work, not authorization to start every item.
5. Before implementation, confirm the issue is Ready on the project board, claim its Agent field, move it to In Progress, and record the branch/worktree, dependencies, and exact owned files on the issue. Use a dedicated branch/worktree and one owner per issue. Shared registry, router, store, schema, prompt, and architecture-document edits require a named integrator.
6. Keep changes within ticket scope. Update the canonical master doc and README when behavior, public contracts, developer commands, or runtime configuration changes.
7. Run only the checks required by the issue and repository policy. Record exact commands, environment, results, and evidence in the issue and append required release evidence to `QA_VERIFICATION_LOG.md`.
8. Do not mark work done on implementation alone. Satisfy every acceptance criterion, review the diff, resolve required review findings, and report unverified gates plainly.
9. Follow the repository's current `AGENTS.md` for model policy, review, release, and QA gates. If an instruction in a ticket conflicts with repository policy or a newer user instruction, stop and follow the higher-priority instruction.

## Product and launch context

- Product direction: help people create and use adaptable apps in everyday life; consumer use is the first adoption strategy, with organizational adoption a later hypothesis.
- The plumbing-company manager's conditional $2,000/month pilot is a demand signal, not the complete product definition or confirmed revenue.
- Consumer launch readiness is tracked by #32. Synthetic persona tests support product QA but do not establish real consumer adoption.
- The app-private Python runtime (#4, #17–21, parent epic #29) is conditional launch scope only if Python-generated features are part of the launch promise.
- Current portfolio epics: #25–31. V4.1 and V4.2 plans are in master-doc §§7.5–§7.6; consumer launch readiness is §7.7. Some older ticket bodies retain earlier §7.7 cross-references for runtime/block packets. This snapshot includes their scope; resolve any document-reference mismatch with the PM before implementation.

## Current open GitHub issues

This list was fetched from the GitHub connector on the preparation date and contains the 28 issues that were open then; closed/completed issues are represented by project history rather than active work here. The full issue bodies are reproduced below, omitting per-ticket coordination boilerplate so this packet can provide one consistent process. Links point to the live issues, where status and later edits should be checked before work begins.

## [#4 — P0 [Platform] Lock the app-private Python runtime ADR and execution contract](https://github.com/preetagi/bigturd/issues/4)

### Outcome
Specify a hidden, per-Space Python compute substrate so Nebula/Builder can generate versioned app features without exposing notebooks to app users.

### Scope and locked boundaries
This ticket is the architecture and contract gate, not permission to ship an unsafe interpreter. Define isolation, tenancy, capability-scoped data access, quotas, cancellation, audit, dependency policy, network-deny default, typed outputs, versioning/promotion, write approvals, and fail-closed behavior. Compare runtimes only against the current Vercel/Supabase architecture; document unresolved decisions and defer implementation until the ADR is reviewed.

### Owned files
MASTER_DOCUMENTATION.md §7.7 and relevant architecture/security sections; add a focused ADR subsection there (no parallel spec).

### Hard acceptance criteria
- ADR defines threat model and owner for code, versions, runs, logs, outputs, and approvals.
- No host secrets or cross-Space data are reachable.
- Execution has explicit CPU, memory, output, duration, tool-call, and cancellation limits.
- Network access is denied by default; any exception is a separate reviewed capability.
- End users see generated app features only, never notebook internals.
- Output contract uses typed app blocks; writes require existing approval boundaries.
- Independent read-only review approves the locked contract before implementation tickets are opened.

### Success measure
Approved, implementable ADR with zero unresolved P0 security decisions; follow-on service tickets have file ownership and measurable gates.

---

## [#5 — P1 [Blocks] Freeze contracts and teach remaining blocks](https://github.com/preetagi/bigturd/issues/5)

### Outcome
Turn §7.7 block packets into schema-derived builder guidance and routing evaluations so models choose valid blocks reliably.

### Scope and locked boundaries
For each new or extended block, freeze props, entity/field context, callbacks, permissions, fallback behavior, and intent aliases. Generate required/optional-prop guidance from the registry. Add positive and negative contrast examples that distinguish timeline/Gantt, calendar/agenda, card-link/record relation, quick-log/capture queue, and image/attachments. Serialize edits to shared registry/router/prompt files through one integrator.

### Owned files
Shared files: packages/space-spec/src/block-registry.ts; apps/fluid-workspace/modules/v3/intent-block-router.js and builder.js; evals/intent-routing.json and appspec-synthesis.json; focused registry/router tests. Integrator only for shared files.

### Hard acceptance criteria
- Every catalog type exposes schema-derived required and optional props.
- No dead router keys, unknown types, or invalid field references.
- At least 20 evaluation prompts per new/extended block, including contrast and negative cases.
- At least 95% schema-valid synthesis and 90% correct block selection on the fixed eval set; report denominator and misses.
- Results and residual failures are documented; do not mark success from unit tests alone.

### Success measure
≥95% schema validity, ≥90% correct block choice, and zero invalid references on the frozen eval set.

---

## [#6 — P1 [Block] Finish compact records and shared record detail](https://github.com/preetagi/bigturd/issues/6)

### Outcome
Complete dense record scanning and reliable detail/edit flows by extending the existing table and RowDetailDrawer contracts.

### Scope and locked boundaries
Current §7.7 status says compact density is partially implemented. Verify current source before editing. Finish the 320px list fallback and full detail/open/edit/save/delete/version-conflict behavior without introducing a competing record model or losing selection/navigation.

### Owned files
Owner: apps/space-mango-web/src/features/v3-desk/blocks/table/** and table component tests. Integrator owns shared registry/renderer/catalog/evals.

### Hard acceptance criteria
- AppSpec renders at 320px with a usable list fallback.
- Open, edit, save, delete, and version-conflict paths preserve current ACLs.
- Detail uses existing field IDs and RowDetailDrawer; no duplicate data storage.
- Closing detail preserves the current Card view and selected row.
- Focused keyboard and narrow-screen coverage passes.

### Success measure
Record detail opens complete and returns to the same view/row; no access or persistence regression.

---

## [#7 — P1 [Block] Add related records and relation picker](https://github.com/preetagi/bigturd/issues/7)

### Outcome
Support searchable one-to-one and one-to-many links between visible records, integrated into shared record detail.

### Scope and locked boundaries
Blocked until V42-01 relation storage/contracts are available. Do not invent a second relation store. Search/link/unlink and compact linked-record panel should use server-validated Space-scoped relations; Remix must remap links.

### Owned files
Owner: relation field component and relation-focused store/API tests. Shared detail integration by handoff; reuse V42-01 space_record_links.

### Hard acceptance criteria
- One/many links create, update, unlink, and Remix-remap correctly.
- Server rejects inaccessible targets and enforces cardinality.
- Relation reads are bounded and pass in-memory and Postgres store contracts.
- Linked items open the existing shared detail surface.
- Delete cleanup and optimistic conflict behavior are covered.

### Success measure
Relation CRUD success reported by role and cardinality; no cross-Space or inaccessible-target exposure.

---

## [#8 — P1 [Platform] Add private record attachments and safe previews](https://github.com/preetagi/bigturd/issues/8)

### Outcome
Allow multiple private files on a record with safe preview and reliable upload status.

### Scope and locked boundaries
Add upload-init/finalize/delete contracts, metadata and storage policy, short-lived signed reads, MIME/type/size quotas, ACL rechecks, and safe previews. Never expose public object URLs. Scope every operation to the parent Space/record and document retention/deletion behavior.

### Owned files
Owner: apps/fluid-workspace/modules/v3/store/attachments.js, attachment migration/storage policy, API client/types, upload/preview UI and focused tests. Shared router wiring via handoff.

### Hard acceptance criteria
- Authorized owner/member can upload, preview, and delete within policy.
- Expired signed links, spoofed MIME, quota overflow, unauthorized roles, and cross-Space access fail closed.
- Upload retry/failure status is recoverable without duplicate attachments.
- Preview never executes active content; unsupported formats download safely.
- RLS/ACL and storage policy are tested at the boundary.

### Success measure
Authorized upload-to-preview completion rate; report security rejects and quota failures separately.

---

## [#9 — P2 [Block] Add dependency timeline / Gantt](https://github.com/preetagi/bigturd/issues/9)

### Outcome
Render task start/end dates, milestones, and an acyclic dependency graph without overloading the existing timeline block.

### Scope and locked boundaries
Keep Gantt semantics distinct from timeline. Use stable field references, conflict-safe date edits, and an accessible list alternative. Do not claim critical path unless the implementation calculates it.

### Owned files
Owner: apps/space-mango-web/src/features/v3-desk/blocks/dependency-gantt/** and focused domain validation/store tests. Shared registry and prompt files through integrator.

### Hard acceptance criteria
- Cyclic dependencies are rejected on write.
- Date edits survive reload and report conflicts safely.
- Milestones and dependencies render from validated fields.
- Keyboard users can inspect and update tasks via list fallback.
- No false critical-path indicator appears.

### Success measure
Tasks with valid dates/dependencies that render and save successfully.

---

## [#10 — P1 [Block] Add agenda mode, recurrence, and reminders](https://github.com/preetagi/bigturd/issues/10)

### Outcome
Extend calendar for agenda/list mode, recurring events, and opted-in reminders.

### Scope and locked boundaries
Keep calendar as the base. Define timezone/DST semantics and edit-one/edit-series behavior before implementation. Use a durable idempotent scheduler; reminders are opt-in and must respect actor preferences and Space ACLs.

### Owned files
Owner: recurrence/reminder domain module, scheduler/store/API tests, calendar agenda UI. Shared calendar schema/API wiring via handoff.

### Hard acceptance criteria
- Agenda mode shows event timing and actionable record links.
- DST boundaries, timezone changes, and instance exceptions are deterministic.
- Scheduler retries never duplicate occurrences or reminder delivery.
- Edit-one/edit-series behavior is clear and tested.
- Reminders require opt-in and respect Space authorization.

### Success measure
Report on-time reminder delivery and duplicate-delivery rate with a testable denominator.

---

## [#11 — P2 [Block] Add coordinate-only Map](https://github.com/preetagi/bigturd/issues/11)

### Outcome
Plot records from explicit latitude/longitude fields with a list fallback and shared record detail.

### Scope and locked boundaries
Use explicit coordinate fields only. Do not geocode addresses or send coordinates to a provider by default. Provider selection, consent, and privacy policy are a separate gated ticket. The source issue included a claim that a schema edit was in progress in its original workspace. That state is not verified by this snapshot; confirm the current owner and branch before implementation.

### Owned files
Owner: map block UI under apps/space-mango-web/src/features/v3-desk/blocks/map/** and component tests. Shared registry/catalog/router files by named integrator.

### Hard acceptance criteria
- Invalid/out-of-range coordinates are skipped with a visible count.
- Selecting marker/list item opens the correct shared record detail.
- List fallback works without map rendering.
- No network/geocoding/provider calls occur by default.
- Inaccessible records are never plotted.

### Success measure
Map-originated record opens; provider/network calls reported separately.

---

## [#12 — P1 [Block] Finish Capture & Review Queue actions](https://github.com/preetagi/bigturd/issues/12)

### Outcome
Finish queue assignment, classification, conversion, defer, and resolve workflows on top of the existing triage implementation.

### Scope and locked boundaries
Current §7.7 reports status triage and filtering are partial. Verify source first. Extend normal record CRUD; do not create a separate capture data model or replace quick-log. Validate status, owner, and created-time field IDs.

### Owned files
Owner: apps/space-mango-web/src/features/v3-desk/blocks/capture-queue/** and focused UI tests. Integrator owns shared schema/routing edits.

### Hard acceptance criteria
- Create-to-review, classify, assign, convert, defer, and resolve all work on touch and keyboard.
- Actions use normal record updates and preserve optimistic conflicts.
- Read-only/member restrictions are honored.
- Unclassified intake remains visible and filterable.
- Tests cover happy path, conflicts, and denied actions.

### Success measure
Median capture-to-triage time; measure only after behavior is accepted.

---

## [#13 — P1 [Platform] Add record activity feed and comments](https://github.com/preetagi/bigturd/issues/13)

### Outcome
Show paginated record history and attributed comments for collaborative spaces.

### Scope and locked boundaries
Read actor-scoped activity from existing audit history. Comments are append-only with author/time and explicit moderation policy; editing/deleting is out of scope unless separately approved. Keep all reads scoped to caller-visible records.

### Owned files
Owner: apps/fluid-workspace/modules/v3/store/activity.js, comment migration/API tests, activity/comment detail UI. Shared router/detail integration by handoff.

### Hard acceptance criteria
- Events and comments are chronologically ordered and paginated.
- Unauthorized records reveal no feed or comment content.
- Comment creation is attributed to the authenticated actor and protected by RLS.
- Pagination is stable under new writes.
- Retention/moderation behavior is explicit in docs.

### Success measure
Share of active collaborative records receiving a contextual update; no unsupported engagement claims.

---

## [#14 — P2 [QA] Verify Barcode / QR Scanner on physical mobile devices](https://github.com/preetagi/bigturd/issues/14)

### Outcome
Verify camera permission and scanning on real mobile browsers without changing the existing local-decode privacy boundary.

### Scope and locked boundaries
The scanner is already integrated per §7.7. This ticket is physical-device QA and evidence capture, not a rewrite. Test supported iOS and Android browser/device combinations. Do not upload camera frames; keep manual-entry fallback.

### Owned files
Owner: QA matrix and captured verification notes; component fixes handed to Codex. Do not edit shared registry while the current map change is in progress.

### Hard acceptance criteria
- Permission-denied, unsupported-device, duplicate-code, manual-entry, and successful scan paths are exercised on physical devices.
- Only explicit camera action starts capture.
- Camera frames remain local and no frame upload/network transmission occurs.
- Selected-record writes honor current ACL and version checks.
- Record device/browser/OS and limitations; attach screenshots where appropriate.

### Success measure
Scan-to-record completion and manual-fallback rates after device matrix is established.

---

## [#15 — P2 [Block] Finish Spaced Review schedule history and pagination](https://github.com/preetagi/bigturd/issues/15)

### Outcome
Complete deterministic review schedules with versioning, immutable rating history, and bounded due queues.

### Scope and locked boundaries
Current §7.7 reports deterministic interval/ease/due writes and conflict protection are partial. Verify current code before editing. Keep calculations in UTC; reconcile approval completion/rejection; expose understandable next-review timing.

### Owned files
Owner: apps/fluid-workspace/modules/v3/store/spaced-review.js, schedule/history tests, spaced-review UI. Shared schema/API wiring by handoff.

### Hard acceptance criteria
- Same schedule version, prior state, and rating produce identical next due.
- Review history is immutable and schedule version is explicit.
- Due queue is Space-scoped and bounded/paginated.
- Concurrent review conflicts are safe; archived records are excluded.
- Approval completion/rejection and timezone behavior are tested with stored data.

### Success measure
Due-review completion and schedule-write failure rates, measured after release.

---

## [#16 — P2 [Block] Add durable Time Tracker](https://github.com/preetagi/bigturd/issues/16)

### Outcome
Track start/stop sessions against records/projects with deterministic recovery and auditable corrections.

### Scope and locked boundaries
Use idempotency keys, server-calculated elapsed duration, and one active session per actor/Space unless product review changes that rule. Recover active timers after reload; do not trust client elapsed time for stored totals.

### Owned files
Owner: apps/fluid-workspace/modules/v3/store/time-tracking.js, migration/API and idempotency tests, time-tracker UI. Shared route/schema wiring by handoff.

### Hard acceptance criteria
- Repeated starts/stops are idempotent.
- Active timer recovers correctly after reload and app revision.
- Concurrent starts/stops resolve without double counting.
- Corrections are attributable, versioned, and access controlled.
- In-memory/Postgres behavior is consistent.

### Success measure
Active sessions correctly recovered and reconciled after reload.

---

## [#17 — P0 [Runtime] Add Space-scoped artifact and run persistence contracts](https://github.com/preetagi/bigturd/issues/17)

## Outcome
Persist versioned Python artifacts and durable run lifecycle metadata under the reviewed ADR in MASTER_DOCUMENTATION.md §7.7.

## Acceptance
- Meet every hard criterion below with focused regression/security coverage.
- Include branch/PR and verification evidence before moving this issue to Review.

## Dependencies
Issue #4 ADR approved. No sandbox execution in this ticket.

## Owned files
New runtime store module and Supabase migration(s) for artifact versions, runs, quota reservation, cancellation, and audit receipt; exact file list must be recorded before implementation. Avoid editing shared store/router/registry without integrator agreement.

## Hard acceptance
- All rows and operations derive Space ownership from authorized server context; client space_id is ignored.
- RLS plus server-side checks deny cross-Space reads and writes for owner, editor, and viewer cases.
- Artifact versions and hashes are immutable; run state transitions are validated and idempotent.
- Quota reservation is concurrency-safe; cancellation and terminal receipts survive dispatcher restart.
- Data retention fields support 30-day logs and at-most-7-day input snapshots.
- Tests cover unauthorized access, stale versions, duplicate dispatch/cancel, and partial failure.

## Success measure
No cross-Space data is readable or writable in focused tests; every simulated job reaches one durable truthful terminal state.

---

## [#18 — P0 [Runtime] Build ephemeral deny-network Python sandbox adapter](https://github.com/preetagi/bigturd/issues/18)

## Outcome
Execute reviewed Python source only in a one-run ephemeral Vercel Sandbox microVM, matching the conditional platform prerequisite in MASTER_DOCUMENTATION.md §7.7.

## Acceptance
- Meet every hard criterion below with focused regression/security coverage.
- Include branch/PR and verification evidence before moving this issue to Review.

## Dependencies
Issue #4 ADR approved; issue #17 persistence/authorization contract merged. Before implementation, verify target Vercel account, plan, regions, and Sandbox isolation/network controls. If unavailable, block and report evidence; do not substitute in-process execution.

## Owned files
A new runtime sandbox adapter package and its focused tests/configuration. Do not edit shared runtime store, router, or registry; coordinate interfaces with the issue #17 integrator.

## Hard acceptance
- One nonpersistent VM per run; deny-all network, no exposed ports, no runtime dependency install.
- Sandbox receives no secrets or direct database connection.
- Enforce ADR ceilings: 1 vCPU, 2 GiB memory, 60 seconds, 256 MiB disk; stop the VM in all outcomes.
- Cancellation stops the addressed VM and persists terminal state after dispatcher restart.
- Fail closed on boot error, timeout, invalid state, quota breach, or cleanup error; no host fallback.
- Security probes show process/filesystem isolation and no egress or credential access.

## Success measure
Every injected timeout, cancellation, boot failure, and egress probe ends in an audited failure/cancel state with no surviving VM or secret exposure.

---

## [#19 — P0 [Runtime] Implement snapshot input and typed output approval boundary](https://github.com/preetagi/bigturd/issues/19)

## Outcome
Bridge authorized Space snapshots into Python runs and validate typed app-block outputs before any preview or promotion.

## Acceptance
- Meet every hard criterion below with focused regression/security coverage.
- Include branch/PR and verification evidence before moving this issue to Review.

## Dependencies
Issue #4 ADR approved; issues #17 and #18 provide persistence and isolated execution contracts.

## Owned files
New capability adapter and output validator, with contract tests. Touch the canonical block registry only through a named integrator and coordinated PR.

## Hard acceptance
- Dispatcher supplies a field-filtered snapshot from an authorized app revision; no live database credentials or general tool broker enters the VM.
- Input is capped at 5 MiB; output is capped at 1 MiB and validated against the canonical block schema.
- Reject unknown block types, executable HTML/JS, invalid references, malformed/oversized output, and stale revisions.
- V1 permits zero sandbox-originated tool calls and no direct record writes.
- Any requested write becomes an exact-diff approval bound to the artifact version and diff hash; changed version/diff invalidates approval.
- Tests cover cross-Space/entity scope, malformed/oversized data, stale promotion, and approval replay.

## Success measure
100% of invalid or out-of-scope fixtures are rejected; valid typed outputs preview correctly and writes require the existing approval path.

---

## [#20 — P1 [Runtime] Integrate Python feature authoring into Nebula and Builder](https://github.com/preetagi/bigturd/issues/20)

## Outcome
Let authorized builders author, run, preview, revise, and promote versioned Python-backed features while app end users see only ordinary typed app surfaces.

## Acceptance
- Meet every hard criterion below with focused regression/security coverage.
- Include branch/PR and verification evidence before moving this issue to Review.

## Dependencies
Issues #17, #18, and #19 merged; issue #4 ADR approval.

## Owned files
Builder/Nebula integration surfaces and runtime operator progress/preview UI. Avoid execution security and persistence internals; integrate through their published service contracts.

## Hard acceptance
- Only authorized Owner/Admin builders can inspect source, snapshots, logs, execute, or promote by default.
- Run progress, failure, and cancellation reflect durable server state after reload.
- Preview renders only validated typed blocks; promotion creates a versioned app revision.
- End-user route/component contains no notebook editor, source, raw logs, or execution controls.
- Approval applies only the exact reviewed diff once; stale revisions require a new preview.
- Browser-flow tests cover build → run → preview → cancel/revise → promote and end-user isolation.

## Success measure
An authorized builder promotes one versioned feature end-to-end, while a consumer session cannot reach source, logs, or notebook controls.

---

## [#21 — P0 [Security/QA] Verify Python runtime isolation, quotas, and release gates](https://github.com/preetagi/bigturd/issues/21)

## Outcome
Prove the Python runtime meets the reviewed security contract before any launch.

## Acceptance
- Meet every hard criterion below with focused regression/security coverage.
- Include branch/PR and verification evidence before moving this issue to Review.

## Dependencies
Issues #17, #18, #19, and #20 implemented in the target deployment environment.

## Owned files
Dedicated threat-probe/evaluation suites and an append-only QA verification entry with evidence. Do not weaken product controls to make a probe pass.

## Hard acceptance
- Verify cross-Space, secret, filesystem/process, network-egress, stale-version, malformed-output, oversized-output, quota, cancellation-after-restart, and approval-replay probes.
- Confirm resource ceilings, daily/concurrency limits, cleanup, audit receipts, and retention behavior.
- Confirm current Vercel account/plan/region supports the selected sandbox boundary and deny-network policy.
- Complete the repository's required automated build/eval gates and live database/RLS audit before release.
- Provide evidence distinguishing mocked tests, local integration, and deployed sandbox results; no test may claim production proof for a mock.

## Success measure
All critical probes fail closed, every resource/tenant limit is enforced, and every required release gate has linked evidence before production launch.

---

## [#23 — [SPIKE] Audit §1.4 block routing and generated app fidelity](https://github.com/preetagi/bigturd/issues/23)

## Outcome
Explain why current generated Spaces fall short of the visual quality and composition shown in `MASTER_DOCUMENTATION.md §1.4.1`, then recommend the smallest evidence-backed follow-up.

## Current evidence
- §1.4.1 defines four approved canonical flows: Living Tiles + Card, Living Doc + Companion, non-blocking Chat/build, and public sharing/remix.
- `apps/fluid-workspace/modules/v3/builder.js` already instructs generation to create bespoke, multi-Card and multi-view layouts, choose domain-specific blocks, vary hierarchy, and seed realistic records.
- `apps/space-mango-web/public/images/product/desk-meal-prep-chat.png` shows a polished Meal Prep Planner with Overview metrics, a donut chart, a table, and docked Chat. It is a static product/marketing asset; its generation prompt, model, and capture provenance are not established by the image alone.
- The current references and screenshot are not a controlled same-prompt comparison. Do not infer a builder failure or framework need from that visual difference alone.

## Scope
Read-only PM/engineering investigation. Inspect the §1.4 mockups, current builder prompt/normalization, AppSpec blocks, renderer/theme path, and provenance for product screenshots. Run a small reproducible set of fresh generations using prompts matched to the reference flows and a few representative personas. Record prompt, model/provider, build revision, raw/normalized AppSpec, and screenshots.

Trace each mismatch to its likely layer: model adherence, prompt/context, AppSpec schema/normalization, available blocks/layout primitives, renderer/theme styling, or curated reference asset. Compare hierarchy, domain fit, composition, copy/seed content, and responsive behavior.

Include an evidence-based recommendation on whether LangChain/LangGraph changes the relevant layer. Do not add a framework or change production generation behavior within this investigation.

## Owned scope
- Inspect: `MASTER_DOCUMENTATION.md §1.4/§1.6`, `apps/fluid-workspace/modules/v3/builder.js`, AppSpec/block registry and generated-app renderer/theme.
- Deliver findings on this issue; create implementation follow-up issues for any confirmed gaps and cross-link them. Edit project docs only if needed to keep an existing reference claim accurate.
- No source implementation in this ticket.

## Hard acceptance criteria
- [ ] Classify each compared image as canonical mockup, curated/static product screenshot, or fresh generation, with available provenance and unknowns stated.
- [ ] Capture a reproducible same-intent baseline from the current build and record model/provider, prompt, revision, raw and normalized AppSpec, and screenshots.
- [ ] Score each sample against the same criteria: visual hierarchy, domain-specific block/layout choice, content realism, theme consistency, and responsive composition.
- [ ] Trace every material visual gap to the earliest supported pipeline layer; label inference separately from observation.
- [ ] Deliver a ranked, minimal follow-up plan, including an explicit evidence-based LangChain/LangGraph recommendation and ticket dependencies.

## Success measure
Every observed gap in the baseline is attributable to an evidenced pipeline stage, and follow-up tickets have testable outcomes. No framework migration is proposed without showing it addresses a measured gap.

---

## [#24 — [SOLUTION] Implement the spike-approved block routing fix](https://github.com/preetagi/bigturd/issues/24)

## Outcome
Deliver the smallest proven correction to Space Mango's block selection so generated Spaces choose the right capability bundle and blocks for their intent, including §1.4 reference flows.

## Dependency and start condition
- **Blocked by [#23 — block-routing and §1.4 fidelity spike](https://github.com/preetagi/bigturd/issues/23).** Do not start implementation until the spike records its reference-to-capability map, reproducible baseline, root-cause evidence, and locked recommendation.
- Coordinate with [#5 — freeze contracts and teach remaining blocks](https://github.com/preetagi/bigturd/issues/5) for registry contracts, routing evals, and thresholds.
- The spike may conclude the issue needs no new block or no router change. Implement only the selected fix; close as not planned with the evidence if no code change is warranted.

## Planned sequence
1. Convert the spike finding into a short locked solution and owned-file plan on this issue.
2. Implement the minimum correction in the responsible layer: route bundle then candidate blocks, tune existing intent signals/catalog teaching, teach Companion metadata, improve normalization, or add a new block only if the spike proves a capability gap.
3. Add positive, contrast, and negative evaluation cases for the affected intents and neighboring block choices.
4. Verify generated AppSpec and rendered behavior against the §1.4 cases identified by the spike.

## Owned scope
Potential shared files only after the plan names exact owners: `apps/fluid-workspace/modules/v3/intent-block-router.js`, `apps/fluid-workspace/modules/v3/builder.js`, `packages/space-spec/src/block-registry.ts`, routing/synthesis eval fixtures, and the relevant renderer/component files. Assign one integrator for shared registry/router/prompt changes. No LangChain/LangGraph migration unless the spike demonstrates an orchestration gap that the existing workflow cannot meet.

## Hard acceptance criteria
- [ ] The locked plan names the measured failure mode, its owning layer, non-goals, file owners, and eval cases before implementation.
- [ ] No block is added solely to make the catalog larger; every new block corresponds to a confirmed §1.4 or persona capability gap with a frozen schema and rendered UI.
- [ ] The corrected router selects appropriate capability bundles and registered blocks on the fixed eval set; report per-intent and per-confusion-pair precision/recall and denominator.
- [ ] Meet or exceed #5's gates on the shared frozen set: at least 95% schema-valid synthesis and 90% correct block selection, with no invalid references.
- [ ] Correct outputs preserve the relevant §1.4 host/app boundary (shell features remain host-owned; app content uses existing or approved blocks) and render correctly at desktop and narrow widths.
- [ ] Update the source-of-truth docs and link all focused automated/browser evidence; unresolved failures remain visible and block Done.

## Success measure
The fixed set of matched prompts reaches the agreed routing and schema thresholds, and each §1.4 mismatch found by #23 is either corrected or explicitly documented as a deliberate non-goal.

---

## [#25 — [EPIC] Product experience, Desk, and core navigation](https://github.com/preetagi/bigturd/issues/25)

## Outcome
Make Space Mango feel like one coherent, calm workspace from first prompt through daily use: Spaces, Cards, Living Docs, Companion, navigation, responsive behavior, and the approved visual language in MASTER_DOCUMENTATION.md §1.4.

## Scope
- First-run entry and creation handoff
- Space and Card navigation, view switching, pop-out/PWA behavior
- Living Docs and Companion presentation
- Responsive layouts, accessibility, loading, empty, and error states
- Visual consistency with the approved reference flows

## Exit criteria
- The four canonical §1.4 flows work end to end at desktop and narrow widths.
- Core interactions preserve context and user data across navigation and reload.
- Visual review records deviations and evidence; no critical accessibility or console errors remain.
- Follow-on work is split into measurable child issues with owners and dependencies.

## Current backlog coverage
No current open issue is a direct child yet. Add focused work only when an evidenced gap is identified; do not duplicate the generation-fidelity spike.

## Product sequencing
Work this epic as a coherent user journey after the generation and workflow foundations it depends on.

---

## [#26 — [EPIC] App creation, Nebula, and generation quality](https://github.com/preetagi/bigturd/issues/26)

## Outcome
Help people turn open-ended intent into a useful, well-composed Space. Nebula should clarify or act correctly, the builder should route to an appropriate capability bundle and registered blocks, and generated apps should match the approved §1.4 flows.

## Scope
- Intent understanding, tool and block routing, and capability-bundle selection
- AppSpec synthesis, schema guidance, evaluation and model-change safety
- Multi-Card hierarchy, realistic seed data, themes, Companion metadata, and renderer fidelity
- Async build progress, cancellation, revision, and recovery behavior

## Exit criteria
- Fixed persona/intent evaluations meet the documented schema-validity and routing thresholds, with denominators and confusion pairs reported.
- Reproducible generated outputs are compared to §1.4 references with prompts, model/provider, revision, normalized AppSpec, and screenshots.
- Each material failure is attributed to an evidenced pipeline layer; only proven gaps receive implementation tickets.
- Generated Spaces render and remain usable at desktop and narrow widths.

## Existing child tickets
- #5 — Freeze contracts and teach remaining blocks
- #23 — Audit §1.4 block routing and generated app fidelity (spike)
- #24 — Implement the spike-approved routing fix (blocked by #23; coordinate with #5)

## Sequencing
Complete #23 first. Use its findings to authorize the smallest follow-up in #24.

---

## [#27 — [EPIC] Native blocks and everyday workflows](https://github.com/preetagi/bigturd/issues/27)

## Outcome
Give generated Spaces dependable, composable building blocks for common personal, household, creator, learning, and small-business workflows, all using the same record contracts and safe persistence.

## Scope
- Shared record list/detail and related records
- Attachments and safe previews
- Calendar, capture/review, map, timeline/Gantt, scanner, spaced review, and time tracking
- Block schemas, accessibility, responsive fallbacks, record actions, and data lifecycle

## Exit criteria
- Each block has a frozen contract, correct routing examples, permissions, and documented fallbacks.
- CRUD, reload durability, conflict behavior, and access boundaries are verified for each applicable workflow.
- Specialist blocks remain distinct from similar existing blocks and are prioritized by persona demand.
- No block creates a competing record model or loses user data.

## Existing child tickets
- #6 compact records and shared record detail
- #7 related records and relation picker
- #8 private attachments and safe previews
- #9 dependency timeline / Gantt
- #10 agenda, recurrence, and reminders
- #11 coordinate-only map
- #12 capture and review queue
- #14 physical-device barcode / QR scanner QA
- #15 spaced-review history and pagination
- #16 durable time tracker

## Sequencing
Start with universal data/detail foundations (#6–#8), then broad-use workflows, then specialist blocks.

---

## [#28 — [EPIC] Collaboration, sharing, and access](https://github.com/preetagi/bigturd/issues/28)

## Outcome
Let people safely share a Space or selected Cards, work together, and understand what changed while private content stays private.

## Scope
- Space and Card roles, invitations, share links, and “Make it yours” remix
- Live co-view/co-edit behavior and durable shared context
- Record activity, comments, and authorship
- Server-side authorization, privacy-preserving previews, and access revocation

## Exit criteria
- Shared users see only the content and actions granted to their role.
- Sharing and remix never copy private records into another user's Space.
- Permission changes and revocation take effect across API and UI paths.
- Collaboration state recovers after reload and clearly identifies actor/context.

## Existing child tickets
- #13 — Record activity feed and comments

## Coverage gap
The current open backlog does not yet contain dedicated share/remix, co-edit, or access-revocation tickets. Add these as scoped children when this epic is selected for delivery.

---

## [#29 — [EPIC] App-private agent runtime and extensibility](https://github.com/preetagi/bigturd/issues/29)

## Outcome
Allow authorized builders to add useful custom app features through hidden, per-Space compute while consumers see only validated app surfaces. Keep generated execution isolated, bounded, versioned, and approval-gated.

## Scope
- Runtime architecture and execution contract
- Space-scoped run/artifact persistence
- Ephemeral deny-network Python execution
- Snapshot inputs, typed outputs, previews, approval, and versioned promotion
- Nebula/Builder integration and runtime security/release evidence

## Exit criteria
- The ADR and independent review establish a complete threat model and deployment boundary before implementation proceeds.
- Runs are tenant-isolated, resource-bounded, cancellable, auditable, and fail closed.
- Typed output is validated against the canonical block registry; writes require exact approved diffs.
- End users cannot access source, notebook controls, raw logs, or execution internals.
- Release probes cover cross-Space access, secrets, network, quotas, stale revisions, cancellation, and approval replay.

## Existing child tickets
- #4 — Runtime ADR and execution contract
- #17 — Space-scoped artifact and run persistence
- #18 — Ephemeral deny-network sandbox adapter
- #19 — Snapshot input and typed output approval boundary
- #20 — Nebula/Builder feature-authoring integration

## Dependency
#4 must approve the contract before implementation tickets proceed.

---

## [#30 — [EPIC] Platform quality, security, and scale](https://github.com/preetagi/bigturd/issues/30)

## Outcome
Make the platform safe, measurable, reliable, and easy to evolve before expanding its surface area. Align actual behavior, evaluation evidence, and performance with the V4.1 hardening goals in MASTER_DOCUMENTATION.md §7.5.

## Scope
- Security and privacy review across tenant, tool, storage, and runtime boundaries
- Product and AI quality telemetry, fixed evals, and release evidence
- Performance budgets, frontend bundle health, modularity, and store parity
- Operational reliability, recovery, rate limits, and truthful user-facing status
- Documentation and the repository's mandatory automated and live verification gates

## Exit criteria
- V4.1 budgets and quality targets are measured and enforced where specified.
- Critical security checks fail closed and release evidence distinguishes mock, local, and deployed results.
- Operational failures are observable and recoverable without data loss.
- Required build, eval, browser, and database gates have linked evidence.

## Existing child tickets
- #21 — Python runtime isolation, quotas, and release gates (runtime-specific security acceptance)

## Coverage gap
No other current open issue directly tracks the V4.1 quality, performance, telemetry, or modularity program. Create focused child tickets before starting this epic.

---

## [#31 — [EPIC] Connected tools, automation, and data portability](https://github.com/preetagi/bigturd/issues/31)

## Outcome
Connect Spaces to the user's permitted tools and data sources with understandable authorization, safe actions, and dependable import/export or sync behavior.

## Scope
- OAuth/MCP connector setup, permission visibility, and reconnect/revocation
- Read-only queries and synced data with clear source attribution
- Approval-gated external mutations and audit history
- Import/export, portability, and durable automation triggers where supported

## Exit criteria
- Connector scopes are explicit, least-privilege, and revocable.
- External writes cannot happen without the configured approval boundary.
- Sync, retry, disconnect, and error states are understandable and do not silently duplicate or lose data.
- Portability preserves supported schemas and clearly reports unsupported content.

## Existing child tickets
No current open issue is a direct child.

## Coverage gap
The architecture describes OAuth/MCP tools and approved actions, but the current open backlog has no dedicated integration lifecycle or automation delivery tickets. Define those as separate, measurable children when this epic is selected.

---

## [#32 — P0 [Launch] Define and prove consumer launch readiness gates](https://github.com/preetagi/bigturd/issues/32)

## Outcome
Establish evidence that a new consumer can create a useful Space, use it in daily life, return to their data, and trust the result before opening a consumer launch beyond a controlled pilot.

This is a consumer product gate for the everyday-use strategy. It does not make the plumbing-company pilot the sole product wedge. The app-private Python runtime is excluded unless Python-generated features are included in the launch promise; its separate gates remain in #4 and #17–21.

## Launch P0 scope
1. **Core journey works end to end:** first-run → prompt/build → usable multi-Card Space → first meaningful record/action → close and return → data still present; include a useful clarification/repair path and calm recoverable build failure.
2. **Generated-app usefulness is demonstrated:** evaluate representative everyday personal, household, and creator intents; verify the selected capability bundle and blocks fit the intent, nested compositions render, and users can complete the requested workflow. Record misses and stop-ship severity rather than relying on “build ready.”
3. **Privacy and data integrity hold:** verify owner/member boundaries, sharing and revocation behavior, persistence across reload/revision, and no cross-Space reads or writes in the actual release configuration.
4. **Release reliability and cost are observable:** confirm rate limits and AI budget behavior, user-visible failure/retry/cancel states, and the documented performance/cost budgets; no unresolved critical or high-severity release defects.
5. **Consumer launch evidence exists:** run a bounded consumer cohort through the core journey, capture funnel completion and return/use evidence, interview failures, and make an explicit go/no-go decision. The number and duration of the cohort must be set in the launch plan before the run; do not present synthetic persona checks as adoption evidence.

## Acceptance criteria
- A versioned launch test matrix maps each flow and risk above to exact test method, release environment, owner, evidence artifact, and pass/fail result.
- Required automated suites and the applicable mandatory release gates in `AGENTS.md` pass on the release candidate.
- Live browser QA covers the consumer journey and responsive layouts; records console/network errors and screenshots.
- Read-only database/security audit confirms required migrations, RLS coverage, and no release-window SQL errors, authorization denials, or 5xx regressions.
- End-to-end test accounts demonstrate saved records and generated Space state survive reload and a subsequent app revision.
- Representative everyday-intent eval results are reported by intent, including correct capability/block routing and rendered output; a passing aggregate may not hide a critical intent failure.
- Product funnel telemetry is verified in the release environment from prompt submission through first record/action and return; event collection is privacy-reviewed.
- There are no unresolved P0/P1 security, data-loss, authorization, or core-journey defects. Remaining limitations and launch decision are written to the QA record.
- A bounded real-consumer cohort completes the pre-agreed success threshold before broad public launch. Synthetic personas are supporting QA only.
