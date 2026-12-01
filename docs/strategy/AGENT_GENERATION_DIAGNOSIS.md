# Agent generation failure: diagnosis and recovery architecture

31 October 2026. Source baseline: `4b70b7a`. This is a diagnosis and implementation plan, not an implemented architecture or a performance claim. It supplements the [north star](NORTH_STAR_AND_ARCHITECTURE.md) and [gap register](POC_GAP_REGISTER.md).

**Decision:** retain the Flow SDK, Canvas, Pretext, LayoutSans, immutable revisions, and host execution boundary. Change the generation boundary: ask the model for a small task specification using offered capabilities; compile repetitive interface wiring deterministically. First fix provider compatibility and observability so the next experiment produces an explanation as well as a result.

Implementation progress: R01–R06 are implemented and pushed. R07 adds a twenty-task contract benchmark and automated browser acceptance harness. One live Nemotron tools-mode request succeeded in 12.76 seconds; the ten-second target and live latency distribution remain unproven. See the recovery evidence below.

## What failed, and what the evidence establishes

The latest two browser submissions completed zero usable flows:

| Requested model | Observed result | Timing | What remains unknown |
| --- | --- | --- | --- |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | First attempt invalid; second attempt reached the shared deadline | First content 21,775 ms; generation 29,999 ms; total 30,014 ms | Original validation issues, resolved endpoint, token usage and finish reason were not retained |
| `openrouter/free` | One attempt ended with “no streamed content” | Generation 27,974 ms; total 27,986 ms | Resolved model, reasoning/token-limit behavior, and terminal provider details were not retained |

These are prior browser observations from this investigation, not a new statistically meaningful model benchmark. Content from the first request suggests authentication was accepted; it does not establish reliable generation. Neither request reached screen layout. The evidence locates these failures before the renderer; it does not establish Canvas correctness or superiority over DOM.

Fresh local probes used injected synthetic SSE responses and no credentials or provider calls. The [recorded results](evidence/2026-10-31-agent-diagnostics.json) show:

- A simple initial request sends 6,639 message characters plus 2,429 schema characters. These are characters, not tokenizer counts. It includes detailed Google instructions even with no Google capabilities connected.
- The deterministic four-screen fixture has seven routes, ten action bindings and a 3,501-character response. Arbitrary tasks can require more; this fixture does not measure live output tokens.
- An unclosed container produces only `Surface proposal could not be compiled into a valid flow.` The correction receives that same uninformative error.
- An invalid response followed by a simulated provider error loses the original issues in the returned result.
- A synthetic reasoning-only stream with `finish_reason: length` becomes `OpenRouter returned no streamed content.` This reproduces the error classification, **not the cause of the live free-router failure**.
- Provider/model identifiers, usage and finish reasons are discarded. A complete valid object with a `length` finish is accepted without recording that terminal condition. Complete valid data can be useful; silently losing the condition prevents diagnosis.

The existing SSE chunk-boundary regression also passed during this review. It tests happy-path assembly; it does not test provider compatibility or task completion.

## Root causes and architectural weaknesses

| Finding | Evidence | Consequence |
| --- | --- | --- |
| **P0: output mode is not negotiated** | `openRouterCall` sends `response_format: json_schema` without `provider.require_parameters`. On 31 October, the tested Nemotron endpoint advertises reasoning and tools but neither `response_format` nor `structured_outputs`. | We cannot assume the provider enforced the attached schema. Current metadata establishes a compatibility defect, but cannot retrospectively identify the exact live response defect. |
| **P0: two languages and several cross-references in one answer** | `SURFACE_PROPOSAL_SCHEMA` constrains each screen's `intent` only as a bounded string. Screens, entity fields, bindings and routes are generated separately. | Even an enforced JSON schema cannot guarantee valid embedded grammar or agreement between references. The model serves as planner, component author and linker in one completion. |
| **P0: correction discards useful information** | `compileSurfaceProposal` catches compilation errors generically; `proposeFlow` replaces earlier issues on provider failure. | The model cannot target a grammar error; the developer cannot distinguish the original defect from the retry failure. |
| **P0: full app generation blocks first usefulness** | The host consumes SSE internally and returns one JSON response only after complete validation. The browser then creates/activates the flow. | Transport streaming gives a timing measurement but no earlier usable interface. One invalid secondary screen rejects the entire proposal. |
| **P0: retry budget is poorly matched to work** | Up to two full generations share 30 seconds; another attempt is allowed with only 1 second left. | The observed 21.8-second first-content time already exceeds the product target. A full repair may have little chance to finish. Increasing the total deadline alone does not solve the target. |
| **P1: refinements replace collections from lossy context** | `compactCurrentSurface` limits routes to 32, entities to 8 and actions to 48; drops required/options/idField/filterFields/successScreen; truncates screen strings. Changed collections must be returned in full. | A seemingly valid edit can omit existing behavior or weaken a field contract. Whole-surface validation does not prove preservation of user intent. This is a source-level risk, not a reproduced live data-loss incident. |
| **P1: displayed reports can exceed executable capabilities** | `filterRows` provides case-insensitive substring matching. The `report` operation returns filtered rows. The benchmark asks for low-stock, overdue and monthly summaries. | A valid flow can still fail the business task. Typed comparisons, date windows and grouped aggregation need real host contracts; a chart title cannot supply them. |
| **P1: evaluation mostly checks valid artifacts** | The model benchmark measures proposal validity/time without browser actions or business assertions. The mock constructs a fixed known-valid flow. | Passing mock tests proves host plumbing, not natural-language task understanding, accurate reports or successful model generation. |

