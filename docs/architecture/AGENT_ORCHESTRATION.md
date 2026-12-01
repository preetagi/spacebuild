# Host agent orchestration

Updated 2 November 2026. The resource assistant now embeds LangGraph.js for bounded, resumable tasks. Our V2 grammar, Canvas renderer, interface flow history, canonical resource contracts and PostgreSQL operation gateway remain the application contracts.

The React Space Mango app builder is a separate LangGraph graph in `apps/fluid-workspace/resources/app-builder.js`. It uses the existing canonical `SurfaceProposal` schema and `compileSurfaceProposal`; it does not add a second component grammar or introduce generated code.

## Install and run

Use the locked host dependencies with `npm ci` inside `apps/fluid-workspace`, or run the existing root `npm run workspace` command. The workspace host adds exact dependencies `@langchain/langgraph` 1.6.0 and `@langchain/langgraph-checkpoint-postgres` 1.1.2. Their peer/transitive dependencies are in the host lockfile. No agent dependency enters the SDK package or browser imports. Langflow is not installed.

The host needs the same PostgreSQL connection described in [resource setup](RESOURCE_IMPLEMENTATION.md). On first task access, the official checkpointer creates its tables in a separate `<resource namespace>_agent` schema. The host database role needs schema/table creation privileges for setup; a production deployment should run migrations with its intended administrative/runtime roles. Application authorization is enforced in the host; this addition does not configure PostgreSQL RLS.

The app builder shares the host's `@langchain/langgraph` dependency but uses the app host's existing SQLite database, independent of the resource assistant's PostgreSQL checkpointer. It has no browser-supplied model, connector or key setting; the host resolves its OpenRouter key/model from environment configuration.

## Progressive app generation

`POST /api/agent/build` accepts `{ "prompt": "..." }` and streams SSE progress. The builder graph is `plan_blueprint → check_blueprint → build_screen → check_links`, with targeted edges to `repair_contract` or the failed screen. Blueprint planning receives the semantic schema without the full layout grammar. Each screen declares user-triggered `actions` and `entities`; outgoing route events must be assigned, all bindings need an assigned control, and every screen must be reachable from the first screen.

`check_blueprint` uses the canonical surface compiler with placeholder screens plus assignment/reachability checks. Invalid queries on CRUD, unknown capabilities, system-field declarations and route defects are repaired before any screen calls. No validator silently converts a malformed operation into a different operation.

`layout` defaults to `inherited`. The host composes standard collection, form, report and navigation blocks using `app-surface-defaults.js` and TaskSpec's shared field-widget policy. `custom` screens receive only their assigned actions, entity schemas, nearby routes, screen titles and relevant context. Exact `field.name` keys are used in columns and form controls. Each generated screen passes canonical compilation plus its action allowlist and required-create-input checks before publication. Failed screens receive the previous intent and precise errors, and are repaired immediately. Defaults that cannot compile fall back to focused agent composition.

A semantic repair keeps completed screen intents. After the repaired blueprint passes preflight, compatible screens are retained; only invalid or missing screens rebuild. Event outlines are separate from full checkpoints so publishing an outline cannot erase the saved entity/action contracts. The graph's explicit recursion allowance covers the supported 32 screens and bounded repairs.

`app_build_runs` stores actor/tenant-scoped SQLite checkpoints for seven days. `GET /api/agent/builds/latest` discovers the owner’s latest unexpired unfinished draft without relying on browser storage. Ready drafts are excluded from automatic unfinished-draft discovery; they remain reopenable from the My apps gallery, a retained browser recovery key, or `?draft=<id>`. The paged owner-scoped `GET /api/agent/builds` lists only metadata for gallery cards. `GET /api/agent/builds/:id` returns the caller's draft, model-stage metrics and screen sources; `POST /api/agent/builds/:id/resume` re-enters preflight. Old drafts without screen assignments are repaired through the same schema. Prompts remain in their row for recovery; remembered context, task context and credentials are omitted from graph snapshots. A ready proposal can activate idempotently after interruption before session creation. Coordination remains process-local; this is not a distributed build queue.

