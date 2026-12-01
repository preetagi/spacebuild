# ADR 0001 — Resource-centric personal-assistant baseline

Date: 31 October 2026. Covers F00.1–F00.3.

**Disposition: accepted technical design baseline for F01 specification.** The user instructed the project to proceed after the [architecture pack](../FLOW_RESOURCE_ARCHITECTURE.md) and [epic backlog](../../strategy/FLOW_RESOURCE_EPICS.md) were presented. This record resolves the architecture-review questions through engineering judgment; it does not claim the user separately approved every field, a database vendor, a migration or a production deployment.

This is a source/design review, not runtime implementation or acceptance-test evidence. The proposed resource model, applet package installation and shared-workspace execution are not yet implemented features.

## Context and decision

Flow's first product is an adaptive personal assistant for managing commitments alongside calendar context. Today and Weekly Review are two experiences over the same authorized data. The durable foundation is a scoped resource model with namespaced, versioned type contracts and registered operations. An applet composes these resources into a useful interface and bounded workflow.

The current host stores records under `applet_id`. Its record, migration and receipt tables use applet foreign keys with cascade deletion. That implementation supports the current proof app, but cannot safely become the ownership model for resources shared by several applets. Resource ownership must be independent of presentation lifetime before introducing shared bindings.

The existing SDK remains the rendering/interaction layer. Its flow-document revisions and runtime action/output graph are retained within their current responsibilities. They do not become the universal resource store, an authorization engine or a complete world model.

## Reviewed product walkthrough — F00.1

| Moment | Required behavior | Defined success or failure |
| --- | --- | --- |
| Capture “send Acme the proposal tomorrow” | Create a local Commitment through a registered operation, resolving materially ambiguous dates using the user's explicit timezone/settings. A company/person link requires an identified reference or explicit selection. | Confirmed resource ID, persisted version and read-back. No claim that a proposal was sent. No automatic identity merge from a name. |
| “Help me prepare for tomorrow” | Resolve ready Today bindings, read commitments and the authorized calendar window, then assemble bounded context. | Current local resources plus calendar coverage, source and observation metadata. Calendar permission denial/timeout is shown as unavailable or partial, never an empty authoritative result. |
| “Show a weekly review instead” | Compose another view over the same bound collection. Keep compatible draft/focus state local to the interaction session. | The same Commitment IDs and versions appear. The presentation change does not duplicate records, restart completed work or broaden access. |
| Complete or reschedule a local item | Check current actor/installation authority and expected resource version; execute the registered handler. | Atomic local state and receipt, safe replay, source read-back and view refresh without another model call. A stale edit returns a recoverable conflict. |
| Read calendar fails while working | Keep local actions available and identify the missing source context. | No fabricated meeting count or false completeness; reconnection can refresh the projection. |
| Restart and return tomorrow | Recover the correct unfinished ExecutionRun and refresh its authorized resource dependencies. | Durable local data and execution identity survive; completed effects are not replayed. Ambiguous run selection is explicit rather than guessed. |

This proof includes local capture/read/complete/reschedule and calendar reads. External calendar editing, sending messages, background autonomous effects, delegated purchases and a generalized planner are excluded. A later external-write capability requires its own operation/reconciliation acceptance.

The user can intentionally save durable commitments while using a temporary interface. Pinning saves an applet/workspace instance; it is not the source of truth for already-authorized resource persistence. Persistence scope must be explained at creation/installation, not inferred from whether a screen is pinned.

## Ownership and authority review — F00.2

| Object family | Owner / authority | Lifetime and access boundary |
| --- | --- | --- |
| Identity, tenant, workspace and membership | Trusted authentication and host policy | A request supplies no self-authorizing identity; membership changes affect subsequent protected reads and effects. |
| Type/relationship/operation versions | Registered publisher namespace and trusted host registry | Immutable contract versions; matching names or schema shapes do not grant semantic compatibility. |
| Resource collection and local resource | Explicit tenant/workspace collection owner | Independent of an applet's installation, pin state or deletion. Sharing requires an explicit grant/binding. |
| External source binding/projection | Provider account for authoritative source state; host adapter for observation metadata | Credentials remain host-held; source-qualified identifiers include provider/account scope. Stale projection is not current provider truth. |
| Assertion/evidence/derived context | Source-backed scope and explicit acceptance policy | Proposed claims remain distinguishable; deletion, expiry and changed access invalidate dependent context. |
| Applet contract and installation | Immutable published definition; private installation owner | Reusable definitions separate from private datasets, configuration, grants and source bindings. |
| ExecutionRun, invocation and receipt | Acting identity and current operation policy | Execution state is distinct from domain Commitment and interface history. Protected recovery payloads do not enter SDK action metadata automatically. |
| Workspace revision and interaction session | Workspace/instance definition; actor-and-session interaction state | Shared records do not imply a shared active screen, selected item, input draft or focus pointer. |

