# Flow development agent architecture

Reviewed 4–5 November 2026 against baseline `dc15ba6a2bb075e94bc44f1929b182950afa8972`. This is a development specification and implementation plan. It does not install agents, change runtime behavior, or establish production readiness.

## Decision

Use five focused development skills, one coordinating owner and independent acceptance. Keep the product as a modular host plus a model-neutral SDK; use deterministic code for identity, permission checks, known actions, validation, persistence and replay. Sol/Luna should implement bounded changes against explicit criteria, not negotiate business permissions or invent missing capabilities.

The five boundaries describe ownership, not five required model calls, services or repositories. A task usually needs one implementer and a relevant verification pass. Parallel development is useful only for independent files/contracts; dependent changes integrate sequentially. The existing fixed LangGraph workflow and one-call planner remain the runtime baseline.

## Council review

| Perspective | Finding | Decision and success boundary |
| --- | --- | --- |
| Product | The repository already supports local commitments, shared views, scoped data and resumable selected completion. More generated screens alone do not prove value. | First prove review → select → confirm completion → canonical read-back → reopen/resume. Success is a useful verified task outcome; a surface, model answer or checkpoint alone is insufficient. |
| Product design | The assistant exposes Agent, Execution, Interface mode and several continuation/history controls up front. Client-request cancellation copy can overstate what happened to durable work. | Keep commitments, one prompt and the contextual next action primary; disclose settings/history secondarily. Explain actual task state and give a concrete recovery action. Preserve keyboard access, drafts, selection and focus. |
| System architecture | The SDK, resource host, operation gateway and execution graph already form useful boundaries; several responsibilities share files. | Retain in-process interfaces and PostgreSQL transactions. Give each file one writer, integrate shared-contract changes together and extract a module only when a concrete change justifies it. |
| Agent systems | Small models need narrow assignments, relevant source and verifiable output, not an all-purpose super-prompt. Prompts cannot enforce authorization or deterministic reasoning. | Hydrate scoped context, use strict versioned handoffs, cap correction loops and test observable results. Deterministic host control surrounds probabilistic model proposals. |

Implementation evidence takes precedence over historical plans. In particular, earlier north-star notes describe storage/orchestration decisions that were subsequently implemented. Current boundaries are in [resource acceptance](../strategy/RESOURCE_ACCEPTANCE.md), [orchestration](AGENT_ORCHESTRATION.md), their source files and tests.

## Five independent ownership areas

| Skill | Responsibility and default source ownership | Boundary consumed / emitted |
| --- | --- | --- |
| [Flow UX Engine](../../skills/flow-ux-engine/SKILL.md) | `src/`; host `public/`; `resources/grammar.js`; `task-spec.js`; surface schema/patch/compiler files | Current component grammar, typed bindings, task states and receipts → validated presentation and interaction behavior |
| [Flow Task Orchestrator](../../skills/flow-task-orchestrator/SKILL.md) | `resources/orchestration.js`, `resources/assistant-agent.js`, `providers/openrouter.js`; assigned legacy planner files | Authorized objective and scoped context → bounded task lifecycle and validated proposal |
| [Flow Context and Memory Gateway](../../skills/flow-context-memory/SKILL.md) | `resources/store.js`, `resources/postgres.js`, `resources/storage.sql` | Authenticated scope, typed reads/commands → canonical records, bounded context, provenance and durable transactions |
| [Flow Operation Gateway](../../skills/flow-operation-gateway/SKILL.md) | `resources/contracts.js`, `resources/service.js`, assigned `server.js`, `google.js`, `oidc.js`; runtime resource schemas | Typed authorized intent → registered effect, receipt or explicit recovery requirement |
| [Flow Verification and Release Evidence](../../skills/flow-verification/SKILL.md) | Assigned tests, acceptance/benchmark scripts and sanitized evidence | Independent criteria and patch → reproducible acceptance findings and cost/quality evidence |

Host paths above are relative to `apps/fluid-workspace/`. The table routes work; each task must enumerate exact writable files. No agent owns an entire area by implication. Unlisted files route through the coordinator. Domain implementers can own focused regression tests when assigned; verification independently checks the outcome.

`store.js` currently contains both reads and operation transactions. The memory owner is its sole writer; the gateway owner specifies/reviews operation semantics. A capability addition may require gateway schemas, store implementation, orchestration and UI changes. Agree on the contract first, assign sequential file leases and integrate as one compatible change. Do not create duplicate storage or write paths to avoid coordination. Shared README/master documentation edits also need one assigned writer.

