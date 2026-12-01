# Space Mango architecture: build the difference

Reviewed 7 November 2026. This is the current build/adopt/defer map for the product. It supersedes older plans that treated the legacy `/assistant` page as the primary client or assumed Canvas would be the final generated-app renderer.

See [module boundaries](SPACE_MANGO_MODULE_BOUNDARIES.md) for ownership, contracts, data authority, and deployment boundaries.

## Product boundary

Space Mango turns a plain-language goal into a useful, editable app, keeps the app with its task conversation, and lets the user resume and refine it. A person can later share that specific task with others. The first screen stays centered on one prompt; details appear only when the task needs them.

Success means the app represents the requested outcomes, its workflows work on persisted data, it can be reopened and refined, and every action goes through the host's authorized operation boundary. A valid JSON response or attractive screen is not success.

The product's differentiator is the **intent-to-working-app contract**: understand a broad request, preserve every required outcome, ask only for decisions that affect correctness, compose a suitable app from reusable capabilities, and verify the result. Build that behavior. Adopt commodity UI, identity, database, model-transport, and graph primitives when they pass our fit and safety gates.

## Architecture decisions

1. **One modular product, not a fleet of microservices or runtime agents.** Keep the client and host in this repository and deploy the host as a modular monolith. Graphiti gets one isolated Python adapter boundary because it is a separate runtime and graph backend; do not split the rest of the product into services without a concrete need.
2. **One canonical semantic app contract.** The model describes outcomes, data, relationships, workflows, constraints, and unresolved decisions. A trusted host compiler checks it and maps it to a catalog-backed UI. Do not keep `TaskSpec` and `SurfaceProposal` as two peer generation products indefinitely.
3. **Separate app meaning from app presentation.** `AppSpec` describes what the app must do. One selected, versioned surface contract describes how its screens are composed from approved components. Flow V2 and A2UI are candidates for the latter, not competing sources of app meaning.
4. **No generated executable app code.** Model output stays declarative. Rendering, storage, and actions are owned by trusted components and the host operation registry; models cannot author SQL, JavaScript, permission grants, or arbitrary tool calls.
5. **Task-scoped context by default.** A request receives the current task, its active app revision, registered capabilities, relevant curated project principles when the optional memory service is ready, and only separately selected personal memory. It does not receive unrelated app data or all prior conversations by default.
6. **One source of truth per fact.** Relational storage owns app specifications, business records, identity, membership, messages, and operation receipts. Graphiti is required for the planned cross-task context module, but its graph is derived context and never authority for access or business records.

## Complete capability map

