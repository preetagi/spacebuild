# F01 — resource, operation and applet-binding contracts

Date: 31 October 2026. Status: **reference contract specification, now implemented by the separate resource host**. These are not browser SDK exports or legacy studio payloads; see [implementation and limits](RESOURCE_IMPLEMENTATION.md). This specifies F01.1–F01.3 under [ADR 0001](decisions/0001-resource-runtime-baseline.md). Changes to the proposed contracts remain reviewable; this is not a production compatibility promise.

The [architecture pack](FLOW_RESOURCE_ARCHITECTURE.md) defines boundaries; the [backlog](../strategy/FLOW_RESOURCE_EPICS.md) defines implementation dependencies. F02 evaluates these contracts before storage migration. Existing V2 FlowDocument and workspace APIs continue unchanged.

## 1. Format and authority

Use JSON Schema Draft 2020-12 for the new reference artifacts. Schemas are local files under [contracts/](contracts/README.md), with reserved `https://flow.example/` identifiers for offline reference resolution. Implementations must bundle/register these schemas; do not fetch schemas or executable behavior from arbitrary URLs.

All objects reject unknown fields unless a schema explicitly permits them. Dates, timestamps, IDs, string sizes and collection sizes are bounded. Draft 2020-12 format assertions must be enabled in the selected validator. The existing host `checkSchema` supports only a subset and is **not** assumed to enforce this specification. F03 must choose a conforming validation path or document an explicitly equivalent implementation.

Schema validity establishes structure, not permission or truth. Registry resolution, ownership, current grants, reference existence, temporal ordering, canonical digests, concurrent versions and operation invariants require deterministic semantic checks.

The first-proof parser envelope is at most 64 KiB for an action proposal and 512 KiB for a resource/result/binding/run document, with at most 16 nested containers and 10,000 values. Reject duplicate JSON object keys, invalid UTF-8 and non-JSON numeric values before schema validation. These are proposed validation requirements, not new limits on existing endpoints. Aggregate source responses still obey their declared item/page budgets; per-field schemas are not permission to exceed the document envelope.

## 2. Identity, scope and immutable references — F01.1

### Scope

A personal identity provisions a personal tenant and private workspace. An organization workspace belongs to a separate tenant. No personal-to-organization transfer is implicit. Authentication maps a trusted issuer/subject to an internal identity; email or client-supplied IDs are not authoritative identity.

Resource references contain `tenant_id`, `workspace_id`, `collection_id` and `resource_id`. Collection references omit `resource_id`. IDs are opaque, typed-prefix identifiers with 8–64 suffix characters. They are not derived from names or embeddings. ID syntax is not an access control mechanism.

The server validates that a workspace belongs to its tenant, collection belongs to the workspace, resource belongs to the collection, and the current actor has the required rights. Cross-scope references are not followed merely because they are syntactically valid. The first proof binds datasets inside one workspace; cross-workspace sharing/transfer needs a later explicit contract.

`app_`, `run_`, `inv_`, `stp_`, `src_`, `usr_` and `rel_` similarly identify installations, executions, invocations, steps, source bindings, users and relationships. Their source-of-truth records determine ownership; the prefix never does.

### Contract pin

Every type, operation and installed applet reference contains `id`, `version` and `sha256`. IDs are namespaced, such as `flow.core/commitment`; the first proof uses exact numeric semantic versions, without ranges or implicit latest versions. The digest identifies the exact immutable compiled artifact bytes. The registry resolves and verifies all three fields against a trusted artifact and authorized publisher namespace.

Compilation, package canonicalization and dependency closure are detailed in F05; the F01 example digests are shape-only placeholders and cannot establish a trusted installation. A matching name/version with different bytes is a conflict, not an upgrade. An applet cannot impersonate a built-in publisher or select a different implementation by naming a handler.

A resource concurrency version is a positive safe integer, initially 1; it is not a type version, time value or contract digest. Compare it atomically on mutation. Do not coerce strings or booleans to versions.

### Source identity

An external calendar reference includes provider, host source-account binding ID, provider container/calendar ID, external event ID and occurrence key. Identical event IDs under different accounts/calendars remain distinct. Preserve provider occurrence IDs/original-start identity for recurring events. The adapter must not infer an account or calendar from an event title.

The internal opaque resource ID refers to this qualified source mapping. Provider credentials are not source identifiers and never appear in a contract, resource or model context. Provider-version tokens are opaque and distinct from Flow concurrency versions.

## 3. First resource contracts

| Type | State and semantics | Authority |
| --- | --- | --- |
| `flow.core/commitment@1.0.0` | Title, notes, status, nullable due date/timezone, completion timestamp | Flow-owned collection |
| `flow.core/calendar-event-reference@1.0.0` | Event summary/status, timed or all-day interval, opaque provider version; source identity in envelope | External provider; Flow stores an observed projection |