The word canonical means stable identity under an explicit scope and source authority. The first implementation does not need a global entity-resolution service. A local Commitment, a provider Task and a calendar event can be linked without being treated as the same mutable object.

## Closed baseline decisions — F00.3

| Decision | Selected baseline | Reason and consequence |
| --- | --- | --- |
| Private versus organization context | A personal account has a personal tenant/private workspace. Organization workspaces live in the organization's tenant. | Personal memory is not implicitly organization-owned or available to organization retrieval. Cross-context copying/transfer is a separate authorized operation; the proof does not implement it. |
| Authentication context | Non-local deployment requires authenticated identities and server-established actor/tenant/workspace context. | Browser/model IDs are references to validate, never authority. The existing single-user loopback mode remains a development accommodation, not a shared deployment model. |
| Shared data ownership | Resource collections own local resources; applet instances hold explicit authorized bindings. | Uninstall removes instance access/subscriptions. Separate resource deletion/retention rules prevent cascade loss and implicit sharing. |
| Contract location | Contracts belong to namespaced resource/relationship types and operations; instances pin contract versions. | Individual nodes do not create incompatible local schemas. Applets can register specialized types through controlled registry operations. |
| Schema dialect | JSON Schema Draft 2020-12 for the new host contract specifications. | F01 states its supported validation profile and semantic checks explicitly. The existing bounded schema checker is not assumed to implement the full draft and is not silently repurposed. |
| Version compatibility | The first proof pins exact immutable resource-type, operation and applet versions. | Compatibility ranges are not guessed from semantic-version labels. Explicit adapters/migrations must establish compatibility before old and new writers share a collection. |
| Executable authority | Operations bind to trusted registered host handlers with typed inputs, preconditions and results. | Generated prose/schema cannot invent connector access or executable business logic. |
| Source authority | Flow owns its local resources; external providers own their records; assertions/derived summaries retain source status. | No automatic merges, inferred permission grants or model-confirmed action success. |
| Temporal scope | Use contract revisions, optimistic versions, execution history and source observation time distinctly. Add valid/recorded intervals where knowledge/history queries require them. | No universal event-sourcing or bitemporal rewrite is required for every field. Historical retrieval enforces current access except a separate audit capability. |
| Applet authoring | `applet.md` is the source entry point, compiled to a validated immutable artifact. A fenced structured JSON manifest with local references is the candidate package envelope. | JSON is a candidate for F05 to finalize, not an implemented parser or finalized public grammar. Prose cannot grant permissions; initial packages contain no executable code/remote imports. |
| Graph/retrieval | Explicit resource relationships first; exact registry/resource queries before optional lexical/semantic retrieval. | Readiness and authority are deterministic checks. Model extraction does not duplicate already-known operational links. |
| Deployment shape | Modular host with the existing public SDK boundary. | No new microservice, graph vendor, workflow framework or model dependency is justified by this review alone. |

## Current-to-proposed repository map