The existing [flow-interface skill](../../skills/flow-interface/SKILL.md) remains a runtime composition guide. The five new skills are development instructions and require no sibling skill to understand their task/result envelopes.

## Runtime contracts and scaling

```mermaid
flowchart LR
  UI[UX and grammar] -->|user intent| Task[Bounded task orchestrator]
  UI -->|known registered action| Ops[Operation gateway]
  Task -->|scoped context read| Data[Context and canonical store]
  Task -->|validated operation request| Ops
  Ops -->|transaction / read-back| Data
  Data -->|versions / coverage / receipt| Task
  Task -->|validated surface / task state| UI
  Verify[Independent verification] -.-> UI
  Verify -.-> Task
  Verify -.-> Ops
  Verify -.-> Data
```

Use existing contracts; the development handoff below is not a replacement wire protocol:

| Boundary | Authority | Consumption rule |
| --- | --- | --- |
| Screen grammar | `src/agent/schema.ts` and generated host grammar catalog | Discover required topics; validate exact bindings/actions and current scoped digest before activation. |
| Model proposal | `ASSISTANT_PLAN_SCHEMA` in `resources/assistant-agent.js` | Structural plus semantic validation; proposal validity does not execute an operation. |
| Task start/resume/cancel | `resources/service.js`, `resources/orchestration.js`, [HTTP guide](AGENT_ORCHESTRATION.md) | Server identity, persisted target, current grants and deadlines remain authoritative. |
| Resource/operation/pin | `resources/contracts.js` and the schemas in `docs/architecture/contracts/` | Exact identity/version/digest, registered implementation, target/version preconditions and current authorization. |
| Resource changes | `ResourceStore.command()` / `changes()` and `storage.sql` outbox | Current event is `{id, kind:"resource.changed", ref, version, invocation_id}`; state, receipt and outbox commit together. |
| Durable continuation | Separate LangGraph schema and host task records | Checkpoints contain minimal references/summaries, not canonical business records or authorization grants. |

For future asynchronous event consumers, deduplicate by event ID, use scoped resource versions to reject stale updates and reauthorize any read-back. A notification carries a reference, not private record contents or authority. The present `changes()` API uses a timestamp cursor: a production distributor must first add/test a composite `(created_at,event_id)` cursor so pagination cannot skip events sharing a timestamp. No general event bus or durable outbox delivery worker is implemented by these specs.

Scale the modular host only after measuring its bottleneck. Independent read workers can share canonical PostgreSQL storage; task execution needs per-task serialization and provider/tenant admission limits. Existing database advisory locks serialize the same task across processes, but the two-task admission limit is process-local. Adding replicas requires global bounded admission, connection-pool sizing and tests for duplicate delivery, lock-owner crash and recovery. Do not multiply local limits and call that a distributed scheduler.

Preserve atomic local state/receipt/outbox writes. External effects need adapter-specific invocation persistence, provider identities and reconciliation; an outbox does not create cross-system atomicity. Partition future queues/cache keys by authenticated tenant/workspace/actor as applicable and enforce fair capacity. Avoid a microservice split, new queue, graph database or vector store until an acceptance workload demonstrates the need.

## Context and memory lifecycle

| Layer | Include | Refresh / retention rule |
| --- | --- | --- |
| Development assignment | Objective, baseline, exact files, criteria, relevant symbols and budget | Coordinator pins a commit plus dirty-diff identity; rehydrate changed dependencies before edits/resume. |
| Development working context | One skill, applicable instructions, relevant code/tests and verified findings | No sibling transcript dump. Start with an 8,000-token input target including the skill; runner measures/enforces actual budgets. |
| Development continuation | Facts vs assumptions, decisions, next check and evidence references | Persist only assigned sanitized artifacts; discard obsolete scratch context. No credentials or user data. |
| Application task context | Current scope, installed capabilities, selected target/version and count/coverage metadata | Refresh on grants, scope, source, grammar or resource changes; page counts are not whole-collection totals. |
| Canonical memory | Typed resources, evidence, assertions and explicit relationships | Current authorization, provenance and temporal correction/invalidation remain store responsibilities. |
| Execution checkpoints | Minimum summaries, versions, proposal and receipt/run references | Current 30-minute expiry blocks continuation, but does not purge history. Retention, deletion and backup policy require separate implementation. |

A grammar digest identifies a contract snapshot; it does not authorize execution. Cached context cannot restore revoked access. Authentication, installation grants, capability checks and schema validation remain code-enforced. Agent/tool output and community content remain untrusted data. Skills themselves do not configure tools, sandbox processes, isolate working directories or enforce privacy.

