# Fluid Workspace: north star and proposed architecture

Latest planning baseline: the [resource-centric decision pack](../architecture/FLOW_RESOURCE_ARCHITECTURE.md) and [F00–F10 epic backlog](FLOW_RESOURCE_EPICS.md) refine this direction into an adaptive personal assistant over shared typed resources, with portable applet contracts and future multiuser boundaries. The decision pack now also defines a product-level contract for generated apps: infer sensible defaults, clarify only material gaps, and validate workflows, persistence, recovery and refinement instead of treating valid grammar as product success. Those proposals are not implemented features; database selection remains open. Retain this document as the earlier strategy context.

31 October update: read the [generation failure diagnosis and recovery architecture](AGENT_GENERATION_DIAGNOSIS.md) alongside this original plan. It adds current provider-compatibility evidence and prioritizes a small typed task specification with deterministic compilation into the existing SDK. The original observations below remain historical evidence, not the latest live-generation result.

Prepared 30 October 2026 for investment discussion. This is a proposed product and engineering direction. Current implementation evidence and unresolved issues are recorded in [the POC gap register](POC_GAP_REGISTER.md); the pitch sequence is in [the presentation outline](INVESTOR_PRESENTATION_OUTLINE.md). Targets below are acceptance criteria to establish, not achieved performance claims.

**North star:** A personal workspace that remembers what the user is trying to achieve, brings up the interface needed for the next step, and carries out authorized work across connected applications. Supported everyday tasks should reach a useful, actionable state within ten seconds, and remain usable when the user returns tomorrow.

The user described three product pillars and a market direction. The pillars are fluid interfaces, fast actions, and memory with enforceable contracts. Personal productivity is the first market; enterprise workflows extend the same architecture with organizational identity, permissions, audit, and deployment controls.

## 1. The experience we are building

A user says, “Help me finish my priority work this week.” The workspace reads authorized task and calendar data, remembers approved scheduling preferences, and presents an editable work plan. The user adjusts priorities and approves calendar changes. The host executes those changes, shows receipts linked to the source applications, and preserves enough context to resume tomorrow.

When the goal changes, the workspace reuses or revises its interface. Useful sessions can be pinned as applets. A simple action such as marking a task complete should execute through its registered contract without generating another interface or calling a model. A request for ten applets should create independent, scoped sessions and prioritize the active one; it should not require generating ten complete applications before anything becomes usable.

The experience must distinguish facts retrieved from applications, agent suggestions, user decisions, and confirmed writes. A completed animation or navigation event is not evidence that an external action succeeded.

| Pillar | Product behavior | Proposed proof metric |
| --- | --- | --- |
| Fluid interface | The active task determines the controls, data, and local navigation; layouts can be reused and revised | Supported task completion rate; proportion completed without a return to the source app; first useful interface latency |
| Fast actions | Known interactions run locally or invoke a typed tool directly; slow work reports actual progress | Local interaction p95; connector-confirmed completion latency; duplicate-write count; model calls per completed task |
| Memory and contracts | Goals, preferences, flow history, application references, and action receipts remain coherent across sessions | Correct next-day continuation; freshness and permission checks; user correction rate; no cross-scope retrieval |

The proposed north-star product metric is **verified useful tasks completed per weekly active user**. A task counts once when its stated outcome is met, the relevant application receipt or read result is available, and the user can inspect it. Track time saved using observed native-app baselines and sampled user confirmation. Applets generated and tokens consumed are diagnostic measures, not the primary outcome.

## 2. Initial market and investment thesis

Start with busy independent professionals and small teams coordinating tasks and calendars. Select one calendar provider and one task provider with official APIs after checking target-user demand, scopes, rate limits, and write semantics. The first workflow is planning a week and completing follow-ups; the related team workflow is an interactive delivery-status brief using the same authorized sources. CRM, finance, shopping, and arbitrary website automation expand the scope later.

This is a focus recommendation, not evidence of customer demand. Validate it through observed workflows, repeat use, willingness to connect accounts, and willingness to pay. Do not assume that personal adoption automatically creates enterprise sales.

Perplexity Computer already describes multi-step execution across connected tools and recurring workflows. Meta describes Muse as a personal agent that acts across applications and remembers context. Action execution and memory therefore cannot be presented as exclusive differentiators. These are vendors' published descriptions, not comparative performance measurements. [Perplexity Computer](https://www.perplexity.ai/hub/academy/what-is-perplexity-computer), [Meta Muse](https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/)

