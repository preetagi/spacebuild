# Flow: resource-centric architecture decision pack

Date: 31 October 2026. Status: **reviewed baseline with a bounded implementation now available**. See [implementation](RESOURCE_IMPLEMENTATION.md) and [acceptance scope](../strategy/RESOURCE_ACCEPTANCE.md) before interpreting the broader design as shipped behavior.

[ADR 0001](decisions/0001-resource-runtime-baseline.md) records the completed F00 technical review and Gate A disposition. This consolidates the architecture discussion into one baseline. It does not describe features as implemented or replace the current [technology stack inventory](TECH_STACK.md). The [epic backlog](../strategy/FLOW_RESOURCE_EPICS.md) defines dependencies and evidence gates. Earlier strategy documents remain historical context; this pack is the proposed baseline for the next phase.

[F01 reference contracts](FLOW_RESOURCE_CONTRACTS.md) now specify scoped identifiers, the first resource types, operation semantics, relationship and applet bindings, with local JSON Schema artifacts and explicit structural-versus-semantic acceptance cases. They are specification deliverables, not a new runtime implementation.

## 1. Product decision

Flow starts as an adaptive personal assistant. Its first recurring job is **manage my commitments in the context of my calendar**. Its longer-term scope includes community-distributed applet contracts, shared workspaces and governed enterprise execution.

North star: **Turn a goal and its authorized context into a useful workspace, execute supported actions reliably, and preserve continuity across sessions.**

The first proof has a Today view and a Weekly Review view over the same commitment resources. A calendar connection supplies current meeting context. Users can capture, complete and reschedule local commitments, request a different presentation, and resume later. The assistant's planning work is an execution run, separate from a user's commitment.

Calendar reads are the first external dependency. Editing external calendars, sending messages and autonomous background actions are outside this proof. A read failure must appear as unavailable or stale data, never as an empty calendar or a successfully completed action.

No numeric speed claim follows from this design. Measure time to first useful sourced result, completed action, local interaction and next-day resume separately. Ten seconds is a tracked generation/usefulness target for supported requests, not a universal completion guarantee.

## 2. Decisions and status

| Decision | Proposed disposition | What must settle before implementation |
| --- | --- | --- |
| Product entry point | Adaptive personal assistant; commitments + calendar | Review scenarios and unsupported behavior |
| Primary abstraction | Shared typed resources; applets compose authorized views and operations | Resource ownership and binding contract |
| Canonical identity | Stable identity within an explicit authority/scope | Source-qualified IDs, aliases and correction behavior |
| Contracts | Namespaced type contracts and registered operation implementations | Schema dialect, version compatibility and validation ownership |
| Applet source | `applet.md` plus optional referenced files | Declarative package grammar, reproducibility and trust boundary |
| Renderer | Reuse existing Canvas SDK, Pretext and LayoutSans | Only change public SDK contracts when the proof requires it |
| Knowledge | Evidence-backed assertions alongside explicit operational relationships | Acceptance, contradiction, deletion and authority rules |
| Persistence | One primary transactional foundation where practical | Bounded storage evaluation; vendor and migration remain open |
| Enterprise scope | Trusted actor/tenant/workspace context from the start | Isolation, current authorization and sharing rules |
| Execution | Known operations run deterministically; models propose bounded choices | Operation lifecycle, recovery and approval binding |

Direction agreement is not approval of every contract field below. The review gate must close the specific questions in section 15 before runtime changes.

## 3. Logical architecture

```mermaid
flowchart TD
    User[User goal or interaction] --> Experience[Experience: chat and adaptive workspace]
    Experience --> Runs[Assistant execution runtime]
    Runs --> Registry[Type, capability and applet registry]
    Runs --> Context[Context service]
    Registry --> Compiler[Applet and workspace compiler]
    Context --> Compiler
    Compiler --> SDK[Existing interface and flow SDK]
    SDK --> Experience
    SDK --> Commands[Authorized operation execution]
    Commands --> Resources[Owned resources and external source adapters]
    Resources --> Changes[Receipts, history and change publication]
    Changes --> Experience
    Changes --> Context
    Policy[Identity and policy] -. governs .-> Registry
    Policy -. governs .-> Context
    Policy -. governs .-> Commands
```