OpenRouter documents that unsupported parameters may be ignored unless `require_parameters` is enabled, and that structured-output enforcement varies by endpoint. Its SSE responses expose terminal and usage information that our adapter can retain. Sources: [endpoint metadata](https://openrouter.ai/api/v1/models/nvidia/nemotron-3-ultra-550b-a55b:free/endpoints), [provider routing](https://openrouter.ai/docs/guides/routing/provider-selection), [structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs), [streaming](https://openrouter.ai/docs/api_reference/streaming).

Relevant code: [provider and proposal pipeline](../../apps/fluid-workspace/agent.js), [surface compiler and semantic checks](../../apps/fluid-workspace/domain.js), [browser orchestration](../../apps/fluid-workspace/public/workspace.js), [host operations](../../apps/fluid-workspace/server.js), [grammar prompt](../../src/agent/prompt.ts), [model benchmark](../../apps/fluid-workspace/scripts/benchmark-models.js).

## Proposed architecture

```mermaid
flowchart TD
  U[User intent] --> H[Host session coordinator]
  H --> R[Known flow / task routing]
  R -->|known| C[Deterministic surface compiler]
  R -->|new or changed task| A[Capability-aware agent adapter]
  A --> P[Small typed task specification]
  P --> V[Policy and semantic validation]
  V --> C
  C --> F[Validated V2 FlowDocument / revision]
  F --> S[SDK: prepare, place, draw, input]
  S --> E[Typed action event]
  E --> X[Host execution contracts and receipts]
  X --> D[Authorized data and view-model projection]
  D --> S
  X --> M[Task checkpoint / scoped memory]
  M --> H
```

### 1. Keep the runtime small; put planning in the host

The SDK retains parsing, validation, flow resolution, layout, drawing, input projection and optional kits. It gets no provider configuration, model calls or app credentials. Provider adapters, task planning, applet lifecycle, storage, tools and orchestration belong in separate workspace modules. Split the large server/browser orchestration modules along these boundaries as behavior moves, without a wholesale rewrite.

The compiler should eventually be independently importable and provider-neutral. Prototype it in the host first. Keep V2 FlowDocument and compact grammar supported as the output target and advanced authoring interface. Do not force all agents to emit that low-level grammar directly.

### 2. Move repeated decisions into a deterministic compiler

Introduce a versioned `TaskSpec` containing resource references or new local entity definitions, requested operations, initial view, and optional report definitions. Existing resources reference host-offered capability IDs and schemas. A newly requested local tracker may define fields under the host's local-resource policy.

The model supplies task-specific choices: which fields, which operations, which filters, what the user needs first. The compiler generates stable component IDs, typed inputs, view-model paths, action bindings, result routes, loading/empty/error states, and local navigation from those choices. Forms and collection views use composable recipes with parameters. They are reusable interface behavior, not a library of prebuilt task-tracker or expense demo apps.

For unusual layouts, allow a bounded typed component tree or an advanced V2 screen proposal, with the same validation and policy. This keeps flexibility without putting every ordinary task through the most unconstrained route.

Generate prompts, output schemas, allowed capability IDs and validator references from one versioned registry. Keep semantic checks for relationships JSON Schema cannot express. Remove disconnected-provider instructions and conflicting prompt rules about whether actions must already be named or may be declared.

### 3. Treat generation as an explicit state machine

Use `queued → selecting → generating → validating → compiling → ready`, with explicit `needs-input`, `unsupported`, `failed`, and `cancelled` outcomes. In the first release, use one model call for a supported new task; do not introduce separate serial planner/designer/coder agents. Known actions and known routes make zero model calls.

Choose the smallest **complete usable unit**. For a new local tracker, it can contain a list and an editable creation form with deterministic local routes. Additional report/detail screens can be compiled immediately when specified or added as later atomic revisions. All routes in an activated revision must resolve; future destinations remain host-level pending intents until their screens and contracts exist.

Use a host operation ID, base revision, capability-registry version and generation sequence to discard stale work. Cancellation should propagate from the UI/request to provider fetch where supported. Background refinements must not overwrite newer edits or unsaved input. Preserve the last valid surface after failure.

### 4. Make provider capability and budgets explicit

Resolve a tested provider profile before generation: output mode, supported schema subset, reasoning controls, measured latency and model identity. With native schema mode, require compatible parameters and reject unsupported combinations before a long call. An optional tool-call mode needs its own tested adapter, argument validation and terminal handling. Tools support alone is not evidence of strict argument adherence. Unconstrained JSON mode can remain an explicitly labeled experimental path.

Record request/attempt IDs, requested and resolved model/provider, response mode, HTTP status, provider generation ID, finish reason, token usage, first transport event, first content, durations and structured validation issues. Do not retain credentials, raw reasoning or business payloads by default. Retain bounded redacted diagnostic payloads only through an explicit local debugging option.

Keep reasoning-enabled models on measured task profiles; configure reasoning only where supported. A blank response must distinguish refusal, tool-only response, output limit, provider error and interrupted stream when evidence allows. Preserve every attempt's issue history. Use path/code/location errors rather than generic exception text. Budget corrections using measured remaining work; do not launch a full replacement merely because one second remains. Permit at most one targeted correction within the interactive budget, then preserve state and give a specific recovery choice.

### 5. Use safe, local patches and real data contracts

Replace full-array patch replacement with keyed operations such as upsert/remove screen, route, field or action, bound to a base revision. Provide complete contracts for touched objects and an explicit manifest of omitted objects. Labels may be summarized; required fields, options, authorization and action semantics must remain exact. Schema removal/type changes still require the existing migration checks. Never repair user business meaning by guessing.

Add a bounded typed query contract for supported reports: comparisons, date ranges with timezone, sort, pagination, grouping and approved aggregates. Execute it in host code; do not execute model SQL. Seed acceptance data where substring matching would give the wrong answer. Do not promise arbitrary enterprise analytics before joins, policies and connector semantics exist.

Keep transient form values, durable app data, immutable flow definitions, task checkpoints, scoped memory and execution receipts separate. Successful writes require receipt/read-back evidence; a flow transition is insufficient. Model-selected capabilities remain subject to host authorization at execution time.

## Ten-second target and measurement

Define first usefulness as a validated interactive surface containing the necessary data and controls for the next meaningful task step. A spinner, a form unrelated to the request, or an inaccessible collection does not qualify. A valid empty collection is useful for a new local tracker; a requested external report needs its actual authorized data.

Proposed initial engineering allocation: 0.5 s routing/context, 6 s compact generation, 1 s required data, 0.5 s compile/validate/render, 2 s contingency. These are allocations, not observed percentiles. Independent authorized reads may overlap generation; dependent reads remain sequential. Record end-to-end p95 directly rather than adding stage percentiles.

A model whose first content arrives after 21 seconds cannot meet a 10-second cold-task target in that run, regardless of renderer optimization. Output reduction and measured provider selection come first. Track actual tokenizer usage; short character syntax does not establish fewer model tokens. Set empirical output targets after comparing current SurfaceProposal versus TaskSpec on identical tasks and providers.

Keep the PreDOM direction: prepare stable text/resources/component measurements once; reuse them across viewport layout and drawing; invalidate dependencies when data/theme/font/resource state changes. Prepared rendering improves the local path and repeat interaction. It cannot remove provider queueing or generation latency. Benchmark renderer work separately, with large data, mobile input, accessibility and both Worker/main-thread execution.

## Ordered implementation tickets

| Ticket / priority | Work and affected area | Acceptance before moving on |
| --- | --- | --- |
| R01 · P0 · G01/G10 | Provider profile/preflight, compatible routing and explicit output modes in `agent.js`; clear model selection errors | Unsupported schema endpoint is rejected before generation; selected mode/model/provider recorded; a known compatible endpoint completes a minimal contract probe |
| R02 · P0 · G03/G09 | Attempt diagnostics, typed compiler errors, terminal/usage parsing, abort propagation | Synthetic refusal, reasoning-only length, truncated stream, 429/502, invalid-then-timeout preserve distinct reasons and original issues; no raw key/payload logging |
| R03 · P0 · G01 | Registry-backed TaskSpec and deterministic compiler for local list/form/detail workflows | Natural prompts for unrelated schemas produce usable CRUD through the existing SDK; routes and field bindings are compiler-derived; no new provider dependency enters core |
| R04 · P0 · G09 | Complete initial unit, scoped generation lifecycle and remaining-budget repair policy | First usable unit works before optional refinements; stale/cancelled proposals cannot alter state; no unresolved active routes; known interactions make zero model requests |
| R05 · P1 · G01/G03 | Keyed revisions with exact touched contracts and omitted-object manifest | Editing one field/screen in a large flow preserves untouched routes, required/options rules and action parameters; conflicts and destructive edits rejected atomically |
| R06 · P1 · G05/G13 | Typed report operations and source/read-back semantics | Low-stock, overdue and monthly totals match seeded truth; unauthorized/unsupported operations are explicit; writes verified through receipts and source reads |
| R07 · P1 · G09/G10/G15 | Browser task evaluation and provider comparison | Report first-pass semantic success, eventual task completion, under-10-second useful-result rate, latency distributions, token/cost per completed task and zero-model-call local interactions |

Build the evaluation harness alongside R01/R02 so every later ticket is compared with the same baseline. R03 depends on those diagnostics; R04 depends on R03; R05 and R06 can follow without changing the SDK transport contract. Keep enterprise expansion and renderer micro-optimization behind this product proof.

Start with 20 ordinary prompts across trackers, edits and bounded reports, each with expected data/action outcomes; run at least five repetitions per provider profile and keep cold/reuse/refinement results separate. This is an initial comparison sample, not a statistically certified tail-latency SLA. Add held-out paraphrases, provider failures, action failures, cancellation, reload and permission changes. Proposed POC gates are ≥95% first-pass semantic correctness, ≥95% useful results within 10 seconds for the declared supported class, and no unauthorized effects or partial mutation in the negative suite. Report failures in the denominator, sample count and uncertainty. Wider arbitrary-app coverage remains a separate capability program.

## Immediate conclusion for the product

The central product hypothesis remains testable: a small agent decision can select and compose reliable interactive behavior, while local state and actions continue without model calls. The current weakest boundary is asking a loosely compatible model to author an entire mutually consistent application at once, then relying on an opaque full retry. Prove that boundary with compatible providers, a compiler and real task outcomes before increasing the component catalogue or claiming general application coverage.


## Recovery implementation evidence (2026-10-31)

Provider capability negotiation, structured failure evidence, bounded correction, TaskSpec compilation, cancellable generation, revision-bound keyed refinements and typed report queries are implemented in the workspace host. The SDK remains model-neutral. Browser-driven fixes refresh detail defaults on local routes, prevent successful report reads from requesting another model turn, re-enable chat after pinning, guard delayed resize after session removal, and keep Canvas dimensions responsive after runtime recreation.

The live smoke generated one resource and three screens on the first attempt using `nvidia/nemotron-3-ultra-550b-a55b:free`, named-tool mode: total 12,756.64 ms, provider 12,551.35 ms, validation 15.32 ms, preflight 188.73 ms. Usage: 1,968 prompt tokens, 348 completion tokens (146 reasoning tokens). This measures provider plus host compilation, not browser completion. A single request supplies no reliable p50/p95 or broad success rate. The twenty-task live suite is available but has not been run against the live provider in this recovery pass.

Sanitized evidence is stored alongside this document. Browser results use synthetic provider output, temporary SQLite hosts and real browser engines; their fast timings are local pipeline measurements, not model latency. Native OS IME, installed Safari, real Google authorization and enterprise OIDC deployment remain separate acceptance work.

## Central app creation and bounded check-ins (2026-11-06)

TaskSpec local fields support validated numeric bounds and increments; its compiler emits a native slider for bounded numbers and a native date input for dates. The host enforces range and step constraints on create and update, while the report compiler can group a dated measure by month and compute averages. The root studio keeps TaskSpec for compact compiled-task requests. The central `/assistant` app builder uses the complete V2 surface grammar for initial generation and the revision-bound patch path for later changes. The local demo remains a fixed plumbing fixture and declines custom app requests.

The generic check-in fixture exercises bounded input, typed CRUD/read-back, and monthly reporting with a synthetic proposal. The browser harness separately verifies that `/assistant` sends the V2 grammar to the agent, renders a synthetic `SurfaceProposal`, persists records, and resumes the conversation when the app is saved and reopened. These tests validate compiler and host behavior, not live-model interpretation quality. **Generation direction updated 6 November 2026:** exposing the full screen grammar expands interface composition, not backend authority; new data services and actions still require host implementations and allowlist entries.

Final verification: 33 workspace tests and 39 SDK tests passed; package and TypeScript consumer checks passed. All six synthetic browser configurations passed (Chromium, Firefox, WebKit × Worker/main-thread). Browser automation waits for completed screen activation before entering fields. Evidence: `evidence/2026-10-31-browser-recovery.json` and `evidence/2026-10-31-live-recovery-smoke.json`.