The [resource envelope](contracts/resource.schema.json) binds one of these exact types to a scoped reference, concurrency version, authority, optional source reference, observation time and typed state. Unknown types are unavailable in the first proof; later registry extensions do not bypass instance authorization.

### Commitment

`title` is nonempty and at most 512 characters; semantic validation rejects whitespace-only titles. Notes are bounded plain data. Status is `open` or `completed`. Open commitments have `completed_at: null`; completion records a server timestamp. Restore/reopen is outside the first operation set.

`due` is null or a local calendar date with an IANA timezone. It intentionally represents a day-level commitment, not an inferred meeting timestamp. Relative phrases such as “tomorrow” resolve against the user's explicitly selected timezone and the request's captured evaluation time, before creating the operation. Record the resulting date/timezone; do not re-evaluate the phrase on retry. An unrecognized timezone or impossible date is rejected. A missing material timezone is clarified rather than taken from the server machine.

### Calendar projection

Timed events use UTC-normalized timestamps plus the source timezone. All-day events use dates and an exclusive end date. Start/end kinds must match; end must be after start. The adapter normalizes provider offsets while preserving authoritative identity. A cancelled event with insufficient interval information requires a tombstone/invalidation path or an explicitly partial response; do not invent times or silently claim complete coverage.

A calendar result declares source binding, calendar/time coverage, availability, freshness, completeness, observation and expiry times, and bounded items. These dimensions are independent: a provider response can be available but only partially paged. A denied response exposes no cached items. Cached stale items require current authorization and explicit stale presentation.

`items: []` means no returned records. It means no meetings in the declared coverage only when current authorization, freshness and complete pagination/normalization are established. Structural `fresh` metadata expires according to host time; a caller cannot make old data fresh by changing a flag. Every item must match the authorized result source/container and scope.

## 4. Resource ownership and lifecycle

A homogeneous resource collection owns its members and pins the first-proof type contract. Applet instances reference collections through explicit bindings. An existing collection is not bound automatically because a type or label matches. Two applets may deliberately bind the same collection and resource versions.

Private collections are the default. A user persists a business record through an explicitly durable operation, independently of whether its presenting interface is pinned. Temporary legacy sessions stay temporary unless explicitly persisted.

Closing, unpinning, upgrading or uninstalling an applet does not delete the bound collection, resources, execution receipts or another installation's bindings. Deletion/retention and ownership transfer are separate authorized lifecycle operations, outside the first mutation set. Define orphaned-resource recovery before exposing deletion.

F03 must migrate old applet-owned records into private collections without automatic identity merges or broader access. Preserve legacy IDs through explicit mappings. Existing cascade-deletion behavior is not reused for shared resource ownership.

## 5. Relationship contract

The first explicit relationship is `flow.core/concerns-meeting@1.0.0`, from a Commitment to a CalendarEventReference in the same workspace. It is many-to-many; a unique `(relationship type, from, to)` connection prevents accidental duplicate links. Both endpoint types, scopes and existence are checked before insert. Its own visibility may be narrower than visibility of the endpoints.

The [relationship record](contracts/relationship.schema.json) holds ID, type pin, endpoint references, concurrency version and server-established user-confirmation provenance. The actor reference is attribution data in a server-created record, never proof of authentication supplied by a client.

Semantic similarity may propose a link but cannot create a `user_confirmed` record. Correction creates attributable history; do not rewrite old action provenance. Relationships, source evidence and derived summaries must respect current access policy. The proof does not introduce a general inference engine or full temporal knowledge graph.

## 6. Query semantics

Queries are registered typed operations, not arbitrary agent-authored SQL or database graph syntax. The initial read set is:

| Operation ID, version 1.0.0 | Input | Output and rules |
| --- | --- | --- |
| `flow.core/commitment.get` | Scoped resource reference | Current typed resource or privacy-preserving unavailable result |
| `flow.core/commitment.list` | Scoped collection, optional status and due-date bounds, limit/cursor | Authorized resources, stable pagination/coverage metadata |
| `flow.core/calendar.list` | Authorized source binding/calendar, bounded UTC time interval, limit/cursor | Calendar result with source coverage/freshness/completeness |

Commitment filters are ANDed. Status uses equality; date bounds are inclusive day comparisons. Undated records are excluded from date-bounded queries unless `include_undated` is explicitly selected. Limit is 1–100 for the first proof. Order commitments by due date then resource ID, with undated items last; calendar events by start then qualified source identity. The evaluated page has a stable snapshot/version or explicitly reports concurrent-change limitations. Opaque cursors must bind scope, filter, ordering and page/snapshot state and be verified by the host; they cannot broaden a request's authority.

