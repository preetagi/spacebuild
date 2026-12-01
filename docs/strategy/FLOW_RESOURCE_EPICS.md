# Flow resource architecture: epics and acceptance gates

Status: **architecture backlog with bounded implementation**, updated 1 November 2026. The user authorized end-to-end implementation after review. [Acceptance status](RESOURCE_ACCEPTANCE.md) records what is implemented and what remains open; the detailed epic goals below are not all claimed complete. The [resource architecture decision pack](../architecture/FLOW_RESOURCE_ARCHITECTURE.md) defines the proposed model and open decisions. The [current stack](../architecture/TECH_STACK.md) describes implemented software.

The product proof is an adaptive personal assistant for managing commitments alongside a connected calendar. Today and Weekly Review must operate on the same authorized resources. Multiuser and enterprise requirements shape ownership and execution contracts now; enterprise administration and broad collaboration are later release work.

Existing `R01–R07` recovery tickets and `G01–G18` gap identifiers remain historical references. The `F` identifiers below introduce a new backlog and do not close those earlier acceptance gaps. F00.1–F00.3 are **complete as technical design review** under [ADR 0001](../architecture/decisions/0001-resource-runtime-baseline.md); this is not runtime acceptance or a claim that each field was separately user-approved. F01.1–F01.3 are **complete as reference specification** in [the contract pack](../architecture/FLOW_RESOURCE_CONTRACTS.md), with structural verification and separately unexecuted semantic cases. F02.1 is **complete as workload specification** in [the storage/retrieval workload](../architecture/RESOURCE_STORAGE_WORKLOAD.md); the native PostgreSQL spike and [storage decision](../architecture/decisions/0002-resource-storage.md) now support the additive implementation. F03–F10 have bounded runtime/acceptance coverage as detailed in the acceptance record; broader semantic retrieval, live-provider and enterprise-release requirements remain open. No implementation date or effort estimate is implied.

## Scope and completion rules

- A resource has stable scoped identity, a namespaced type contract, a contract version, a record concurrency version and explicit source authority. Individual resources do not invent their own schemas.
- A Commitment is user-domain data. An Execution is durable assistant work. They may reference each other but have different state machines.
- Applets compose registered queries, operations and interfaces. An `applet.md` package is validated source for a compiled contract, not executable prose and not a permission grant.
- Exact registry/readiness queries select eligible applets and operations. Context retrieval ranks relevant authorized information. Search relevance cannot grant access or confirm execution.
- Local resources, external source projections, extracted assertions and summaries carry different authority and freshness rules.
- Data durability is independent of whether an interface is temporary, pinned or uninstalled. Resource deletion is a separate authorized operation.
- Existing SDK definitions remain readable. No silent sharing, automatic identity merge, legacy-data promotion or destructive history rewrite is part of this plan.
- Ticket completion requires a change description, relevant documentation, meaningful acceptance evidence and remaining limitations. The existing passing suites are a baseline, not acceptance evidence for a new architecture.

## Dependency map

```mermaid
flowchart TD
  F00[F00 Architecture agreement] --> F01[F01 Contracts and identifiers]
  F01 --> F02[F02 Storage and retrieval decision spike]
  F01 --> F05[F05 Applet package specification]
  F02 --> F03[F03 Scoped resources and legacy migration]
  F03 --> F04[F04 Operations and source adapters]
  F04 --> F06[F06 Durable executions]
  F03 --> F07[F07 Context retrieval]
  F05 --> F08[F08 Adaptive personal workspace]
  F06 --> F08
  F07 --> F08
  F08 --> F09[F09 Portable contracts]
  F08 --> F10[F10 Multiuser and enterprise acceptance]
```

Specifications and evaluation design can run in parallel after their input contracts are stable. The diagram shows release dependencies, not a requirement to build complete generic subsystems before the first vertical slice. F03–F08 should initially implement only the commitment-and-calendar scenario.

## F00 — Product scenario and architecture review