| Block | Current project evidence | Decision | Space Mango builds or owns |
| --- | --- | --- | --- |
| Prompt-first product UX | React/Vite client owns the central home and task workspace. The client calls the host API; the generated surface still uses the Flow V2 Canvas runtime. | **Adopt + build.** Keep React and shadcn source components. Retire the legacy page only after migration and recovery gates. | One-bar entry, focused task conversation, app beside conversation, progressive disclosure, and the visual system. |
| App meaning and planning | The legacy app builder's TaskSpec accepts user-defined local entity fields and generic CRUD/report operations, then compiles screens and routes. It is already domain-independent, but it has no canonical outcome ledger; one plant-care trial omitted a requested outcome. The resource assistant has a separate compact planner, and the Flint full-surface trial exhausted its output budget. | **Build; converge.** Introduce one outcome-bearing AppSpec and one applet contract. Keep existing formats only as migration adapters until saved work is covered. | Intent coverage, generic app composition, clarification decisions, semantic validation, bounded repair, and activation policy. No plant/knee/domain-specific branches. |
| Generated component UI | Existing React workspace renders validated Flow V2 through the SDK Canvas. The React host already uses shadcn's editable Button source and Tailwind setup; a complete generated-app React catalog does not exist yet. | **Adopt + compare narrowly.** Keep shadcn source components for the host. Compare Flow V2 and A2UI against the same app contract before building a second renderer. | A small generic catalog for forms, lists, details, filters, summaries, charts, navigation, and confirmations, plus accessible layout and data bindings, only if the comparison shows a product gap. |
| Chat and event transport | Existing host APIs and task/app message persistence support the current workspace. | **Keep; defer replacement.** Evaluate AG-UI/CopilotKit only if it replaces this path and solves a measured streaming or state-sync problem. Do not stack it with a second chat SDK. | Durable task identity, cancellation, resumability, and user-visible failure/retry behavior. |
| Workflow orchestration | LangGraph.js and PostgreSQL checkpoint support are already integrated. | **Keep.** Do not add a second orchestrator or parallel runtime-agent framework. | A bounded app-creation state machine and deterministic handoffs between generation, validation, clarification, and activation. |
| Model transport and selection | OpenRouter adapter and capability negotiation exist; low-cost model trials exposed truncation and incomplete semantics. | **Keep adapter; defer router rebuild.** | Provider-independent schemas, prompt/context boundaries, evaluation, and escalation policy. Start with low-cost models for bounded drafts; escalate only on measured ambiguity or failed validation. |
| Resource data plane and operation gateway | `apps/fluid-workspace/resources/` provides PostgreSQL collections/resources, typed relationship and operation pins, grants, receipts/outbox, run checkpoints, messages, a grammar API, and applet installs. Its current registered domain types and applet manifest are commitment/calendar focused. | **Adopt and extend.** Use this as the target data plane; do not build another app-record store. Generalize user-defined type schemas, bindings, operations, and applet contracts before routing arbitrary generated apps through it. | The generic AppSpec-to-resource/applet compiler, safe capability policy, outcome checks, and migration adapter from legacy app records. |
| App operations and integrations | The legacy host operation allowlist, schema validation, idempotency, receipts, and generic local operations exist. The resource host has a separate pinned operation registry. A bounded Google connector is present. | **Unify behind the resource operation boundary.** Use MCP only as a connector boundary when it removes real integration work; it does not grant generated apps arbitrary access. | Product-specific capability policy and missing domain-independent operations. Every app action must be authorized by the host. |
| Persistence and versioning | The resource assistant uses PostgreSQL; legacy generated app sessions/applets and their data use SQLite; LangGraph checkpoints also use PostgreSQL. The React task workspace currently calls the legacy session APIs, not the resource assistant APIs. | **Migrate deliberately; avoid parallel authorities.** Keep SQLite data readable during migration. Make the resource store the hosted authority for new app data once it supports general app schemas; keep SQLite as a local/legacy adapter until conversion and recovery are proven. | Version compatibility, migration, recovery, and app data contracts. Do not duplicate the same record in both stores. |
| Identity and access | Host OIDC support exists; local development also has a loopback mode. A hosted multi-user policy and row-level sharing boundary are not complete. | **Adopt after deployment choice.** Supabase Auth/Postgres RLS/Realtime is a candidate that could replace duplicated auth and realtime plumbing. Do not add it alongside another hosted identity/database stack. | Task/app membership, consent, scoped grants, and server-derived actor/tenant identity. |
| Collaboration and social | A social route is a sample prototype; it does not send invitations or persist chat. | **Defer broad social. Build one narrow share slice after private tasks work.** | Explicit task invitations, membership, durable in-task messages, attribution, and revoke behavior. Defer feeds, calls, global directory, and public sharing. |
| User memory and knowledge graph | Host has explicit user memories and task checkpoints with expiry, editing/forgetting, and selected-memory context. A private Graphiti adapter, host-derived group scope, automatic high-confidence principle curation, automatic retrieval, and inspect/remove UI are implemented; the live Neo4j/model path is not yet verified. | **Adopt Graphiti behind a Space Mango Context Gateway.** Keep app records, permissions, and operational relationships in the ResourceStore. | Verify purpose limits, cross-user scope isolation, source provenance, natural-language correction/removal, and deletion against the configured backend. Never expose Graphiti's reference REST/MCP servers directly. |
| Evaluation and operations | Grammar fixtures, host/browser tests, model benchmarks, run records, and performance samples exist. Existing tests do not establish arbitrary-app success or live-model reliability. | **Keep and focus on outcomes.** Add production telemetry only as deployment needs become clear. | Held-out, unrelated user tasks; end-to-end success evidence; honest failure accounting; privacy and security gates. |
| Developer-agent skills | The repository has focused `SKILL.md` files and implementation guidance for development work. | **Keep as development tooling. Do not confuse with product runtime agents.** | Bounded work contracts, review checklists, and reproducible handoffs. Runtime agents are added only if evaluations show a benefit. |

## Core request lifecycle

~~~mermaid
flowchart LR
  User --> Prompt[One central prompt]
  Prompt --> Task[Task context and conversation]
  Task --> Plan[LangGraph app workflow]
  Plan --> Spec[Canonical AppSpec]
  Spec --> Contract[Resource types and applet contract]
  Contract --> Check[Outcome and capability validation]
  Check -->|missing rule| Ask[Focused clarification]
  Ask --> Spec
  Check -->|valid| Surface[One catalog-backed surface contract]
  Surface --> UI[Trusted React component catalog]
  UI --> Ops[Host operation gateway]
  Ops --> Data[(ResourceStore PostgreSQL)]
  Ops --> Receipt[Read-back and operation receipt]
  Receipt --> Task
  Task -. relevant context when configured .-> Memory[Context Gateway]
  Memory -. private authenticated adapter .-> Graph[Graphiti context graph]