## Sol/Luna assignment policy

Use model roles as configurable assignments, not hardcoded product dependencies. This is a proposed policy, not a benchmark result:

| Work | Starting assignment | Escalation trigger |
| --- | --- | --- |
| Known runtime navigation, validation, authorization, replay and persistence | Deterministic code; no model call | Missing capability becomes an explicit unsupported outcome. |
| Focused inventory, evidence extraction, documentation alignment, small localized patch with clear oracle | Luna | Missing context after one refresh, substantive ambiguity, failed criterion after the bounded correction, or cross-boundary implications. |
| Normal implementation, multi-file debugging and integration | Sol | Cross-cutting architecture uncertainty or repeated failure despite adequate context. |
| Authorization, migration, replay, retention and shared-contract changes | Sol implementer plus independent review | Coordinator revisits design/criteria; use a stronger model only if available, authorized and justified by the failure. |
| Final verification | Independent agent/run with the required capability | A failed criterion blocks readiness; changing the model does not change the criterion. |

Current session tools offer `gpt-6.1-sol` and `gpt-6-luna`; select an available account/client model explicitly when dispatching work. A SKILL.md does not select it. Do not copy these Codex model IDs into the app's OpenRouter configuration without checking that provider's exact catalog. No provider change, model purchase or saved default is made here.