Reject unknown fields/operators. Do not expose arbitrary joins in initial requests. Registered bounded relationship traversal can enrich a result only when endpoint, relationship and source permissions allow it. Query schema artifacts and storage-specific pagination are F02/F03 work; this section defines the required semantics for their workload.

## 7. Action proposal versus authenticated invocation — F01.2

The [command schema](contracts/command.schema.json) describes an **untrusted action proposal**: client request key, originating instance, optional execution reference, exact operation pin, target, expected resource version and typed input. It rejects actor IDs, grants, raw handler names and arbitrary extra fields.

The server then creates the authenticated invocation using its identity/session context and authoritative installation binding. It rechecks tenant/workspace/resource policy, installation operation ceiling, delegation and connector grants. The effective authority cannot exceed any applicable layer. A schema-valid target is still untrusted until these checks succeed.

Before new execution, resolve the operation pin and originating binding, validate and normalize inputs, and establish current authority. Resolve the idempotency record and compare its fingerprint **before** applying current resource-version or domain-state preconditions. An exact replay returns only the currently authorized prior receipt/result references or in-progress status; changed content conflicts. Only a newly claimed invocation proceeds to atomic expected-version/domain checks, any required bound approval, and mutation. Otherwise, replaying a successful completion with the original expected version would incorrectly fail as stale. Unsupported contract versions/handlers cannot execute a new effect.

### Initial local mutations

| Operation ID, version 1.0.0 | Input | Preconditions | Confirmed result |
| --- | --- | --- | --- |
| `flow.core/commitment.create` | Title, notes and nullable due | Authorized target collection; `expected_version` null | Server-generated resource ID, version 1 and receipt |
| `flow.core/commitment.complete` | Empty object | Open commitment at expected version | Completed resource, incremented version and server completion time |
| `flow.core/commitment.reschedule` | Nullable due date/timezone | Open commitment at expected version | Changed due value and incremented version, or `no_change` |

All commands include the caller's expected version for non-create mutations. Completing an already completed commitment using a new request key returns `PRECONDITION_FAILED`; exact original replay deduplicates. Rescheduling to the identical normalized value succeeds with `no_change`, without a version bump or resource-change event. A receipt still records the no-op. Notes/title edits, reopen, delete, external calendar mutations and delegation UI are not implied by this first set.

In the first proof, a direct user interaction invokes an already-granted local operation; it does not require a second generic confirmation dialog. Additional approvals are policy-driven for separately defined protected effects. Model suggestions alone do not authorize a local write. A client cannot replace a resource's type, owner, provider source or completion timestamp through these inputs.

### Receipts and replay

A receipt identifies invocation, operation pin, scoped target, originating instance/run, trusted actor context reference, timestamps, status and authorized result references/versions. Success for a local mutation means the resource, completed receipt and outbox publication record committed together. A result reference does not automatically grant access to its current content.

The idempotency namespace is `(tenant, authenticated actor, request key)`. The fingerprint includes effective delegation, originating instance, run association, operation pin, target, expected version and normalized validated input. Object-key order must not change this identity; use a deterministic canonical representation, with its exact algorithm/version fixed in the implementation contract before F03 writes. Within the receipt's explicitly supported retry lifetime, identical replay must not repeat the effect; changed content conflicts. Recheck access before returning a prior result. Define receipt retention/key expiry before shipping—expired-key behavior cannot silently authorize re-execution of a stale request.

Persist minimal recovery inputs in a protected host store when needed. Digests bind approvals but cannot reconstruct execution inputs. Credentials remain host binding references. Neither raw inputs nor secrets enter SDK graph action metadata or automatically retrieved context.

### Errors

| Code | Meaning / retry behavior |
| --- | --- |
| `INVALID_ARGUMENT` | Malformed schema, impossible date or unsupported query; correct request |
| `NOT_AVAILABLE` | Missing or inaccessible target; do not disclose protected existence |
| `CAPABILITY_UNAVAILABLE` | No compatible enabled handler/binding; reconnect or choose supported operation |
| `VERSION_CONFLICT` | Atomic expected-version mismatch; refresh and intentionally retry |
| `PRECONDITION_FAILED` | Invalid domain state transition; choose another operation |
| `IDEMPOTENCY_CONFLICT` | Request key reused for changed invocation content; do not execute |
| `APPROVAL_REQUIRED` / `APPROVAL_INVALID` | Exact protected effect lacks valid authorization; no mutation |
| `SOURCE_UNAVAILABLE` | Provider read failed; keep coverage unavailable/partial |
| `OUTCOME_UNKNOWN` | External effect cannot be confirmed; reconcile original invocation before unsafe retry |

Known routes and local actions do not ask a model to interpret these errors. User-visible messages explain supported recovery without leaking internal diagnostics or protected resource metadata.

## 8. Execution contracts