~~~

The host checks every required outcome against an observable screen, workflow, operation, or report before activation. For example, “show which plants need attention” requires a care interval or another explicit rule; the agent asks for it or uses a disclosed default the user accepts. This is a generic rule for any domain, not a plant-specific generator branch.

## AppSpec boundary

The canonical spec is a versioned semantic contract, not a library of example apps or a second persistence model. It compiles into the resource runtime's type, collection-binding, operation, relationship, and applet contracts. It should express:

- goal, required outcomes, constraints, and evidence for each outcome;
- resource types, typed fields, relations, and derived values;
- workflows, reports, filters, and registered operation needs;
- assumptions, unresolved user decisions, and user-approved defaults;
- a reference to the selected UI surface contract, not arbitrary executable code.

The host rejects unsupported operations and missing outcomes before activation. If one unresolved rule affects only one workflow, keep unaffected parts usable while asking about that rule. Keep the spec independent of the model vendor and renderer.

## Where Graphiti fits

**Graphiti is the planned derived-context engine for cross-task project principles.** The optional private sidecar, authenticated host gateway, LangGraph curator, automatic retrieval, and inspect/remove controls are implemented; live Neo4j/model acceptance remains. The curator screens the current request and up to six recent user-only requests, then persists only concise, high-confidence, nonsensitive reusable principles. It does not save raw conversation as a Graphiti episode. The resource runtime already represents explicit typed relationships and bounded evidence/assertion history for registered resource types, while the host also has selected personal memories and task checkpoints. Do not duplicate those explicit operational relationships in a second graph. Graphiti recalls evolving derived context across tasks; it does not store app data or grant access.

Graphiti is a Python framework, not a ready-to-use hosted memory service. Its current README says the operator supplies the graph database, LLM, embedder, tenancy, authorization, and surrounding service. It supports temporal facts, source episodes, and hybrid retrieval, but also warns that smaller models can produce invalid structured extraction. The upstream REST and MCP servers are reference implementations without authentication, authorization, or prompt-injection protection; do not expose them to users or connect the reference MCP server directly to the agent.

The adapter uses pinned `graphiti-core` behind a private authenticated Python sidecar and derives opaque tenant/actor group identifiers on the host. The curator sends a separate bounded request to the selected OpenRouter model only when user language signals a durable rule or correction; it passes the concise candidate to Graphiti for temporal extraction. Relevant context search runs automatically when the service is ready. Users can inspect/remove principles or correct them in ordinary language for future curation. Graphiti extraction and embeddings use the existing OpenRouter key through OpenRouter's OpenAI-compatible endpoint; Neo4j stores the graph. Keep SQL authoritative for app rows, permissions, memberships, messages, and receipts. The local sidecar is disabled by default and has not passed live isolation, provenance, correction, deletion, or extraction-quality gates.

Pilot gates: cross-user isolation; correct temporal supersession; source provenance; natural-language correction and full deletion; extraction quality with the intended model; retrieval usefulness over a no-memory baseline; operational cost and latency. If Graphiti does not improve a real task without increasing user effort, do not ship it.

## Delivery order

1. **Unify the data plane.** The React TaskSpec path now registers generated entity schemas and routes generic CRUD/report actions through PostgreSQL ResourceStore, with exact schema/operation pins, receipts, and one-time legacy record import. Complete the remaining work by unifying app definitions, relationships, task messages, and recovery around the same authority; do not create a second production record store.
2. **Converge app generation.** Define one AppSpec that compiles to resource type/relationship/binding contracts, registered capabilities, and one applet contract. Require every requested outcome to map to observable app behavior; retain TaskSpec, SurfaceProposal, and the resource assistant plan only as migration paths.
3. **Choose one renderer contract.** Render the same AppSpec-backed app through Flow V2 and a small A2UI/catalog-backed React spike. Compare functional bindings, event safety, accessibility, responsive behavior, version/patch support, model validity, and adapter complexity. Select one and remove the competing production path.
4. **Complete the React data-path migration.** The React client now registers app contracts, reads generated local data, and dispatches generated local actions through ResourceStore; first registration copies legacy SQLite records once. Verify create/refine/save/reopen/recovery against isolated PostgreSQL, then migrate definitions and task messages. Keep legacy SQLite applets readable until that recovery evidence passes.
5. **Prove genericity and quality.** Use held-out requests across unrelated domains and data shapes. Each required outcome must be traceable to behavior and verified on persisted records; include clarification, timeout, truncation, repair, and failure rates.
6. **Choose hosted identity and sharing.** Verify actor isolation and current grants before task membership, invitations, or durable chat. Add realtime only if it replaces a measured delivery problem. Keep social directories, feeds, and calls deferred.
7. **Verify Graphiti behind the Context Gateway.** Start the private sidecar with synthetic episodes, then verify group isolation, source provenance, correction by forget/re-save, deletion, and retrieval quality against explicit memory before using personal episodes.
8. **Retire legacy formats and paths by evidence.** Remove old generator formats, Canvas-only UI, or legacy pages only after migrations, saved work, and recovery are verified.