These are modules, not mandated services. Start with a modular host. The SDK remains independent of model providers, persistence, application APIs and tenant policy. UI callbacks express intent; the host authorizes effects.

## 4. Core objects and ownership

Names below are conceptual contract names, not new SDK exports or finalized JSON schemas.

| Object | Meaning and owner | Key boundary |
| --- | --- | --- |
| Identity | User or service principal established by authentication | The model cannot choose its authenticated identity |
| Tenant | Administrative/security boundary | No implicit cross-tenant traversal or canonical identity merge |
| Workspace | Collaboration context within a tenant | Membership does not automatically grant access to every resource |
| ResourceTypeVersion | Immutable namespaced schema, semantic meaning and operation references | Individual resources do not redefine their type semantics |
| ResourceCollection | Scoped dataset with an explicit owner, type and lifecycle | Outlives a presenting applet unless a separate deletion policy says otherwise |
| Resource | Stable identity, collection, type version, state/version and provenance | Mutable only through registered, authorized operations |
| RelationshipTypeVersion | Endpoint rules, meaning, cardinality and temporal behavior | A valid pair of nodes can still form an invalid relationship |
| ResourceRelationship | Explicit typed connection between identified resources | Visibility of endpoints does not automatically expose a sensitive relationship |
| SourceBinding | Registered connector/account and source authority | Secrets stay outside contracts, resources and model prompts |
| Observation / Assertion | Received evidence / structured claim with acceptance status | Extracted claims do not become authoritative operational state automatically |
| EvidenceReference | Source, location, version, scope and retention reference | Derived artifacts retain source dependencies |
| AppletContractVersion | Immutable composition of resource requirements, views, operations and lifecycle | Publishing shares definitions, not a live private installation |
| AppletInstance | Installed version, dataset bindings, grants and personal configuration | Two installations do not implicitly share records |
| ExecutionRun / Step | Assistant objective and its durable progress | Separate from domain Commitment or provider Task records |
| OperationInvocation / Receipt | Authorized attempt and observed result | A successful HTTP exchange alone is not universal proof of an external effect |
| WorkspaceRevision | Task-specific interface definition and binding version | Restoring UI history does not undo business records or external effects |
| InteractionSession | Open screen, focus, transient input and local selection | One collaborator's unfinished input is not shared task state |

Personal use provisions a private workspace. Organization use adds memberships and governed sharing without changing these meanings. Whether private workspaces live in a personal tenant or in an organization's tenant must be explicit; moving data between them requires a transfer contract.

Navigation, drafts, focus and selected records are actor-and-session-specific. The existing SDK graph's single active-flow pointer must not become a shared pointer that makes one collaborator's navigation move another collaborator's screen. A deliberately shared execution or workspace definition does not imply a shared interaction session.

## 5. The graph: shared references, different write rules

```mermaid
flowchart TD
    Workspace --> Collection[Resource collection]
    Collection --> Commitment[Commitment resource]
    Today[Today applet instance] -->|granted binding| Collection
    Review[Weekly Review instance] -->|granted binding| Collection
    Commitment -->|explicit relationship| Meeting[External meeting reference]
    Meeting --> Source[Calendar source binding]
    Run[Execution run] -->|uses| Today
    Run -->|concerns| Commitment
    Run --> Invocation[Operation invocation]
    Invocation --> Receipt[Receipt]
    Assertion[Proposed or accepted assertion] -->|about| Commitment
    Assertion --> Evidence[Evidence reference]
```

Use four bounded models within the persistence foundation: registry, operational resources/executions, knowledge/evidence and presentation. Graph views join their authorized references. Do not duplicate every known resource relationship through LLM extraction.

Operational relationships are written by validated application operations or registered adapters. Knowledge relationships can be proposed from unstructured material and retain provenance/status. A suggested relationship is useful for retrieval, but cannot establish resource identity, permissions, connector readiness or operation success.

## 6. Source-of-truth matrix