**Priority:** P0. **Depends on:** none. **Outcome:** a bounded, reviewable architecture decision.

| Ticket | Deliverable | Acceptance / evidence |
| --- | --- | --- |
| F00.1 | Specify “prepare tomorrow” and next-day continuation using local commitments and one calendar read connector. Define success, source availability and failure outcomes. | Walkthrough includes capture, current read, complete/reschedule, a changed presentation, restart and correct continuation. Unsupported calendar writes are not invented. |
| F00.2 | Review object model, ownership, authority matrix and current-to-proposed repository map. | Every proposed object has an owner, lifecycle and authority; installed/ready/visible/in-use/relevant applet states are distinguished. Existing reusable SDK, provider and compiler modules are identified. |
| F00.3 | Record accepted decisions and unresolved questions with decision criteria. | The review resolves the scope of the first proof and explicitly keeps database vendor, generalized ontology and community governance provisional. No runtime implementation begins under the label of architecture review. |

**Gate A:** reviewed scenario, object model, ownership/authority matrix and conceptual operation/package/migration/evaluation outlines in the architecture decision pack. Detailed executable contracts and fixtures follow in F01/F05/F02; they are not prerequisites to their own enabling gate. Evidence is a decision record, not a test result or production-readiness claim.

## F01 — Resource, relationship and operation contracts

**Priority:** P0. **Depends on:** F00. **Outcome:** contracts sufficient for the first resource-sharing proof.

| Ticket | Deliverable | Acceptance / evidence |
| --- | --- | --- |
| F01.1 | Specify scoped IDs, source-qualified references and namespaced immutable type versions. Define Commitment, calendar event reference and Execution separately. | Two same-named contacts/events do not automatically merge. External IDs include the connector account/source scope. Type-contract versions and record versions cannot be substituted for one another. |
| F01.2 | Specify resource reads/mutations, supported filters, relationship constraints and registered implementation references. | Contracts define inputs, outputs, errors and authority. A declared operation without an enabled handler is unavailable. Cross-resource invariants have an explicit enforcement boundary. |
| F01.3 | Specify applet bindings, compatible type requirements and extension rules. | Two applets can reference the same resource ID. Instance policy can narrow access but cannot silently redefine type semantics. App-specific types can coexist without a universal schema. |

**F01 evidence:** nine Draft 2020-12 reference schemas and 26 structural examples passed offline validation; twenty semantic cases are specified, not executed. Exact registry/ownership/permission/concurrency enforcement remains F02–F04 acceptance work.

**Implementation boundary later:** extract shared host contracts from `task-spec.js`, `surface-schema.js`, `domain.js` and server action definitions as needed. SDK action allowlists remain an emission policy, not the execution authorizer. Avoid maintaining divergent handwritten contract registries.

## F02 — Bounded storage and retrieval research

**Priority:** P0. **Depends on:** F01. **Outcome:** an evidence-based primary-store decision before migration.

| Ticket | Deliverable | Acceptance / evidence |
| --- | --- | --- |
| F02.1 | Define one provider-neutral workload covering exact lookup, scoped joins/traversal, historical correction, concurrent updates, receipt replay and permission revocation. | All candidates receive the same fixture sizes, operations, expected results and failure cases. The workload includes source deletion and restart/read-after-write requirements. |
| F02.2 | Evaluate PostgreSQL with optional vector search; compare a bounded alternative such as SurrealDB or XTDB only against material requirements. | Pin the evaluated release/configuration. Record integrity semantics, temporal limitations, isolation, restore/recovery, custom code required, latency and operational burden. Vendor claims are not measured results. |
| F02.3 | Compare exact/lexical retrieval with optional semantic ranking and bounded relationship expansion. | Report correct applet selection, unfinished-execution recovery, appropriate abstention, stale results and unauthorized exposure. The evaluation distinguishes indexed-context freshness from authoritative operation state. |
| F02.4 | Write the storage ADR and migration recommendation. | Choose the smallest sufficient foundation, or document why evidence is insufficient. A graph data model does not force a graph database; temporal storage does not select the Temporal workflow product. |