## Success measures

Measure complete user outcomes: held-out task completion; required-outcome coverage; correct clarification versus undisclosed assumption; persisted create/read/update/report and reopen success; operation rejection and recovery; authorization denial and revoke correctness; first-pass versus repaired generation; time and cost per successful task. Measure collaboration and graph recall only after those modules are enabled. A valid schema, passing local fixture, or first token is not an end-to-end success metric.

## Current evidence and limits

- The React workspace owns the one-prompt entry, task conversation, generate/refine, save/resume, and task layout. It uses existing host APIs and renders the validated Flow V2 surface through the SDK Canvas runtime; there is no iframe migration boundary.
- Generated app state is still split across stores: SQLite owns definitions/revisions and private task messages; PostgreSQL owns generic generated app entity records for the React path plus the commitment/calendar assistant. Registration imports existing SQLite rows once and leaves the source intact.
- The resource host supplies scoped collections/resources, typed resource and operation pins, explicit relationships, authorized operations, grants, receipts/outbox, applet installs, and task-run messages/checkpoints. The new generated-app route compiles arbitrary declared entity fields into safe contracts, but it does not yet compile a canonical AppSpec, generated relationship contracts, or a registered applet package.
- The legacy `/assistant` remains a fallback and still has controls not present in the new prompt-first workspace. The React path is a local prototype, not a deployed product.
- The current SQLite TaskSpec path already generates unrelated local app schemas, CRUD, and reports; this is useful behavior to preserve, not a domain-specific knee/plant implementation. Its plant-care trial still omitted “which plants need attention,” so outcome coverage is an open reliability problem. The approved Recursive Flint full-surface trial exhausted its completion budget and returned no app. Neither result proves broad arbitrary-app reliability.
- shadcn/ui is already wired into the React shell as editable component source. Do not reinstall it or replace its primitives; the open decision is whether generated app surfaces should continue through Flow V2 or use a catalog-backed React renderer.
- Graphiti is the planned cross-task principle graph, not the app database. The local Docker Compose adapter and Neo4j are installed and healthy. A synthetic save/list/search/delete smoke passed, but search returned no match, so retrieval quality is unverified. The current paid default embedder returned HTTP 402 with the test key; the local `.env.local` selects NVIDIA's free embedder only for synthetic tests, whose provider warns against personal or confidential inputs. Its upstream reference REST/MCP servers are not exposed. The Context Gateway derives tenant scope; the LangGraph curator learns bounded reusable principles automatically, and the UI supports inspection/removal. Tenant-isolation acceptance, personal-data-safe embedding, and production deployment remain open.
- LangGraph, OpenRouter, operation validation, local SQLite persistence, PostgreSQL-backed workflow/resource paths, explicit memory, and recovery mechanisms are existing investments. Their presence does not prove a production deployment or unified hosted data model.
- Hosted multi-user collaboration, a React generated-app catalog renderer, and a single canonical AppSpec are not implemented. Graphiti's adapter and automatic principle-curation UI/API path are implemented; local synthetic lifecycle smoke has passed, while isolation/deletion acceptance across principals, model extraction quality, and usefulness evaluation remain work items.

Detailed model evidence is in [the sanitized live-generation record](../strategy/evidence/2026-11-06-live-generation-attempts.json). Product observations are in [the Wabi inspection](../strategy/WABI_PRODUCT_INSPECTION.md).

## References

- shadcn/ui [documentation](https://ui.shadcn.com/docs)
- A2UI [protocol and project](https://github.com/a2ui-project/a2ui)
- CopilotKit [LangG///raph integration](https://docs.copilotkit.ai/langgraph-typescript) and [AG-UI architecture](https://docs.copilotkit.ai/concepts/architecture)
- Supabase [Auth](https://supabase.com/docs/guides/auth), [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security), and [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization)
- Graphiti [core project and current README](https://github.com/getzep/graphiti)
- LangGraph.js [persistence](https://github.com/langchain-ai/langgraphjs/blob/main/docs/docs/concepts/persistence.md)