Our differentiation hypothesis is that **persistent, reusable task interfaces with explicit execution contracts make repeated everyday work faster, easier to inspect, and easier to correct**. The hypothesis must be tested against existing assistants and native workflows. The defensible asset, if the product succeeds, would be proven workflow contracts, reliable integration behavior, reusable interface compositions, and retained user trust. Canvas and a proprietary syntax alone offer little defensibility.

Use a personal subscription with bounded usage as an initial pricing hypothesis. For enterprise, evaluate per-seat or team pricing plus connector, administration, and deployment requirements. Instrument model cost, tool cost, retries, storage, support effort, and cost per verified completed task before proposing pricing or margins. No market size, revenue, or margin is established by this prototype.

## 3. Product boundaries and architecture

Keep the SDK embeddable and the workspace application separate. The SDK renders and manages interface definitions. Host services own identity, credentials, memory retrieval, tool execution, synchronization, and agent choice.

```mermaid
flowchart TB
  User[User goal or direct interaction] --> Workspace[Workspace app: command bar, Canvas, applet library, receipts]
  Workspace --> Host[Host coordinator: task routing and session ownership]
  Host --> Context[Scoped context and memory retrieval]
  Host --> Catalog[Capability and reusable flow catalog]
  Host --> Agent[Optional agent adapter: compact proposal or patch]
  Agent --> Validate[Contract validator and policy checks]
  Catalog --> Validate
  Validate --> SDK[SDK: flow revision, bindings, prepared layout, Canvas and DOM bridge]
  SDK --> Workspace
  Workspace --> Executor[Host action executor]
  Executor --> Policy[Identity, permissions, approval and version checks]
  Policy --> Connectors[Typed connector adapters]
  Connectors --> Apps[Calendar, task system, other connected apps]
  Apps --> Results[Validated results, receipts and source versions]
  Results --> SDK
  Results --> Memory[Host memory, task ledger and expiring results]
  Memory --> Context
```

For the POC, these host services can be modules in one server with a durable store and background worker. Separate processes and microservices are not necessary to prove the product. The local SQLite proof can remain; replace synchronous CLI subprocess access with a maintained database driver when implementing the next host iteration. Introduce a tenant-aware server database and durable job execution before a shared enterprise pilot.

| Boundary | Owns | Must not become responsible for |
| --- | --- | --- |
| Shared contracts package | Versioned schemas, capability IDs, binding definitions, event and result envelopes | Credentials, network calls, model-provider dependencies |
| Interface SDK | Parsing, validation, typed view binding, prepared text and component geometry, Canvas rendering, semantic/input projection | Application API execution or deciding user permissions |
| Flow SDK | Portable screen definitions, routes, immutable revisions, local navigation, graph/storage ports | Personal-memory relevance or business records |
| Optional kits | Actual measurement, drawing, interaction and accessibility implementations | Eager inclusion of every component in the core |
| Workspace host | Session ownership, task routing, scoped memory, policy, action ledger, connectors and provider selection | Trusting an agent proposal as authorization |
| Workspace app | User intent, editable surfaces, progress, approval, receipts, memory controls, pin/reopen | Storing provider credentials in flow documents |
| Optional protocol adapters | Translate supported AG-UI/A2UI/MCP interactions into internal contracts | Forcing protocol or orchestration dependencies into the SDK |