**Research stop condition:** a reproducible report and explicit pass/fail requirements exist for the chosen workload; further vendor exploration must name an unmet requirement. No broad database rewrite or dependency installation belongs to this planning pass.

**F02.1 evidence:** [the frozen-workload specification](../architecture/RESOURCE_STORAGE_WORKLOAD.md) defines W01–W20, S01–S20 coverage, fixture tiers, retrieval labels and measurement protocol. No candidate results or storage decision are claimed.

**Gate B — storage/contract proof:** F02 evidence selects the primary-store direction before F03 migration. Any executable spike begins only after Gate A acceptance, stays outside shipped runtime paths, and does not authorize migration by itself.

## F03 — Scoped resources, persistence and legacy compatibility

**Priority:** P0. **Depends on:** F01 and F02. **Outcome:** durable resources independent of presentation.

| Ticket | Deliverable | Acceptance / evidence |
| --- | --- | --- |
| F03.1 | Implement the selected storage port with trusted actor/workspace context and resource ownership. | Guessed IDs and cross-scope reads/writes fail without exposing protected content. Applet access is restricted to authorized resource sets. Concurrency checks are atomic. |
| F03.2 | Specify and implement an explicit migration/import path from records currently keyed by `applet_id`. | Existing applet namespaces stay private until an authorized mapping is accepted. IDs and provenance remain traceable. Duplicate-looking records are not merged. Re-running migration is safe; failure leaves legacy data usable. |
| F03.3 | Separate installation/view lifetime from resource lifetime. | Unpinning, closing or uninstalling an interface cannot cascade-delete a shared resource. Deletion, export, retention and orphaned-resource behavior are specified separately. |
| F03.4 | Add resource-change events and an outbox where needed. | Local state, receipt and publication intent commit consistently. Redelivery is safe. Documentation does not claim the outbox makes third-party writes atomic. |

Keep interaction state actor-and-session-scoped. The existing graph's active-flow pointer cannot become a workspace-global navigation pointer. Test independent navigation, drafts and selection when two actors or tabs use the same collection.

**Compatibility gate:** legacy V2 flows and supported host behavior remain readable/executable through an adapter or explicit migration. Resource architecture work must not insert models, storage or network access into the SDK hot path.

## F04 — Authorized operations and source authority

**Priority:** P0. **Depends on:** F03. **Outcome:** real operations over the first supported resource family.

| Ticket | Deliverable | Acceptance / evidence |
| --- | --- | --- |
| F04.1 | Register local commitment read/create/complete/reschedule handlers with preconditions and typed results. | Successful writes are read back. Stale edits conflict instead of overwriting. Two concurrent invocations and duplicate replay produce the documented outcome. |
| F04.2 | Bind one Google Calendar read adapter to source-qualified event references and freshness metadata. | Missing permissions, expired authorization, provider timeout, empty results and stale observations are distinguishable. Connector writes not implemented by this slice are unavailable. |
| F04.3 | Specify external mutation receipt and reconciliation behavior before adding external writes. | A potentially successful timed-out write becomes unknown outcome, not success or an automatic unsafe retry. Reconciliation references the original invocation. |

**Reuse:** existing Google authorization/adapters, version checks, host receipts and report logic where compatible. Do not infer readiness from an applet declaring a familiar capability name.

## F05 — `applet.md` source and compiled contract

**Priority:** P0 specification / P1 distribution. **Depends on:** F01; instance binding depends on F03–F04.