The builder sends no explicit `max_tokens`. Each screen intent is bounded to 8,192 characters, provider responses to 2 MiB, and each model stage to its deadline. Five repair rounds bound one invocation before pause/retry. `stage_metrics` reports character counts, call stage, duration and provider usage when present; these are not quality or latency claims. Preview actions are disabled until the full canonical surface validates. Inherited blocks supply controls, not undeclared temporal rules, business calculations or external permissions.

## Browser workflow

Open `/assistant` and choose an Execution mode:

- **Instant interface** uses the existing one-call planner and local action handlers.
- **Resumable review** reads the authorized commitment page and available personal calendar context, then proposes and activates a validated custom interface.
- **Review completion of selected** requires a selected commitment row. It prepares the interface, pauses, and shows the current selected title plus a confirmation control. Confirm completion executes the registered local completion operation. Keep open declines the write and publishes the read interface.

Choose an agent task from the Agent tasks list after reload to continue a paused or failed task. OpenRouter keys stay in tab/request memory. If a restart occurred before the model step completed, provide the live key again before retrying; model ID and connector selection are retained, credentials are not. A pending confirmation can resume without a new model call.

The new task path currently supports review and completion of one explicitly selected commitment. This is a fixed bounded execution graph with a model composition step, not an arbitrary tool-selection loop. Creation/rescheduling and ordinary navigation retain their existing registered handlers. Mock mode uses the existing deterministic composition fixture.

## Execution and ownership

```mermaid
flowchart LR
  Read[Authorized resource and calendar reads] --> Propose[Agent proposes our V2 surface]
  Propose --> Review[Pause for selected completion]
  Review --> Execute[Registered operation with stable request key]
  Execute --> Observe[Canonical read-back]
  Observe --> Publish[Validate and publish our flow checkpoint]
```

Review-only tasks pass through the write steps without mutation. At each executing node the host rechecks installation, current grants, expiry and cancellation. The interface is validated again before an approved write and before publication. Source capability changes cannot introduce unsupported bindings. Business writes still use the existing exact operation pin, expected resource version and receipt transaction.

LangGraph stores task IDs, count/coverage summaries, the selected resource version, validated interface proposal, decision, receipt identifiers and published run ID. Source records and calendar event contents are not serialized into its state. The model receives only host-selected count/coverage metadata in this first workflow, alongside the prompt and scoped grammar guide. The host task record retains the user objective, connector/model/timezone, selected target reference and lifecycle metadata. Raw form drafts and credentials are excluded.

The execution thread ID is derived from server identity, tenant, workspace, host namespace and task ID. Raw LangGraph checkpoints/configuration are not HTTP APIs. Every task lookup is actor/scope filtered and reauthorizes its collection. Each actor's provider context remains separate. Canonical resource state lives in the original resource schema; SDK flow definitions remain V2 data.

## HTTP contract

All routes inherit the assistant's authenticated identity, same-origin restrictions and selected workspace query parameters. Request bodies reject unknown fields. Caller-supplied scope IDs do not change identity.

| Route | Contract |
| --- | --- |
| `POST /api/assistant/tasks` | Start/replay `{prompt, kind, request_key, instance_id?, target_ref?, connector?, model?, apiKey?, time_zone?}`. `kind` is `review` or `complete`; only completion accepts/requires a target. |
| `GET /api/assistant/tasks` | Up to 25 currently accessible tasks in the selected workspace. |
| `GET /api/assistant/tasks/:id` | Current authorized task metadata, pending target and, only after success, a revalidated interface/run. |
| `POST /api/assistant/tasks/:id/resume` | `{approved?: boolean, apiKey?: string}`. A pending write decision requires the explicit boolean; omission only inspects an existing interrupt. A failed non-interrupted node resumes from its checkpoint. |
| `POST /api/assistant/tasks/:id/cancel` | `{}`. Stop further steps; any already committed effect remains visible through its receipt. |