| Existing implementation | Reuse | Planned change or limit |
| --- | --- | --- |
| `src/interface/`, `src/renderer/`, `src/engine/`, `src/kits/` | Canvas rendering, invisible input/accessibility bridge, Pretext preparation, LayoutSans placement and optional kits | Retain model/network/storage independence. Bind host projections without making the SDK a business-resource engine. |
| `src/flow/` | FlowDocument V2, immutable screen history, routes and action/output history | Keep V2 readable. Actor/session navigation remains separate from shared resource and execution state. |
| `src/agent/action-capabilities.ts` | Validate enabled action names for UI emission | This is not the host's complete operation authorization policy or executable handler registry. |
| `apps/fluid-workspace/task-spec.js` | Small agent proposal and deterministic screen compilation | Replace isolated generated schemas for shared concepts with offered registered type/collection bindings in the later implementation. |
| `surface-schema.js`, `domain.js`, `schema-check.js` | Strict proposal boundaries and semantic validation experience | New resource contracts are separate, versioned host specifications. A future validator must state its actual Draft 2020-12 support. |
| `providers/openrouter.js`, `agent.js`, `public/generation.js` | Provider capability negotiation, bounded output, diagnostics, cancellation and activation guard | No model is added to the known resource-operation path. This review supplies no new live-model evidence. |
| `server.js` | Transactions, version checks, receipts, migrations, request context and persistence experience | Applet-keyed records/receipts and cascade lifetimes need an explicit compatibility/migration path. Existing IDs/scopes cannot silently merge. |
| `google.js` | OAuth boundary, registered provider operations and source reads | Calendar observations need explicit source/freshness/coverage semantics in the new model. Existing provider support is not acceptance of the new contract. |
| `oidc.js` and host principal context | Single-organization authentication and per-principal host isolation | Loopback callbacks/process sessions are not an enterprise deployment contract. Shared workspace membership, revocation and service delegation remain implementation work. |
| Existing memory/task tables | Selected context, expiry and checkpoint lessons | These are not yet a durable general-purpose assistant workflow runtime or a temporal knowledge graph. |

## Lifecycle review and invariants

- **Resource collection:** create → explicitly bind/grant → retain/archive → separately authorized deletion. Removal of the last presenting applet does not automatically delete it.
- **Applet:** validate/compile → install → bind/grant → enable → disable/upgrade/uninstall. Installed, enabled, ready, in-use, session-visible and relevant are different dimensions; readiness is checked again at use time.
- **Local resource:** create under a registered type → authorized version-checked mutations → archive/delete under type policy. Operation replay must not create another mutation.
- **External projection:** unavailable/loading → observed with coverage and freshness → stale/partial/unavailable on change or failure → refreshed. These are projection states, not changes to provider authority.
- **Execution:** proposed/accepted → running/waiting → succeeded/failed/cancelled, with outcome-unknown where effects cannot be established. F01 specifies the exact transition and recovery rules; cancellation never implies reversal.
- **Knowledge:** observe/propose → accept/dispute → supersede/retract/expire. Context carries source dependencies and current access checks. The first personal proof does not require generalized automatic knowledge extraction.
- **Contract upgrade:** propose pinned version change → inspect compatibility and permissions → execute explicit migration if necessary → activate. A running invocation/approval keeps its defined meaning or requires reauthorization; a changed screen cannot alter it.

## Decisions deliberately deferred

| Open decision | Why it does not block F01 | Decision gate |
| --- | --- | --- |
| Primary database/vendor/backend | Resource and operation semantics are specified independently of physical tables/query dialect. | F02 workload and evidence; no migration before Gate B. |
| Full package envelope and compilation rules | F01 can define applet resource bindings and exact versions without publishing a Markdown parser. | F05 specification, bounded parsing and reproducibility review. |
| Public community moderation, publisher verification and distribution governance | The first proof uses reviewed local declarative contracts. | Before public publication/discovery, F09. |
| Broad role/delegation model and organization administration | F01 defines trusted context and permission boundaries; the first tests use a bounded two-actor policy. | F10 shared deployment acceptance. |
| Universal ontology, automatic identity resolution and generalized rule engine | The Commitment/calendar slice uses a small explicit vocabulary and source-qualified links. | Only a demonstrated product requirement can reopen these. |
| Product latency/adoption thresholds | Measurement method and failure accounting can be specified before enough evidence exists. | Before collecting Gate C acceptance; no percentile claim from the single live smoke. |

## Gate A disposition and next work

F00.1–F00.3 have a reviewed technical baseline in this ADR: a bounded user walkthrough, explicit ownership/authority, lifecycle invariants, reusable implementation map, resolved foundational decisions and named deferred decisions. **Gate A is satisfied for specification work.** F01 must now turn these decisions into concrete identifiers, resource/operation schemas, errors, binding requirements and representative valid/invalid examples.

This disposition does not mark F01, F02 or later implementation as complete. It does not approve a database migration, claim multiuser/browser correctness or authorize a runtime rewrite under an architecture-review label. A database spike follows the F01 contract/workload definition; shipped runtime work follows the corresponding backlog gates.

Review evidence is inspection of the linked planning pack, backlog and existing repository modules listed above. The current `records`/migration/receipt cascade ownership and single active-flow pointer are specific implementation boundaries to preserve or deliberately migrate. No model calls, browser acceptance, new dependencies, benchmark runs or production readiness checks were performed as part of this ADR.