| Item | Authority | Flow representation | Change rule |
| --- | --- | --- | --- |
| Local commitment | Flow-owned collection | Typed resource with record version | Authorized local operation |
| External calendar event | Provider/account | Source-qualified reference and observed projection | Refresh through adapter; writes require a separate enabled capability |
| User preference | User-confirmed setting/memory policy | Scoped preference with provenance | User edit or explicitly accepted proposal |
| Inferred client preference | Supporting sources; unresolved until accepted | Assertion with evidence and status | Propose, accept, dispute, supersede or retract |
| Weekly summary | Its input sources | Derived artifact with dependency versions | Rebuild/invalidate when dependencies change |
| Installed applet version | Accepted compiled package | Immutable digest and resolved dependencies | Explicit upgrade/fork |
| Actual action outcome | Local transaction or provider evidence | Invocation receipt and reconciliation state | Confirm from evidence; preserve unknown outcomes |

Canonical identity is scoped and source-qualified. Preserve provider, account and external identifiers. Similar names or embeddings do not authorize merging. Linking identities must be explicit, attributable and reversible without rewriting historical receipts.

## 7. Resource and operation contracts

### Resource type

Specify namespace/ID/version, field schema and semantic roles, supported relationships, validation/invariants, operation references, compatibility and migration policy. Use a small common vocabulary for references, time, provenance and versions. Domain-specific types remain namespaced.

The first resource family is Commitment, CalendarEventReference and Note/EvidenceReference only as required by the scenarios. An applet can introduce a specialized type through the type-registration lifecycle; it cannot silently change another publisher's type. Matching field names do not establish compatibility.

### Resource instance

Specify stable ID, owning tenant/workspace/collection, immutable type-version reference, state, concurrency version, source references and applicable policy references. Define typed query/filter semantics independently of storage layout. A large generic attributes/edges table is not the default requirement.

### Operation definition

Specify ID/version and trusted implementation registration; target/input/output schemas; allowed state transition; effect classification; authorization and approval requirements; preconditions; concurrency checks; timeout; retry/idempotency behavior; result evidence; reconciliation and cancellation behavior. Support collection-level and service operations where a single-resource operation is insufficient.

A declarative contract cannot invent executable capability. Local operations should commit state, receipt and outbox publication record together. Cross-resource local invariants require transactional checks. External effects require adapter-specific durable coordination and cannot be made atomic by a local outbox alone.

### Invocation lifecycle

Distinguish accepted, running, waiting, succeeded, failed, cancelled and outcome-unknown states. Terminal transitions must be documented per operation. A cancellation request does not prove a remote side effect was cancelled. Unknown outcomes require reconciliation before an unsafe retry.

Carry authenticated actor, effective/delegating identity where applicable, scope, run/step IDs, invocation ID, contract/handler version, expected resource version and idempotency key. Authorization is checked at execution time. Approvals bind exact arguments, versions, scope and expiry; relevant changes invalidate them.

Where recovery requires durable inputs, store the minimal necessary invocation payload in a protected host store with explicit retention and access policy. A digest is not sufficient to reconstruct an operation. This payload is separate from SDK graph action metadata, public audit fields and automatically retrieved model context; credentials are referenced through host bindings rather than copied into it.

Effective access is bounded by actor authority, current tenant/workspace/resource policy, the installation grant, any explicit delegation and connector permissions where applicable. Missing authority in one layer cannot be supplied by another layer or by a model's plan.

## 8. Applet package and compilation

`applet.md` is the proposed human/agent-readable entry point. Structured fields and referenced schemas define enforceable behavior; prose supplies purpose, guidance and examples. The runtime consumes a validated compiled artifact, not fresh interpretation of prose on each interaction.

The package declares identity/version/publisher, compatible resource types, required operation signatures, dataset requirements, query/view definitions, interface/workflow references, requested permissions, allowed adaptations, examples, dependencies and lifecycle/migration behavior.

### Product contract for generated apps

Treat a generated app as a small product with an outcome, data model, workflows and useful views—not as a screen mockup. The prompt can be incomplete. The planner should infer a sensible first version from the user's stated goal and common task patterns, state material assumptions in plain language, and ask only questions whose answers change data ownership, a consequential workflow, a required integration or an irreversible effect. Missing optional details use visible, editable defaults. Do not require users to specify page layouts, spacing, component names or grammar syntax.