| Ticket | Deliverable | Acceptance / evidence |
| --- | --- | --- |
| F05.1 | Specify the Markdown package envelope, structured authoritative fields, references, dependency/version rules and bounded parsing. | Prose cannot grant permissions or bypass validators. Referenced files are bounded and resolved within an approved package boundary; unresolved imports fail explicitly. |
| F05.2 | Compile source to a validated immutable applet contract targeting supported V2 definitions and host bindings. | Registry metadata, operation requirements and interface references derive from the compiled contract. Unsupported capability/type requirements reject activation without partial changes. |
| F05.3 | Define contract, instance configuration and task-specific presentation revisions separately. | Personal view changes do not mutate the published contract. Behavior/schema changes require an explicit compatible revision, migration or fork. |

**Packaging gate:** simple applets may use one file; complex contracts may reference schemas/views/examples. Package source contains no credentials or live resource snapshot. No agent-generated executable code is introduced.

## F06 — Durable assistant executions and recovery

**Priority:** P0. **Depends on:** F04. **Outcome:** continuity across task steps and restart.

| Ticket | Deliverable | Acceptance / evidence |
| --- | --- | --- |
| F06.1 | Specify and persist execution/step states, dependencies, selected resource references, contract versions and minimal resume context. | Execution identity is independent of applet/screen identity. Restart resumes the documented state and does not duplicate completed local work. |
| F06.2 | Bind approvals and operation attempts to actor, scope, capability version, target, arguments digest, preconditions and expiry. | Material changes invalidate approval. Permission revocation is rechecked before protected retrieval and action execution. Changing screens cannot change a running operation's meaning. |
| F06.3 | Implement cancellation, waiting, failure and unknown-outcome handling for the bounded workflow. | Cancelling presentation does not pretend to undo an external effect. Partial completion and supported recovery are visible. Restoring a screen revision does not restore business records. |

**Durability gate:** restart, replay and delayed-result tests include original ownership and version correlation. Full input payloads do not leak into SDK graph action metadata.

## F07 — Scoped context and temporal knowledge

**Priority:** P0 for exact context / P1 for advanced retrieval. **Depends on:** F03; source refresh integrates F04.

| Ticket | Deliverable | Acceptance / evidence |
| --- | --- | --- |
| F07.1 | Implement exact task/resource resolution and relevant explicit relationships. | “Active” retrieval distinguishes installed, enabled, ready, in-use and session-visible. Context does not depend on automatically extracting known operational relationships. |
| F07.2 | Define context packets with source references, resource versions, observation/valid time, freshness, completeness and conflict state. | Missing connector data cannot appear as a complete empty result. Context refreshes changed dependencies and excludes expired or unauthorized values. |
| F07.3 | Introduce evidence-backed assertions and the selected temporal model only where the proof requires it. | Historical correction preserves what was recorded earlier without treating inference as authoritative. As-of queries do not restore revoked access. Deleting evidence invalidates dependent derived content according to policy. |
| F07.4 | Add optional lexical/vector candidates and bounded graph expansion only if F02 demonstrates benefit. | Evaluation includes lexical misses, similar entities, conflicting evidence, cross-scope traversal and poisoned/untrusted source instructions. Search returns data, not authorization or executable instructions. |

**Cache rule:** keys and invalidation include scope, relevant policy/access changes, source versions/readiness and temporal query parameters. No permission decision is treated as permanently valid because a task cached it.

## F08 — Today and Weekly Review personal-assistant proof

**Priority:** P0. **Depends on:** F05–F07 with only the bounded implementations needed.

| Ticket | Deliverable | Acceptance / evidence |
| --- | --- | --- |
| F08.1 | Render Today and Weekly Review over the same commitment resources plus authorized calendar reads. | Completing/rescheduling in one view changes the other through the same resource identity/version. Known operations and local routes request no model call. |
| F08.2 | Connect compact intent selection/composition to the existing compiler and SDK. | The agent selects only offered contracts/operations. Compatible layout changes preserve stable controls, unfinished input and execution references; incompatible changes are explicit. |
| F08.3 | Verify next-day resume and user-visible changes. | Reopening shows current state, identifies unavailable sources and recovers the correct unfinished execution without injecting all conversation history. |
| F08.4 | Measure useful-result and action outcomes. | Keep provider, retrieval, validation, layout, completed-render proxy and confirmed-action timings separate. Count failed attempts, retries and timeouts; report sample counts with percentiles. |