CopilotKit can supply agent communication, tools, and streaming through an optional host integration. It also supports declarative A2UI surfaces, so interoperability deserves evaluation before extending our own protocol. MCP provides capability discovery and invocation; the host still decides which discovered capabilities a user may execute. [CopilotKit architecture](https://docs.copilotkit.ai/concepts/architecture), [A2UI](https://docs.copilotkit.ai/generative-ui/a2ui), [MCP architecture](https://modelcontextprotocol.io/docs/learn/architecture)

## 4. Contract-driven generation and execution

The current live connector asks the model for a complete persisted FlowDocument and receives an opaque intent string inside JSON. The next architecture should reduce what the model must invent. Preserve V2 FlowDocument as storage/interchange; use a smaller agent proposal compiled by the host into that document.

| Contract | Required information | Authority |
| --- | --- | --- |
| CapabilityDefinition | Stable ID/version; input/output schemas; read/write effect; resource scope; result events; timeout, retry and idempotency semantics | Registered by trusted host integration code |
| SurfaceProposal | Create/reuse/patch choice; offered capability IDs; initial screen or supported composition; typed data bindings; requested navigation | Proposed by agent, accepted by host |
| DataBinding | Source/result reference; schema path and expected type; row identity; loading/empty/error states; freshness/version | Checked against host schemas before activation |
| ActionRequest | Invocation ID; session, flow and revision; capability/version; explicit input mapping; resource version; idempotency key | Constructed from user interaction, checked by server |
| ActionReceipt | Same invocation ID; status; provider operation/reference; validated output references; source version and timestamps; retry/reconcile information | Issued by host from execution evidence |
| MemoryRecord | Owner/scope; kind; provenance; confidence or verification state; observed time; expiry/refresh rule; edit/delete policy | Managed by host and user controls |

Agents may select from offered capabilities. They cannot create new connector permissions by adding a familiar action name. New local collections can be user-authorized within a bounded schema-creation capability. External application schemas and permissions are registered host facts.

The host generates revision IDs, parent links, branch pointers, timestamps, and boilerplate. It checks that each binding path and row action resolves to a declared type. It validates the full proposed update before committing an immutable revision. Unknown bindings fail with an actionable error instead of displaying an empty list. Stable component IDs preserve focus, transient field values, and selected records across compatible updates.

Use one authoritative component contract to generate the prompt description, schema, parser/validator rules, docs, and kit registration. Today the component manifest is a useful start, but an intent string's custom JSON Schema metadata does not make the grammar itself schema-constrained. Evaluate structured component objects compiled into the compact internal grammar against directly constrained text generation. Choose using token counts and successful-task latency, including retries.

Action state should be explicit:

```mermaid
stateDiagram-v2
  [*] --> Requested
  Requested --> Rejected: schema or permission failure
  Requested --> AwaitingApproval: host policy requires review
  Requested --> Queued: already authorized
  AwaitingApproval --> Queued: valid approval
  AwaitingApproval --> Cancelled: declined or expired
  Queued --> Running
  Running --> Succeeded: confirmed result
  Running --> Failed: confirmed failure
  Running --> UnknownOutcome: timeout after possible write
  UnknownOutcome --> Succeeded: reconciliation confirms write
  UnknownOutcome --> Failed: reconciliation confirms no write
```

Pure navigation remains local and immediate. A write button first shows a pending state and runs the host tool. A named success event drives the success route only after a receipt; a failure event preserves the editable form. Source version checks prevent stale overwrites. Approvals bind to the action, resource, payload digest, user, and expiry; meaningful changes invalidate them.

Use invocation IDs for result correlation and capture the initiating session/revision before any await. Retry writes only where adapter semantics support it. A durable ledger, idempotency keys, and reconciliation can prevent many duplicate effects; they do not establish universal exactly-once behavior across third-party APIs. For multi-step writes, record partial completion and offer supported compensation or a clear recovery path.

## 5. Memory and state that survive tomorrow

The existing flow graph is a useful interaction history. It does not yet provide personal memory, goal tracking, or connected-app synchronization. Use distinct stores and lifetimes rather than appending all conversation and application data to a single prompt.

| State class | Example | Lifecycle |
| --- | --- | --- |
| Transient UI state | Unsaved form fields, focus, selection | Session memory by default; never keyboard-capture into the runtime graph |
| Flow definitions | Screens, typed bindings, routes, immutable revisions | Durable when pinned or checkpointed according to session policy |
| Task/session context | Goal, current step, pending work, source references | Host checkpoint; explicit task completion and resume semantics |
| Personal preferences | Working hours, preferred report format | User-visible, editable and forgettable; scope and provenance attached |
| Application data references | Task ID, calendar event ID, record version | Source app remains authoritative; fetch/refresh under current permissions |
| Execution receipts | Which action ran, status, provider reference | Durable metadata under retention policy; no raw input payload in flow action nodes |
| Temporary outputs | Query result or report fragment | Expiry checked at every read; background purge leaves value-free tombstones |

Start with structured records and filtered indexes. Add semantic retrieval only when evaluations show better relevant recall than typed lookup. Retrieval must filter by owner, workspace, current access, expiry, source version, and relevance before building a bounded model context. Memory is evidence and preference; it never grants permissions. A user can inspect, correct, forget, or disconnect a source, with derived summaries and caches invalidated as appropriate.

A returned business record may repeat text the user entered. The current graph stores host outputs, so “no keyboard values in action nodes” does not mean “no personal data in outputs.” The future host must classify/redact outputs or store references. If an asynchronous job needs durable execution arguments, store the minimum encrypted job payload separately from the flow graph, with explicit retention and access rules.

For enterprise, establish separate personal and organizational memory scopes. Add identity, tenant isolation, resource-level authorization, permission changes, administrator controls, audit export, retention/deletion policy, secret storage, and concurrency handling before deployment. A company assistant must not learn from one employee's restricted record and expose the summary to another. Revalidate access when retrieving memory and immediately before executing a tool.

## 6. A credible ten-second target

Define **time to first useful interface** from submission to a validated, interactive surface with enough authorized data to perform the next meaningful step. A spinner, empty shell, or unvalidated partial screen does not qualify. Report separately whether the data is fresh or an explicitly labeled cached snapshot.

| Task class | Proposed target | Completion definition |
| --- | --- | --- |
| Known local navigation | p95 ≤ 200 ms | Correct screen and controls ready; no model call |
| Known tool action | Immediate pending feedback ≤ 200 ms | Final completion measured separately from feedback, using the provider receipt |
| Supported new everyday task | First useful interface p95 ≤ 10 s | Valid bindings, necessary data, working controls and visible source/freshness |
| Small external write | Track p50/p95 per connector; aim under 10 s where supported | Confirmed write or actionable failure; human approval time reported separately |
| Complex research/report/multi-app job | Useful work surface within 10 s where feasible | Full result has its own measured duration; progress and partial results are labeled |

The last live session observed one accepted generation request at roughly 32.8 seconds after an earlier failed request and a manually more explicit prompt. It does not establish unassisted task success, a p95, or total time from the first natural-language attempt. Small render figures observed after navigation are not an end-to-end browser paint benchmark. The current latency panel needs stronger measurement before investor claims.

An illustrative engineering budget for a supported new task is 1 s for routing and scoped context, up to 5 s for a compact model decision and independent reads, 0.5 s for validation/commit/layout/frame readiness, 1 s for transport and coordination, and 2.5 s of contingency. This is a planning allocation. Actual end-to-end percentiles must be measured; stage percentiles cannot simply be added to prove an SLA.

Where dependency order permits:

`T_useful = T_route/context + max(T_compact_plan, T_authorized_prefetch) + T_validate/commit/render + T_transport`

If a read depends on the plan, it is sequential and belongs on the critical path. Parallel prefetch is restricted to already authorized reads; never speculatively perform writes.

Implement latency work in this order:

1. **Reuse before generating.** Match the request to an offered saved flow or verified interaction pattern. Refresh its data and permissions. Explicit clicks on known actions bypass the model.
2. **Generate less.** Ask for capability references, field bindings and a small initial surface or delta. Build persisted revision scaffolding in deterministic host code. Send only the active task summary, relevant contracts and references, not all flow history.
3. **Constrain output properly.** Provide a complete schema and registry-derived choices. Use native structured output when supported, followed by semantic validation. OpenRouter documents `json_schema` and capability-aware routing; `json_object` alone is not schema enforcement. [Structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs)
4. **Select the model/provider using measured task results.** Evaluate speed, schema adherence, semantic correctness and cost together. Do not turn a free-model queue into the product SLA. Provider latency preferences can help selection, but do not guarantee application completion. [Provider routing](https://openrouter.ai/docs/guides/routing/provider-selection)
5. **Expose complete units progressively.** Commit a validated initial screen with its dependencies and contracts; add later screens as atomic revisions. Keep advertised destinations disabled or show an honest pending state until available. Parsing partial tokens is not permission to render a partial action contract.
6. **Bound retries and background work.** Apply deterministic repairs only for host-owned scaffolding. A model correction gets a remaining deadline and an explicit failure outcome. Keep a last valid surface usable; never execute a guessed action to meet the clock.
7. **Optimize the measured renderer bottlenecks.** Reuse prepared text, intrinsic measurements and frames; avoid full rebinding of unchanged collections; virtualize large collections; use Workers when transfer overhead and frame size justify them.

An illustrative model budget explains the priority: at a hypothetical 100 output tokens/s, producing 300 tokens consumes about 3 s before other costs, while 3,000 consumes about 30 s. This is arithmetic, not a measurement of the tested model. The brief goal is low successful-task latency, not a “couple of tokens” promise for arbitrary new applications.

## 7. SDK improvements and the PreDOM direction

Preserve the preparation/placement/drawing separation. Each supported component should expose intrinsic measurements, resource dimensions, prepared text, draw behavior, hit targets and semantic projection. Viewport changes should reuse prepared content; data changes should invalidate only dependent measurements and frames. This extends the useful Pretext principle without implementing an unrestricted CSS engine.

The SDK needs typed binding schemas, stable component/row identities, result-driven route conventions, real optional kit implementations, and a compact agent-proposal compiler. Add an accessible collection-selection contract so CRUD does not depend on users typing opaque IDs. Keep specialized controls in registered extensions and expose the supported capability set to the agent.

Treat Canvas as the current rendering choice and a benchmarkable hypothesis. Complex input, selection, screen readers, mobile keyboards, zoom, and international text require browser-level proof. Keep the internal component/frame contract independent enough to permit another renderer later if a requirement warrants it. Do not claim Canvas always beats DOM layout or that Pretext makes every application operation faster.

Measure shipping bundles with their external dependencies and actual optional imports. The current smoke script concatenates local emitted JavaScript and estimates compression; it is not a complete minified application bundle measurement. Fix architecture before using kit entrypoint bytes as a weight claim.

## 8. POC milestones and acceptance gates

These stages are ordered by dependency. Calendar estimates require a named team and capacity; they are not promised here.

| Stage | Deliverable | Exit evidence |
| --- | --- | --- |
| A: trustworthy local flow | Close P0 contract, binding, execution, session and timing gaps | Natural prompt → usable CRUD → visible saved data; malformed proposals rejected atomically; failed writes preserve edits; no duplicate local writes |
| B: constrained fast generation | Minimal proposals, flow reuse, measured model routing and atomic screen streaming | Defined supported task suite meets latency/reliability gates with retries included |
| C: real personal workspace | Calendar and task connectors, current permissions, explicit receipts, resumable tasks and editable memory | Real source read/write/read-back; disconnect behavior; reopen tomorrow and continue correctly |
| D: enterprise design-partner proof | Team delivery brief on the same contracts; separate user/org scopes and shared state rules | Permission-filtered report, denied unauthorized write, conflict recovery, audited successful action |
| E: investment demonstration | Repeatable live demo, benchmark report, architecture and evidence appendix | Claims map to measured results; remaining gaps and costs disclosed |

The investor demo should show one coherent journey: request a weekly plan; use the generated controls; approve a bounded change; inspect the connector receipt; revise the interface; reopen the pinned flow; demonstrate remembered preferences and refreshed data; then show the same contract model producing a team report. Include a rejected bad binding and a connector failure to prove recovery. Mock mode is labeled and used for CI and rehearsal; the live proof uses real connected test accounts and does not manually insert a complete interface into the prompt.

Suggested evaluation set: 20 supported tasks spanning list/form/detail/report/composition, each repeated five times per candidate configuration. Separate warm and cold starts, fresh and cached data, new and reused flows, normal and degraded connectors. Compare a native workflow, a CopilotKit/A2UI implementation, and this runtime with equivalent capabilities, model settings and task data. Run separate renderer-only comparisons with identical prepared task data. One hundred trials per configuration gives an initial distribution, not a universal production SLA.

Proposed POC gates: at least 95% of supported trials reach a usable correct surface within ten seconds; at least 95% end-to-end task success; at least 98% first-response structural/semantic acceptance on the supported suite; all enumerated permission, malformed-input, duplicate-submission and expiry tests pass. These are targets. Count timeouts, failed proposals and retries in denominators. Publish tail samples, sample counts, repair rates, output tokens, model/tool costs, provider/device/network conditions, and user intervention.

Measure external actions separately through confirmed receipts and read-back. Record browser frame readiness consistently and validate it with traces and screenshots; a single animation-frame callback does not certify that pixels have been presented. Track keyboard/IME and accessibility checks in Chrome, Firefox and Safari before describing browser support as established.

## 9. Build, adopt, and defer

Build the task-surface lifecycle, typed binding compiler, action/result contract integration, reusable flow catalog, context selection, and user-facing memory controls. Continue using Pretext and LayoutSans for their existing responsibilities.

Adopt maintained identity, database, secret-management, connector and job-execution components when deployment requirements are known. Evaluate CopilotKit/AG-UI for agent communication and A2UI/MCP adapters for interoperability. Keep them optional at the SDK boundary. Running a model-neutral SDK does not require inventing a new model serving or orchestration platform.

Defer universal app coverage, arbitrary generated code/SQL, autonomous purchases, a large multi-agent planner, a graph database, full desktop automation, and enterprise compliance claims until the bounded workflow proves value. Read-only research with provenance can be added to the same workspace; broad search quality and model intelligence remain external dependencies.

The investment case should fund measurable transitions: reliable contracts, a fast supported task set, two working integrations, retained personal use, and a permission-safe team pilot. Any superiority claim over Perplexity, Muse or CopilotKit requires comparable evidence beyond the current prototype.