The model-facing contract should describe product intent; the host resolves it into registered resource and operation contracts, applet views/workflows and semantic interface definitions. Keep this distinct from renderer grammar. The grammar chooses how a validated product intent is presented with supported components; it must not carry product rules or become a pixel-level design system.

| Product intent field | Minimum meaning | Compiled result |
| --- | --- | --- |
| Goal and primary task | Who the app helps and the main outcome a user should complete | One clear start state and primary action |
| Data model | Collections/resources, fields, relationships, ownership and persistence expectations | Canonical typed resources and explicit dataset bindings |
| Views | Useful ways to inspect or edit the same records, including query/filter/sort/group rules where needed | Multiple applet views referencing the same collection; no view-local duplicate records |
| Workflows | User trigger, required inputs, operation sequence, outcome and recovery path | Registered operations, routes and result-driven transitions |
| Access and integrations | Which data can be read or changed, by whom, and from which connected source | Host-checked bindings and capability grants; no permission inferred from prose |
| Quality expectations | Essential tasks and observable evidence that each works | Acceptance cases used by generation validation and later evaluation |

The planner produces a compact editable plan from these fields. For an underspecified request, it presents the proposed app and its assumptions, then asks a small, grouped follow-up only when a material choice cannot safely be defaulted. Once answered, it folds the response into the same plan and continues to build; it must not discard the original request, repeatedly ask for already provided information, or present a plan as a substitute for a working app. If a safe default is enough, build and make the default easy to change afterward.

Compile from this product contract into the existing SDK rather than asking the model to author an entire application artifact directly. Preserve the fast path for common data apps: deterministic host templates and registered operations should cover ordinary create/read/update/archive/report flows, while agent-composed interfaces handle novel combinations. Both paths must produce the same inspectable product contract, persistence semantics and action receipts. A refinement changes the relevant contract fields and dependent views; it preserves records and compatible user input, and requires an explicit migration when a field or ownership change cannot preserve them safely.

Every supported app must provide a usable first-run state, loading and empty states, confirmation of saved changes, actionable error/retry or recovery states, and a way to return to its primary task. A view over unavailable or stale data must say so rather than imply that the dataset is empty. Layout remains responsive through semantic composition and content flow; app quality is judged by task completion, legibility and recovery, not pixel matching or grammar validity alone.

### Generated-app acceptance contract

For each supported app request, record a small set of user-visible acceptance cases before build. At minimum, cover the primary task, one persistence/read-back path, one likely failure or empty state, and one refinement or return visit. Validate the compiled app against those cases after generation. A structurally valid document is not a successful app if its primary action is missing, its controls do not reach registered behavior, saved data cannot be read back, or an error leaves the user stranded.

| Acceptance case | Pass evidence |
| --- | --- |
| Start and complete the primary task | A user can identify the next action, provide required input, invoke it and see the resulting state |
| Save and return | Created or edited records are read back from their canonical collection after navigation/reload according to the declared persistence scope |
| Use another view | A second view over the same data sees the same resource IDs and confirmed versions |
| Recover | Empty, unavailable, invalid-input and operation-failure states are distinguishable and give a valid next step; no false success is shown |
| Refine the app | A supported change updates the intended view/workflow while retaining compatible records and input, or explains the required migration |
| Use on a narrow viewport | Essential content and actions remain reachable without clipped controls or hidden primary tasks; scrolling is usable |

These cases are product acceptance targets, not a claim that current generation passes them. Keep renderer screenshots and grammar/schema checks as diagnostics; report them separately from end-to-end task success, data read-back, recovery and refinement preservation.

Compilation must be reproducible under a pinned compiler version and resolved dependencies. Pin package content by digest. Referenced paths must remain inside the validated package. Remote includes, executable scripts and secrets are excluded from the initial format. Community descriptions and examples are untrusted content, not privileged system instructions.