**Required resource-sharing proof before Gate C:** one resource, two applets, two actors with different permissions, concurrent edit, calendar reference, restart, access revocation and a contract upgrade. Build and verify these invariants through F03–F08. This is an architecture proof, not a general enterprise release; Gate B remains the earlier F02 storage decision.

**Gate C — personal usefulness:** representative ordinary prompts succeed with verified read-back and inspectable results. Collect correction/surprise behavior and repeated voluntary use. Define evaluation thresholds before collecting acceptance results. Under ten seconds is a tracked target, not an inferred guarantee from local rendering speed.

## F09 — Portable community contracts

**Priority:** P1. **Depends on:** F08 and packaging gate F05.

| Ticket | Deliverable | Acceptance / evidence |
| --- | --- | --- |
| F09.1 | Add inspect/publish/install/fork for approved declarative packages. | Publication includes intentionally selected source material only. A second user installs the same immutable contract against different private resources without author intervention. |
| F09.2 | Review contract upgrades and capability changes. | Existing instances pin a version/digest. New permissions require an explicit grant; migrations are reviewed and preserve existing execution bindings. |
| F09.3 | Define package trust and dependency policy. | Invalid dependencies, unsupported operations and untrusted executable material fail safely. Public discovery does not reveal private installation or usage metadata. |

**Gate D — transferability:** the second user's successful operation is confirmed independently. Sharing a contract does not imply collaborative data access.

## F10 — Shared workspace and enterprise acceptance

**Priority:** P1 isolation / P2 enterprise experience. **Depends on:** F08; approved distribution can integrate F09.

| Ticket | Deliverable | Acceptance / evidence |
| --- | --- | --- |
| F10.1 | Extend the tested scope model to shared installations, membership changes and bounded delegation. | Private memory stays private. Two authorized users can operate shared resources; an unauthorized user cannot infer protected records, relationships or summaries. |
| F10.2 | Define organization-approved contract versions and administrative ownership/retention boundaries. | Community updates cannot bypass organization policy. Ownership changes, member departure and resource retention have explicit behavior. |
| F10.3 | Run an organization pilot readiness review. | Durable authentication/session needs, connector credential custody, job coordination, backup/restore, monitoring, policy audit and denial/revocation tests have evidence before shared deployment. |

**Gate E — enterprise pilot:** scope and operational requirements are verified for the chosen deployment. A two-user test does not establish enterprise security, scale or compliance.

## Deliberately deferred

Universal ontology; automatic cross-source identity merging; arbitrary community code or SQL; unrestricted agent graph queries; embedding every event; permanent agents per applet; full event sourcing/bitemporality for every record; global corpus summarization on ordinary interactions; marketplace monetization/reputation; autonomous financial actions; generalized workflow-rule compilation; separate graph infrastructure without measured need; mobile and multi-region deployment.

## Evidence and release checklist

Each gate records the source revision, contracts/configuration, fixture versus live source, resource scopes, expected outcomes, actual outcomes, failures and limitations. Privacy-sensitive fixtures and credentials are not committed. Record performance on the intended browser/host/provider and distinguish mock plumbing from live model/task correctness. Maintain root README, workspace README, stack guide and engineering record when behavior/APIs/commands change. Run package consumer checks if public SDK exports or examples change; run relevant host/browser tests when those layers change.

## Immediate next work

The bounded local resource loop is implemented and tested. Use [the acceptance record](RESOURCE_ACCEPTANCE.md) to select follow-ups: real-account Google and deployed OIDC acceptance, live model latency/quality, public contract governance, organization deployment/secret/session policy and broader retrieval evaluation. Do not re-run completed architecture planning or claim those remaining gates closed from synthetic/local fixtures. Existing SDK and legacy studio behavior remain supported.