The [execution schema](contracts/execution-run.schema.json) is a minimum host record shape: scope/owner, optimistic version, objective, referenced resources, bounded steps and timestamp. Operation pins identify intended behavior, not permission grants. IDs are unique, dependencies reference existing steps and form an acyclic graph; these are semantic checks.

Run states: pending, running, waiting, succeeded, failed and cancelled. Steps additionally distinguish `outcome_unknown`. A run containing an unresolved possible effect remains waiting for reconciliation; it cannot claim clean cancellation or success. A terminal run has no unresolved active steps. Waiting/cancel/retry transitions are controlled by the host, never a client's assignment to this record.

All steps in this first schema are required; it has no optional/skipped-step feature. A succeeded run requires every step to have succeeded. A succeeded operation step references a confirmed successful or `no_change` receipt matching its operation pin, scope, run and step. Running or outcome-unknown steps retain their original invocation identity. Failed/cancelled runs have no ready, running, waiting or outcome-unknown steps; settle or explicitly cancel unstarted dependent steps before finalizing the run. These are semantic transition checks, not promises made by the record's JSON shape.

| Object | Allowed transitions and conditions |
| --- | --- |
| Run pending | Running when a ready step is claimed; cancelled before any step starts |
| Run running | Waiting on a required dependency/review/reconciliation; succeeded when all required steps succeeded; failed on a nonrecoverable step with no unresolved effect; cancelled only when all active steps are settled or safely stopped |
| Run waiting | Running after its blocker resolves; failed/cancelled only when no possible effect remains unresolved |
| Terminal run | Immutable disposition; an intentional retry creates a new run or a separately recorded attempt under an explicitly defined retry policy |
| Step ready | Running after dependencies succeed and authority is checked; cancelled before execution |
| Step running | Succeeded, failed, waiting, outcome_unknown or safely cancelled according to the registered operation |
| Step waiting | Running after its blocker resolves, or safely cancelled/failed if no possible effect is outstanding |
| Step outcome_unknown | Succeeded/failed only after evidence-backed reconciliation; it is not simply cancelled or blindly rerun |
| Terminal step | Preserve original disposition and invocation identity; retries are separate attempts |

Runs do not own domain commitments, and a completed run does not imply a commitment was completed. Record confirmed operation results separately. Store navigation, draft inputs and selections per actor/session, not in a shared run or workspace-global active-flow pointer.

## 9. Applet binding and compatibility — F01.3

The [binding schema](contracts/applet-binding.schema.json) describes an installed instance with scope, exact applet pin, dataset aliases, resource-type pins, requested operation pins and lifecycle. Requested operations define an upper bound; actual grants are separate current policy. Installed/disabled/uninstalled are lifecycle states. Readiness, visibility and relevance are computed separately.

Today and Weekly Review require a `commitments` alias bound explicitly to the same compatible collection for the sharing proof. Calendar context is optional and can be omitted or visibly unavailable. The eventual compiled applet contract declares required versus optional bindings; F01's generic binding schema does not substitute for those applet-specific checks. Do not bind all accessible collections automatically.

Alias names are unique. Collection ownership/scope and exact type pins must agree with registry records. Referenced operations must exist, support the selected target type and resolve to current authorized handlers. A package can narrow operations but cannot redefine them or broaden resource policy.

Exact pins are the initial compatibility rule. Adding/changing resource types or supported operations requires a reviewed contract revision, explicit instance upgrade and any needed collection migration. Old instances/runs remain pinned; incompatible upgrades cannot silently rewrite shared resources or approvals. Forward-compatible read projections and version ranges require later explicit compatibility rules, not semantic-version guesses.

`applet.md` is a source-package proposal. Its Markdown grammar/compiler/install implementation is F05. F01 does not claim that importing a Markdown file already creates a working applet.

## 10. Normative case split and verification

[Structural cases](contracts/structural-cases.json) contain positive/negative JSON examples validated against all nine schemas with an offline Draft 2020-12 validator and format checks. They intentionally use placeholder artifact digests: registry authenticity is not structurally testable.

[Semantic cases](contracts/semantic-cases.json) specify twenty host/storage acceptance scenarios. They are **not executed runtime tests**. They cover ownership mismatches, source identity, pin/handler resolution, replay, conflicts, changed approval, stale/incomplete calendar context, invalid relationships/dependencies, session/uninstall isolation, revocation/evidence deletion, bindings and lifecycle.

[Validation evidence](contracts/evidence/f01-schema-validation.json) records schema hashes, validator version, fixture counts and outcomes. Its scope is reference-specification consistency only. F02 must use the semantic requirements in an executable isolated workload before choosing storage; F03 onward must supply real enforcement and acceptance evidence.


The next step is [F02.1's storage/retrieval workload](RESOURCE_STORAGE_WORKLOAD.md): execute W01–W20 and the semantic cases against pinned candidate configurations, then select storage from evidence. Defining that workload is not executing it.