Publisher namespaces and trusted implementation bindings require validation. A community package cannot impersonate a built-in type or substitute a handler by declaring the same name. A common schema alone is insufficient to prove semantic compatibility.

Installation binds declared dataset requirements to existing authorized collections or explicitly creates a new private collection. Compatible type names do not automatically bind all matching data. Discovery of a community package never installs it or grants permissions automatically.

Layer personal configuration separately from the published package. Task-specific presentation revisions may adapt within declared limits. Behavior/schema changes require a contract revision or explicit fork. Define supported type-version compatibility; never migrate shared resources silently because one applet upgrades.

Uninstall removes the installation and its grants/subscriptions. Resource deletion requires a separate explicit retention/deletion decision. Publishing exports reviewed package definitions and synthetic examples, excluding private data, source bindings, credentials and execution snapshots.

## 9. Exact discovery and contextual retrieval

### Exact registry path

Return installed instances within the authorized scope, their pinned versions, compatible operations, explicit dataset bindings and current availability. Keep installed, enabled, ready, in-use, visible and relevant distinct. Readiness is time-sensitive and is rechecked before protected operations.

### Context path

1. Establish trusted actor/workspace scope and current access policy.
2. Resolve explicit run, applet and resource IDs before fuzzy search.
3. Recover a suitable unfinished run when unambiguous; otherwise clarify or start a new run.
4. Query authoritative current resources with typed filters.
5. Use lexical/semantic candidates only when they add value.
6. Expand permitted relationship types with bounded depth and result limits.
7. Add evidence and temporal history only when required.
8. Return a bounded context packet with uncertainty and source limitations.

Each context item carries source/resource/version references, observed and relevant valid times, freshness/completeness, assertion status, selection reason and dependency references. Empty, unavailable, partial, stale and uncertain are distinct states. A zero-result response must state its coverage when connector or permission limits prevent a complete answer.

Execution working context stores bounded references and selected constraints. It is refreshed rather than treated as permanent copied truth. Cache keys and invalidation cover actor/scope, policy changes, bindings, source versions and query parameters. Permission checks apply to candidates, traversed relationships, evidence, summaries and final results; final-answer filtering alone is insufficient.

## 10. Time, versions and derived artifacts

| Mechanism | Use |
| --- | --- |
| Contract revision/digest | Reproducible applet/type/operation behavior |
| Resource concurrency version | Detect stale writes |
| Valid time | When an assertion applies in the modeled world |
| Recorded/system time | When Flow recorded that understanding |
| Execution history | What was authorized, attempted and observed |
| Source observation time | How fresh a provider projection is |
| Artifact dependency version | Whether a summary/index remains applicable |

Do not make every field bitemporal or every table event-sourced by default. Specify history requirements per type. Temporal correction preserves prior interpretation without presenting it as current truth. Historical reads still enforce current authorization unless a separate authorized audit operation permits another policy.

Expired or deleted source content must invalidate dependent context and artifacts. Keep the minimal permitted metadata needed for traceability; append-only audit design is not a requirement to retain sensitive values forever. The SDK graph's existing input-value exclusion remains; durable business values belong in host resources or deliberately authorized output storage.

## 11. Storage decision: workload first

Use one primary transactional foundation initially where the evaluation supports it. Large document/blob storage can be separate; a single primary database does not require embedding all files or external systems' authoritative data in it.

Evaluate PostgreSQL with explicit relationships/history and optional pgvector; SurrealDB for multimodel graph/record/vector composition; and XTDB if native bitemporality materially reduces total complexity. Check the exact supported release, backend, license, deployment and durability configuration before choosing. No dependency is selected by this document.

Use identical contracts, fixtures and expected results for the candidate evaluation. Inspect exact constraints, cross-scope denial, filtered-search behavior, concurrency, consistency under index lag, temporal correction, crash recovery, backup/restore and deletion. Measure read/write/retrieval latency, cost and custom implementation required; report p50/p95 only with sample counts and a stated method.

Do not build a universal database abstraction or full adapters for all candidates. Use a bounded spike, record the decision and its consequences, then implement one production path. Add specialized infrastructure only for a demonstrated limitation.