Example review request:

```json
{
  "prompt": "Prepare a useful commitment review",
  "kind": "review",
  "request_key": "task_client_request_0001",
  "connector": "mock"
}
```

Responses wrap `{task}` or `{tasks}`. Status is `pending`, `running`, `waiting`, `completed`, `failed`, `cancelled`, `expired` or `unavailable`. A completed task supplies `plan`, `run` and `instance_id` using the assistant's existing activation contract. `summary`, `timings` and receipt metadata explain coverage and confirmed effects without exposing checkpoint internals.

## Recovery and limits

A stable start request key detects changed request content. A stable per-task operation key prevents duplicate completion when a process fails between the business commit and LangGraph checkpoint. A PostgreSQL advisory lock prevents simultaneous execution of the same task across host processes. A deterministic published run ID avoids creating another run on publication retry.

Cancellation and execution coordinate through a row lock in the operation transaction. If cancellation wins that gate, the write rolls back. If an operation already committed, cancellation does not undo it; receipt metadata still reports the confirmed effect. A stale target version rejects instead of silently applying the action to changed data.

Each invocation has a shared 30-second signal/deadline and a 16-step recursion limit. A host process admits at most two concurrent executing tasks per resource runtime; excess invocations receive `TASK_BUSY` for retry. This preserves database pool capacity while task advisory locks are held. The provider composition call retains its narrower existing deadline. Pending decisions/context expire after 30 minutes; expired tasks require a fresh request. Expiry blocks continuation but does not purge checkpoint/task history. Retention/compaction and production orchestration administration remain host deployment work. External-source reads are cancellable at the waiting boundary; an underlying read that ignores cancellation may finish in the background but cannot authorize a write.

This first workflow mutates only local commitments. Its transaction-backed replay guarantee does not establish exactly-once writes to external providers. Live Google/OIDC acceptance, broader multi-agent planning and live-model latency remain separate verification.

## Verification and benchmarks

Run:

```sh
npm --prefix apps/fluid-workspace run test:resources
FLUID_BROWSER_ENGINES=chromium,firefox,webkit npm --prefix apps/fluid-workspace run test:assistant:browser
npm --prefix apps/fluid-workspace run benchmark:orchestration
```

The resource runner provisions/cleans temporary PostgreSQL or accepts the existing isolated test configuration. Tests cover durable review, interrupt/restart, duplicate replay, simulated failure immediately after business commit, grant revocation, actor isolation, decline, cancellation, expiry, stale versions and checkpoint privacy. Browser acceptance covers pending completion, reload, confirmation, canonical read-back and activation through our Canvas runtime. Provider responses are deterministic or injected; these checks do not measure live-model reliability.

The benchmark compares direct composition with LangGraph review using the same mock connector, zero commitments and disconnected calendar. It reports the first request plus p50/p95 over 20 subsequent completed HTTP JSON responses, including validation and activation/checkpoint work. The graph additionally reads resource/source context and persists execution checkpoints. This is a host overhead comparison, not equal-work model inference or completed browser-render timing. Results go to `output/benchmarks/langgraph-orchestration.json`; live generation time is zero in this fixture. The ten-second goal remains a tracked live end-to-end target.

See [ADR 0003](decisions/0003-agent-orchestration.md) for the architectural decision and [agent grammar discovery](AGENT_GRAMMAR.md) for portable agent tools and skill instructions.


Recorded local evidence: direct composition p50 6.19 ms / p95 8.64 ms; LangGraph review p50 38.79 ms / p95 56.97 ms over 20 mock samples. First requests were 69.72 ms and 100.62 ms respectively. See [the measurement fixture](../strategy/evidence/2026-11-02-langgraph-overhead.json). The two paths perform different amounts of persistence/context work; no live-model or browser-render speed claim follows.
