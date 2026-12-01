# Space Mango module boundaries

**Status:** proposed logical boundaries inside a modular monolith; some functions exist in the current host, but the target packages and hosted service are not built. The React task client is a local prototype, not a production deployment.

**Reviewed:** 7 November 2026

**Build/adopt decisions:** [Space Mango architecture](SPACE_MANGO_BUILD_VS_ADOPT.md)

## Product and deployment boundary

Space Mango turns a request into an editable, working app, keeps it with its task conversation, and later allows the user to share that task. Its product work is the generic semantic path from request to outcomes, data, workflows, safe operations, and verification.

Treat these as ownership boundaries, not a mandate to create separate repositories, packages, agents, or services now. Keep one codebase and one deployable host while the product is early. Keep the browser client separate from the host API. Add a process boundary only when trust, load, or operational evidence requires it; do not create microservices for architectural appearance.

## Core logical modules

| Boundary | Current implementation | Adopt or build decision |
| --- | --- | --- |
| Workspace client | `apps/space-mango-web` owns one-prompt entry and the task workspace; `apps/fluid-workspace/public/assistant.html` remains a fallback. | Adopt React and shadcn component source for UI primitives. Build Mango's central-bar flow and task-focused experience. Move generated surfaces to one trusted React catalog after selecting one declarative surface contract. |
| Task and app engine | The legacy host's `agent.js`, `task-spec.js`, `surface-schema.js`, `surface-patch.js`, and `domain.js` implement two app formats; `resources/assistant-agent.js` has a separate bounded plan/custom-surface path. | Keep LangGraph.js and OpenRouter transport. Build one canonical AppSpec, outcome mapping, focused clarification, generic composition, semantic validation, bounded repair, and activation. Compile it to a versioned applet/resource contract. Converge the current formats as temporary adapters. |
| Shared resource data plane and operation gateway | `apps/fluid-workspace/resources/` implements PostgreSQL collections/resources, typed resource/relationship/operation pins, grants, applet installs, receipts/outbox, run messages/checkpoints, and grammar discovery. It now also compiles generated entity fields to scoped PostgreSQL collections and safe generic CRUD/report handlers for the React client. Built-in domain types/packages remain commitment/calendar focused. | **Adopt and extend as the target.** Complete relationships and canonical app contracts while preserving pins and host authorization. Do not create another production app-record store. |
| Legacy generated-app runtime | `server.js` and `domain.js` persist generated app definitions/revisions, saved-app lists, private task messages, and compatibility records in SQLite. The React client registers schemas and routes new local data operations to PostgreSQL; first registration copies compatible SQLite rows once. | Keep as a compatibility and migration path. Avoid adding new hosted persistence features here. Keep legacy APIs readable until save/reopen, migration, and recovery have PostgreSQL acceptance evidence. |
| Context gateway | `server.js` stores explicit user memories and task checkpoints with selection, expiry, edit, and forget behavior. `resources/project-principle-curator.js` uses a small LangGraph subagent to screen bounded user requests for durable product principles; `resources/context-gateway.js` and the private Python sidecar persist and retrieve these behind server-derived scope. The React workspace exposes an inspect/remove panel without per-message teaching controls. The resource runtime separately supports bounded evidence/relationship history. | Keep explicit relational baselines for user-managed memory and use Graphiti for derived, temporal project principles. Learning is automatic when configured, limited to concise high-confidence rules, and always context rather than authority. |

## Phased modules after the private app lifecycle

### Optional shared task workspace

Task-scoped sharing and conversation controls live in the React task workspace. Collaboration APIs must enforce explicit membership and task boundaries across user stores. Supabase Auth, Postgres RLS, and Realtime remain candidates for replacing hosted identity/realtime plumbing if one hosted database and auth choice is selected; they are not current dependencies. Defer public directories, feeds, calls, and inferred account-wide access.

### Required knowledge graph adapter

Graphiti is the planned derived-context graph for cross-task project principles. The private adapter is implemented at `apps/fluid-workspace/context-gateway/graphiti_service/`, with a host-only client in `resources/context-gateway.js` and a bounded LangGraph curator in `resources/project-principle-curator.js`. It is disabled until configured. When ready, the host automatically searches relevant context and asks the curator to identify reusable preferences from the current and up to six recent user requests; only concise, high-confidence, nonsensitive principles are persisted. The React workspace displays learned principles and lets the user remove them. The gateway derives the Graphiti group from authenticated actor and tenant scope; clients cannot supply group IDs. The ResourceStore remains authoritative for app records, typed operational relationships, and bounded evidence/assertion history; Graphiti stays outside the app-data path. The Python sidecar uses the existing OpenRouter key for structured extraction and embeddings against OpenRouter's compatible API and stores graph state in Neo4j. Its upstream reference REST/MCP servers are not exposed. Syntax and unit coverage do not establish live Neo4j isolation, deletion, or extraction quality. See [the build/adopt decision](SPACE_MANGO_BUILD_VS_ADOPT.md).

## Request context and agent isolation

For each generation/refinement request, hydrate only:

1. stable system policy, the selected contract schemas, and registered capabilities;
2. the current user's prompt and at most six recent user-authored messages from this task, only for bounded principle curation;
3. the current AppSpec and base revision when refining;
4. relevant derived project principles when the optional Graphiti service is ready, plus any separately selected user memory;
5. the authenticated actor and authorization context derived on the server.

Do not hydrate unrelated task history, business records, every saved app, or global conversation memory by default. Ask the host for narrow, typed data via authorized operations when the current task requires it. Model output cannot choose a tenant, memory group, principal, permission, or operation outside the server registry.