Official OpenAI guidance distinguishes Sol's complex work from Luna's focused repeatable work; exact availability depends on the client/account. This policy applies that distinction to this repository rather than promising equivalent quality. [Model guidance](https://learn.chatgpt.com/docs/models). OpenAI also recommends adding specialists when boundaries justify them and using evaluations to decide whether multi-agent complexity is warranted. [Orchestration guidance](https://developers.openai.com/api/docs/guides/agents/orchestration), [evaluation guidance](https://developers.openai.com/api/docs/guides/evaluation-best-practices).

Default development budget is an initial attempt plus one correction and one context refresh. The assignment supplies actual limits. When exhausted, return the failure, completed independent work and next owner action; the coordinator may issue a revised assignment. Never silently loop or escalate cost. Runtime limits (30-second invocation, graph step cap, task expiry) remain separate from developer budgets.

Evaluate development models on equivalent bounded patches, with the same tests and independent acceptance. Compare acceptance rate, regressions, review minutes, repair/escalation rate, elapsed time and **total model/tool/review cost divided by accepted changes**, including failed attempts. If monetary review cost is unavailable, report tokens/spend and review minutes separately. No cost saving or Sol/Luna quality parity is established by this specification.

## Task and handoff protocol

Each standalone skill embeds the same strict Draft 2020-12 `DevelopmentTask` and `DevelopmentResult` schemas, with its own constant agent ID. They are development contracts, not SDK exports. Small envelope duplication keeps each file portable; the validator checks equality so changes cannot silently drift. Screen grammar and runtime schemas are not copied into these files.

The coordinator creates a task from the user request, assigns one owner per file, supplies relevant context and acceptance criteria, and dispatches to a configured model. Independent agents may read concurrently. Write-dependent tasks wait for their dependency and a refreshed baseline. They return structured results to the coordinator, which verifies actual diffs, evidence and cross-module integration before reporting success. A result's `requests` field requests work; it does not execute or authorize it.

Statuses:

- `ready`: assigned criteria passed; eligible for integration review, not deployment.
- `needs_context`: a named required input is missing or stale.
- `blocked`: a concrete environment/dependency failure or exhausted correction budget prevents acceptance.
- `out_of_scope`: required work belongs to a different owner or exceeds the assignment.

Do not map these development statuses onto the application's task states. Every non-ready result must include a blocking request. Every ready result must identify evidence for every assigned criterion, carry the same task/baseline and contain no blocking request. Evidence can be a reproducible artifact or precise static observation; the validator cannot determine whether it is truthful.

Example assignment for the first read-only review:

```json
{
  "schema_version": 1,
  "task_id": "ux-cancel-review-01",
  "objective": "Review cancellation copy against durable task semantics and propose exact acceptance behavior.",
  "repo_root": "/absolute/path/to/checkout",
  "baseline": "commit-sha-plus-dirty-diff-identity",
  "owned_paths": [],
  "acceptance": [{"id":"C1","description":"Explain client abort versus durable cancellation using current source evidence.","check":"Static review of cancellation handlers and task lifecycle"}],
  "context": [{"path":"apps/fluid-workspace/public/assistant.js","selector":"cancel handlers and planning catch","why":"Current user-visible behavior","revision":"supplied-baseline"}],
  "constraints": ["Read-only; no live account calls"],
  "dependencies": [],
  "budget": {"input_tokens":8000,"attempts":2,"context_refreshes":1}
}
```

Replace the root/baseline with the actual checkout; the example deliberately grants no write paths. For an implementation ticket, enumerate each production, test and documentation file needed. A tool failure should name a missing prerequisite, not ask the user to reauthorize work already within scope.

## Ordered implementation backlog

These are reviewable next assignments, not changes shipped by this specification:

| Order / owner | Deliverable | Acceptance before moving on |
| --- | --- | --- |
| 1 · UX + verification | Correct client-abort/durable-cancellation feedback in `public/assistant.js` | Aborting a request never asserts no effects without evidence; cancellation before/after a committed local completion reports the authoritative result; failed refresh preserves the receipt and draft. |
| 2 · UX | Simplify first-use controls and continuation | One primary prompt/action; settings and presentation history secondary; pending review shows persisted target and clear Confirm completion / Keep open controls; keyboard/focus/narrow-screen checks. |
| 3 · orchestration + memory + gateway | Close measured recovery/retention prerequisites | Existing restart/replay/revocation tests stay green; explicit retention/deletion policy implemented and verified before any purge claim; no new external effect until reconciliation exists. |
| 4 · verification + relevant owner | Run the supported live product slice and development model comparison | Real model/connector results labeled separately from fixtures; identical acceptance criteria, failures/retries included, actual latency/cost reported. |
| 5 · coordinator + verification | Shared-deployment readiness | Deployed identity/session/secret custody, backup/restore, retention and capacity evidence; only then broaden rollout or external writes. |

Do not build a new general agent planner or marketplace to bypass unresolved acceptance. Package scaffolding, schema changes, deployed identity and external-provider writes require their own concrete implementation tickets.

## Measures and release gates

North star: **verified useful tasks completed per weekly active user**. Track next-day successful continuation, source-app escape rate, correction rate and user intervention alongside it. No current adoption result is claimed.

Use the existing proposed supported-task gates: at least 95% correct usable surfaces within ten seconds, at least 95% end-to-end success, and at least 98% first-proposal structural/semantic acceptance. These remain targets. Count failed attempts, timeouts and retries in denominators. Permission, duplicate, stale-context, credential-disclosure and expiry cases must all pass their enumerated tests; that is not a proof covering every possible attack.

Start runtime evaluation with 20 supported tasks, five repetitions per configuration, and separate warm/cold, new/reused and degraded-source conditions. Report p50/p95, sample counts, failures, first useful surface, confirmed completion, human-decision wait, repairs and total cost per verified completion. Do not sum stage percentiles to infer an end-to-end p95. Mock graph overhead is not model latency or browser paint.

## Use and validate the skill pack

The skills are versioned in this repository. Explicitly supply the selected `skills/<name>/SKILL.md` and task packet to an agent. No global installation, automatic discovery, model binding or runtime registration is assumed. Copying a skill elsewhere preserves its envelope and instructions, but work still requires the target repository/context and appropriate tools.

Use Node.js supported by the workspace (20.12 or newer) and the existing host Ajv dependency; no new package is introduced:

```sh
npm --prefix apps/fluid-workspace ci
node scripts/check-agent-skills.mjs
```

To validate a saved task/result pair:

```sh
node scripts/check-agent-skills.mjs flow-ux-engine /tmp/flow-task.json /tmp/flow-result.json
```

The checker compiles the embedded schemas, checks envelope consistency and exercises negative handoffs (unknown fields/agents, failed or missing evidence, mismatched task/baseline, path escape, unowned artifacts and unavailable dependencies). Pair validation checks correlation, declared ownership, existing applied/evidence files and absent deleted files. A rename is an owned deletion plus an owned applied destination; actual diff review must confirm both. It **does not** execute result commands, inspect the actual diff, measure tokens, prove evidence truth, establish source freshness, launch agents or enforce filesystem isolation. The coordinating runner/reviewer still owns those duties.

Application checks remain conditional on the implementation: `npm test`; `npm run smoke:package` for exports/public examples; host tests; isolated `test:resources`; browser and live acceptance when relevant. Setup and coverage limits are documented in [resource implementation](RESOURCE_IMPLEMENTATION.md) and [orchestration](AGENT_ORCHESTRATION.md). This specification-only change does not require a production database or live credentials.
