# Generation loop learnings — 8 November 2026

## Observed failures

The live generic plant-care runs exposed contract failures before app activation: unregistered/duplicate route events, a missing detail entry button, report metadata attached to CRUD operations, system fields declared as user fields, and table labels used as machine field identifiers. A removed route made the draft internally valid while leaving a planned screen unreachable. Fixing a blueprint previously regenerated every screen; screen errors were not checked until the whole set completed.

These are failure observations from a small development run, not measured model accuracy or production reliability. The first ready draft had an orphan screen and is not counted as successful navigation verification.

## Implemented response

| Responsibility | Owner | Generated information |
| --- | --- | --- |
| Requested data and workflow | Blueprint agent | Entity/field semantics, actions, routes, per-screen allowlists, custom layout choice |
| Standard UI behavior | Trusted inherited blocks | Typed field controls, collection search/table/count, report output columns/page controls, action buttons, navigation, empty state |
| Distinct composition | Screen agent | One screen intent, assigned contracts only |
| Validation and activation | Deterministic host | Canonical schema/compiler, capabilities, required create inputs, screen/action assignment and reachability |
| Recovery and repair | LangGraph + SQLite host | Blueprint preflight, immediate screen repair, compatible-screen reuse, scoped durable checkpoints |

Inherited blocks are derived from declared schemas and operations. They contain no plant, health, library or other app-specific branches. They compile into the existing V2 grammar and share TaskSpec's field-widget policy. `layout` defaults to inherited; custom composition remains available. Inheritance does not supply undeclared calculations, temporal rules, joins or connectors. A requested behavior still needs an implemented host operation or query.

The blueprint stage omits the full UI grammar. A custom screen receives only its assigned entity/action contracts, nearby routes, screen titles and relevant project context. Repair receives the previous intent and exact diagnostics. Metadata negotiation is reused within a build. Model stage metrics record calls, character counts, duration and usage when available; characters are not tokens. No explicit provider completion-token cap is added.

Full contracts are saved separately from SSE outlines. Old checkpoints lacking screen assignments enter semantic repair. Host-side discovery recovers the latest unfinished owner-scoped draft when browser storage is lost; ready drafts need their explicit recovery ID. Contract-only repairs preserve compatible screen intents; changes to inherited defaults do not silently rewrite completed valid screens. Invalid output pauses after five repair rounds and remains resumable. Runtime coordination is still single-process.

## Focused verification

The new synthetic tests cover semantic preflight, orphan detection, CRUD/report metadata rejection, shared inherited forms in unrelated schemas, required create controls, report output field derivation, preservation during semantic repair, immediate custom-screen correction, older-checkpoint recovery, unavailable capabilities, repair exhaustion, and the full supported 32-screen graph. SQLite checks also cover complete contract persistence, context stripping and owner/tenant/expiry isolation for host draft discovery.

A synthetic 32-screen inherited navigation app completes with one model call. A synthetic semantic repair reuses all three completed screens with one repair call. These establish call routing and mechanics with injected provider responses; they do not establish live model latency, task-outcome quality, visual quality, cross-browser behavior or production scalability.

## Wabi inspection boundary

The saved Health Tracker conversation visibly contains a short request, a building acknowledgement, a ready message and a reusable app card. In a later live experiment, a new private Book Lending thread was requested with book entry, borrower/due-date tracking, returns and overdue views. Wabi displayed Building/Ready in a couple minutes, then a Book Lending Build card. This establishes observed request-to-app delivery. Data-entry verification is recorded separately in the Wabi inspection log; no server prompt or backend implementation is inferred.

The native session required foregrounding and clipboard text entry rather than direct AX value replacement. An empty New Thread dialog remained over the created thread during part of the inspection. This delayed observation must not be counted as model latency. REA's native observer first hit its deadline, then reported that its host lacks macOS Accessibility permission. The Computer Use UI observation path remains distinct from an unavailable REA runtime trace.

REA fuse evidence [was retained](evidence/2026-11-08-wabi-runtime-boundary.json). It reports that Node CLI Inspector arguments are not honored by the packaged fuse; this does **not** establish that browser remote debugging or another application-provided inspector is impossible. Space Mango's inherited-block design is our architecture decision, not a claim that Wabi uses it.

## Remaining quality boundary

Schema validity and reachability do not prove the requested business outcome. Add representative held-out tasks and persisted action/report checks before claiming broad app-creation reliability. An attention rule, reminder, derived value or integration must be expressed through supported executable contracts, not only a screen heading. Defaults simplify routine composition while semantic validation remains authoritative.

## Live inherited-generation evidence

[The retained run](evidence/2026-11-08-inherited-generation.json) has one blueprint stage, four inherited screens, zero screen model calls, zero repair rounds and a valid final contract. Its single model stage took about 123 seconds. This is one configured development model run, not a latency comparison. Model token usage was not used to derive an efficiency percentage.

**My apps** now groups saved apps and unexpired recent builds, with owner-scoped metadata paging and duplicate removal. Ready apps reopen through their existing build/session identity without another model request. Native dates own formatting, and standard table headers display readable words while retaining exact data keys.
## Identity, appearance and recovery — 9 November 2026

Appearance belongs in the blueprint once. Four trusted SDK presets flow through the same schema into TaskSpec, full-surface generation and keyed refinement; screens inherit tokens without styling instructions. Theme-only changes need no repeated screen authoring. Persisting theme per revision exposed an existing React refinement flaw: replacing a document while retaining older contract maps destroys recoverable history. The workspace now appends revisions, and a save/reopen/restore test verifies unchanged records.

Supabase Auth supplies verified identity; existing host stores continue enforcing ownership. Two real local Auth accounts successfully wrote/read isolated generated records in Supabase PostgreSQL. Hosted public-key connectivity passed, but hosted interactive sign-in and visual acceptance have not been performed. Authentication does not itself implement social membership or cloud data synchronization.