Useful source material, not a vendor endorsement: [resource-oriented API design](https://google.aip.dev/121), [freshness checks](https://google.aip.dev/154), [PostgreSQL temporal constraints](https://www.postgresql.org/about/featurematrix/detail/temporal-constraints/), [SurrealDB graph/vector](https://surrealdb.com/surrealdb/graph), [SurrealDB versioned reads](https://surrealdb.com/docs/reference/query-language/statements/select), [XTDB concepts and constraints](https://docs.xtdb.com/concepts/key-concepts.html), [GraphRAG query strategies](https://microsoft.github.io/graphrag/query/overview/).

## 12. Existing implementation: reuse and migration

| Existing asset | Reuse | Required boundary change |
| --- | --- | --- |
| `src/interface`, renderer, engine, kits | Canvas, input/a11y, preparation, layout and optional modules | Keep host resource/network policy outside SDK |
| `src/flow` | Versioned screens/routes and interaction graph | Do not rename this graph into a world model or persist all business data there |
| Host `task-spec.js`, `domain.js` | Bounded task compilation and proposal validation | Bind registered resource types/datasets instead of inventing disconnected local entities for shared concepts |
| Provider adapter and generation lifecycle | Output negotiation, diagnostics, cancellation, validation-before-activation | Offer only relevant resource/capability descriptors; no model on known operation path |
| Server records/receipts/migration logic | Typed writes, optimistic versions, idempotency and rollback lessons | Current records are keyed by applet ownership; introduce independent collection ownership |
| Existing memory/task stores | Explicit context selection, expiry and checkpoint semantics | Map carefully to new scope/run model; do not claim full durable workflow execution exists |
| OIDC and Google connector | Identity/provider boundary and bounded connected operations | Shared-workspace policy and multi-principal acceptance remain required |

Current code is the reference for what works; proposed types are not implemented exports. Keep FlowDocument V2 readable. Preserve R01–R07 evidence and existing regression suites. New F-series tickets must not relabel historical tests as acceptance of the new design.

Migration must inventory legacy scopes and IDs, snapshot before conversion, and map each legacy applet-owned dataset into a private resource collection. Record the mapping and preserve references/provenance. Reuse of similar schemas does not authorize automatic cross-applet merging or sharing. Temporary legacy sessions remain temporary unless explicitly persisted.

Choose existing collections for Today/Weekly Review through explicit binding. Pinning saves an applet instance/workspace; it does not determine whether an already-authorized business mutation is durable. Explain persistence at the resource action boundary. Restore of UI revisions does not revert resources. Destructive migrations require a reviewed plan and recovery strategy.

## 13. First end-to-end acceptance story

1. User A creates a local commitment in an explicitly persistent private collection.
2. Today and Weekly Review bind that same collection and show the same resource ID/version.
3. Calendar reads add a source-qualified meeting reference and freshness status.
4. A completes the commitment through Today. The authorized operation commits the resource version, receipt and change publication together.
5. Review refreshes that resource without a model request. A stale edit receives a recoverable version conflict.
6. Restart/reopen restores the execution checkpoint, bindings and current resource state; no repeated side effect occurs.
7. User B accesses only an explicitly granted shared test collection; A's private notes remain absent from discovery, traversal and summaries.
8. Revoke B's grant. Subsequent reads, cached context and delayed writes fail safely under current policy.
9. Simulate calendar timeout: show unavailable/stale context distinctly. The local commitment operation still behaves correctly.
10. Change the interface layout and restore a prior UI revision without changing resource state or the meaning of an authorized invocation.
11. Install the same reviewed package for a separate user/dataset. No personal state, provider binding or credentials transfer.
12. Exercise an incompatible contract update: preserve the working pinned instance and present an explicit upgrade/migration decision.

Also exercise separate navigation/drafts for two sessions, replay of the winning invocation, uninstall of one presenting applet, deletion of evidence used by a summary and import of a legacy pinned applet. These must respectively preserve session independence, avoid duplicate mutation, retain the shared collection, invalidate dependent artifacts and avoid silent sharing.

### Product walkthrough: proposed first scenario

| User moment | Flow behavior | Evidence of completion |
| --- | --- | --- |
| “Remember to send Acme the proposal tomorrow.” | Offer/create a local commitment through the registered handler; clarify identity or date/timezone only when materially ambiguous. State the persistence scope. | Confirmed resource ID/version and exact read-back; no invented message sending |
| “Help me prepare for tomorrow.” | Resolve Today and the relevant collection, read the connected calendar and expand only explicit relevant links. Keep matching suggestions distinct from accepted identity links. | Current commitments, calendar coverage/freshness and source references |
| “Show this as a weekly review.” | Compose the second view over the same resources. Preserve unfinished input or make incompatible changes explicit. | Same IDs/versions; compatible controls keep state |
| Complete one item; move another due date | Execute typed operations with current permission and resource-version checks. Refresh affected views from confirmed state. | Receipts, updated versions and no model request on the known action path |
| Calendar is unavailable | Keep local work usable and show the calendar limitation. Do not claim there are no meetings. | Partial/unavailable source state remains visible |
| Reopen tomorrow | Restore the correct unfinished run and refresh its authorized dependencies. Use an explicit selection if more than one run fits. | Current records, stable execution identity and no replayed side effect |

The calendar provides meeting context, not automatic proof that a commitment relates to a meeting or company. An explicit user link can establish that relationship. Later inference may suggest it with evidence and status.

This combines the personal product loop with focused multiuser boundary tests; it does not require shipping enterprise administration first.

## 14. Evidence and release gates

Gate A: reviewed scenario, object model, authority/scope matrix and conceptual outlines for operation lifecycle, package shape, migration invariants and evaluation cases. These are design inputs, not completed executable schemas or benchmark fixtures; F01/F05 refine specifications afterward. No runtime implementation starts before the blocking design questions close.

Gate B (F02): storage/contract proof with exact queries, source identity, concurrent writes, restart, scope denial and dependency invalidation. Choose storage from measured evidence before migration. Any executable spike begins only after Gate A acceptance, stays outside shipped runtime paths, and does not authorize migration by itself.

Gate C (F08): live personal loop across two applets, one resource family and a calendar read connection. The resource-sharing acceptance matrix in section 13 is required evidence from F03–F08, including focused two-actor isolation/recovery checks before this gate closes. Measure task completion/read-back, unexpected duplicates, user corrections, next-day continuity and useful-result timing separately from provider latency. Use synthetic-provider browser tests for deterministic regressions and live runs for provider/integration evidence.

Gate D: a second person installs a reusable contract with their own data and completes the loop without author intervention. Only then expand public distribution.

Gate E: shared-workspace pilot with membership/revocation, delegated execution and collaboration conflicts accepted. Enterprise deployment, operations and policy requirements get a separate readiness review.

Zero cross-scope leakage, unauthorized mutation and duplicate-effect failures in the defined acceptance cases are blocking. Statistical latency/retention targets require a stated workload and baseline before their thresholds are finalized. One successful live request is not a percentile or adoption result.

## 15. Blocking review questions and proposed defaults

| Question | Proposed default |
| --- | --- |
| Initial product loop? | Local commitments with calendar context; Today and Weekly Review |
| Domain work vs assistant work? | Commitment resources versus ExecutionRun/Step |
| Who owns local shared data? | Explicit resource collection, independent of applet lifetime |
| What does canonical mean? | Scoped stable identity and source authority, never automatic universal truth |
| Who can implement behavior? | Trusted registered host handlers; declarative packages select them |
| How much adaptation is automatic? | Presentation within contract limits; protected effects remain separately authorized |
| What ships first in community sharing? | Inspect/install/fork of reviewed declarative packages; public catalog after transferability proof |
| How is collaboration introduced? | Explicit grants to collections/resources, tested with two actors before shared launch |
| Is storage chosen? | No; bounded comparison before migration |
| What is deferred? | Universal ontology, arbitrary package code/SQL, autonomous external writes, full history reconstruction, large multi-agent planner, generalized rule platform and marketplace infrastructure |

Review these as a set. Any changed default must update the corresponding scenario, contract and acceptance gate before the backlog is treated as ready for implementation.