Use low-cost models for bounded intent extraction and drafts; let deterministic code validate schemas, capabilities, required outcomes, state transitions, and writes. Call an additional reviewer or stronger model only when evaluations show it repairs a failure that deterministic checks cannot handle. Do not parallelize several agents over an incomplete contract: that increases cost and context without adding authority.

## Contracts and lifecycle

Keep one versioned semantic app contract and one selected UI surface contract. The semantic contract contains goal, observable required outcomes, typed resource schemas/relations, collection bindings, workflows/reports/derived values, constraints, assumptions, unresolved decisions, and registered-operation needs. It compiles into the existing ResourceStore/app-install boundary. The surface contract references only approved component types, authorized data bindings, layouts, and user events. The current resource type registry and applet package compiler must be generalized before arbitrary AppSpecs can use this path.

```text
TaskRequested
  -> TaskRunStarted
  -> AppSpecDrafted
  -> AppSpecValidated
  -> ClarificationRequested | SurfaceCompiled
  -> SurfaceValidated
  -> AppActivated
  -> OperationRequested
  -> OperationReceipt
```

The implementation can persist each transition in the existing workflow checkpoints and task/app stores. Every handoff carries a request/correlation ID, task and revision references, schema version, and server-derived actor. A client-supplied request ID can support idempotency; it cannot authorize access.

```ts
type RequiredOutcome = {
  id: string;
  description: string;
  evidence: string;
};

type AppSpecDraft = {
  taskId: string;
  appId: string;
  version: number;
  baseRevisionId?: string;
  goal: string;
  requiredOutcomes: RequiredOutcome[];
  entities: Array<{
    id: string;
    fields: Array<{ id: string; type: string; required: boolean }>;
    relations?: Array<{ id: string; targetEntityId: string; cardinality: string }>;
  }>;
  workflows: Array<{ id: string; trigger: string; steps: string[] }>;
  reports: Array<{ id: string; description: string }>;
  constraints: string[];
  assumptions: string[];
  unresolved: Array<{ id: string; question: string; impact: string }>;
};

type OperationReceipt = {
  invocationId: string;
  status: "succeeded" | "rejected" | "failed";
  changedRefs: string[];
  summary: string;
  recoverable: boolean;
};
```

The compiler maps each required outcome to an observable screen, workflow, operation, or report. An unresolved rule blocks only the behavior that depends on it; the app can still deliver independent, valid features. Neither schema validity nor render success establishes task completion.

## Data authority

| Data | Authority | Current state |
| --- | --- | --- |
| App definitions and revisions | App engine + relational store | Saved Flow revisions and pinned resource applets exist on separate paths; they are not unified. |
| Business records and receipts | Resource operation gateway + ResourceStore PostgreSQL | Commitment/calendar resources and React generated-app entity records use PostgreSQL. Older studio records remain readable in SQLite and are imported once when a React app is first registered. |
| Workflow checkpoints | LangGraph checkpointer | PostgreSQL checkpoint path exists. |
| Login identity | Verified host session | Single-organization OIDC support and local development mode exist; hosted multi-user policy is incomplete. |
| Task/app membership and durable shared chat | Shared workspace | Not implemented; prototype UI is sample-only. |
| User memory and task continuity | Context Gateway + relational store | Explicit memory/checkpoint handling exists in the host; context is selected rather than silently universal. |
| Derived temporal facts | Graphiti through Context Gateway | Optional sidecar and automatic principle-curation path implemented; graph/backend acceptance remains unverified. Never authoritative for app records or authorization. |

For hosted collaboration, extend the ResourceStore PostgreSQL authority to general app resources, task membership, messages, and durable task/app state, with workflow checkpoints integrated without duplicating ownership. SQLite remains a local/legacy adapter until data migration and recovery are proven. The current mixed prototype stores do not constitute that hosted design.

## Wabi-informed product scope

Wabi inspection supports a task-centered conversation and app surface, saved task continuity, and optional collaboration. It does not reveal Wabi's backend architecture or prove every social action works. Space Mango keeps the core loop to one prompt, one task conversation, and one editable app. Add task-local sharing after the private lifecycle works. Keep catalogs, broad connector browsers, calls, and global people discovery outside the first product loop.

## Delivery sequence

1. Register safe app-defined entity schemas and generic CRUD/report operations in ResourceStore (implemented for the React TaskSpec path); complete relationship contracts, canonical applet packaging, and isolated PostgreSQL acceptance while preserving exact pins and current authorization.
2. Define one canonical AppSpec and compile it into resource types, collection bindings, operations, and an applet contract; preserve TaskSpec, SurfaceProposal, and the resource assistant planner as migration inputs.
3. Compare Flow V2 and A2UI in a narrow catalog-backed React slice; select one surface contract.
4. Route React generated-app registration, records, and operations through the resource APIs (implemented); verify create/refine/save/reopen/recovery with an isolated PostgreSQL integration run. App definitions and private task messages remain in SQLite until their migration is separately proven.
5. Measure end-to-end behavior across held-out tasks, including requirements met, persisted read-back, clarifications, timeouts, model failures, and repair.
6. Verify actor isolation and choose hosted identity/data policy before sharing; then add narrowly scoped invitations and durable in-task messages.
7. Run the private Graphiti sidecar with synthetic episodes; verify cross-user isolation, provenance, correction by forget/re-save, and source episode deletion against Neo4j, then measure retrieval usefulness against explicit memory.
8. Remove legacy app formats/pages only after saved work, migrations, and recovery have parity evidence.

## Success measures

Use task success, required-outcome coverage, clarification precision, persisted action/read-back, save/reopen, authorization denial and revoke, model failure/repair, and cost/time per successful task. Collaboration and graph-recall measures begin only when those modules ship. No local fixture establishes arbitrary-app coverage, production scale, or model reliability.
