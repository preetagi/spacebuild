# Generative app frameworks and Space Mango test plan — 7 November 2026

## Framework findings

| Framework or service | Strongest role | Fit for Space Mango |
| --- | --- | --- |
| [shadcn/ui](https://ui.shadcn.com/docs) | Editable React components and a code distribution system for building a consistent UI kit. | **Adopt for the product UI.** The React/shadcn shell now owns the prompt-first task flow. Reuse inputs, forms, tables, dialogs, and layout primitives; own Mango styling and the central prompt. The generated-app surface still renders through Canvas and needs a catalog-backed React decision. |
| [Flow ResourceStore and applet contracts](../architecture/FLOW_RESOURCE_ARCHITECTURE.md) | PostgreSQL resources, typed relationships, exact operation/type pins, grants, run history, and validated applet bindings. | **Adopt as the target data plane and extend.** Current registered resource types and applet package are centered on commitments/calendar; the React app builder still writes to legacy SQLite sessions/applets. Add app-defined schema/type compilation and route new generated apps to this store before claiming one unified backend. |
| [A2UI](https://github.com/a2ui-project/a2ui) | Catalog-backed JSON protocol for agent-generated surfaces and data updates. | **Evaluate as the presentation contract.** It does not define app data, workflows, permissions, or persistence. Check current project maturity during the compatibility spike and compare it with Flow V2 before selecting one canonical surface grammar. |
| [CopilotKit and AG-UI](https://docs.copilotkit.ai/concepts/architecture) | React frontend/runtime plus an open event protocol; documents LangGraph TypeScript, state sharing, human input, tool calls, and generative UI. | **Candidate to replace custom chat/event plumbing during the React migration.** Keep our LangGraph agent and policy boundary. Build the single-prompt design with headless/custom UI primitives; do not add its default sidebar without a product reason. |
| [Supabase](https://supabase.com/docs/guides/getting-started/the-supabase-way-to-build) | Managed Postgres, Auth, RLS, and Realtime presence/broadcast. | **Candidate for shared collaboration.** It can replace bespoke authentication and realtime infrastructure while preserving PostgreSQL as the record store. App membership and operation authorization still belong to the host. |
| [Graphiti](https://github.com/getzep/graphiti) | Temporal facts, source episodes, provenance, and hybrid graph retrieval. | **Later opt-in memory adapter.** It adds a Python service, graph database, embedder, and structured-output calls. The ResourceStore already supports explicit typed relationships; use Graphiti only for derived semantic context across tasks, never as app-record or permission storage. |
| [LangGraph.js](https://github.com/langchain-ai/langgraphjs/blob/main/docs/docs/concepts/persistence.md) | Durable workflow execution and thread checkpoints. | **Keep.** It is already used with PostgreSQL in this project; avoid adding another orchestration engine. |
| [Vercel AI SDK](https://ai-sdk.dev/docs/introduction) | Provider-independent model calls and UI streaming hooks. | **Do not combine with CopilotKit for the same chat/runtime layer.** Revisit only if the existing OpenRouter adapter has a measured provider or streaming gap. |
| [MCP Apps / OpenAI Apps SDK](https://developers.openai.com/plugins/build/app-quickstart) | Separately hosted, sandboxed third-party app widgets. | **Extension boundary only.** Useful for supplied integrations, not the core format for user-created apps. |

The earlier default to keep Canvas as the product renderer is superseded. This repo's custom renderer is an existing implementation, not a demonstrated product advantage. The build-versus-adopt decision and migration sequence are in [Space Mango build-versus-adopt architecture](../architecture/SPACE_MANGO_BUILD_VS_ADOPT.md).

## Recommended architecture

Use standard product components and keep the custom work at the semantic and permission boundaries:

1. **Understand the request:** capture the user's goal, intended outcomes, constraints, and unknowns. Ask only for missing decisions that change the data model or behavior.
2. **Plan the app:** emit one compact declarative AppSpec covering resource types/fields, relationships, workflows, reports, required outcomes, assumptions, and unresolved decisions. Compile it into the ResourceStore's pinned resource/applet contracts; do not create a second app-record database or encode use-case-specific templates.
3. **Render the app:** prototype A2UI against the existing Flow V2 grammar using one trusted catalog backed by React/shadcn components. Select one canonical surface contract after the comparison; do not maintain duplicate grammars.
4. **Operate safely:** validate outcome coverage and the full app contract before activation. Route reads and writes through the registered host operation gateway. Generated output remains data, never executable code or SQL.
5. **Collaborate and remember:** first converge generated apps on the ResourceStore. Consider Supabase only if it replaces hosted auth/realtime plumbing cleanly. Keep Graphiti optional and derived for unstructured cross-task context; typed operational relationships remain in the ResourceStore.

See the [architecture and adoption plan](../architecture/SPACE_MANGO_BUILD_VS_ADOPT.md) for target boundaries, security controls, and delivery gates.

## App-generation trial prompts

When a live model credential is available, run the same model against prompts that vary by data shape and workflow, without connector access:

1. “Make a pantry app to record ingredients, quantities, and expiry dates; show what expires soon and let me build a shopping list.”
2. “Create a freelance project tracker for clients, milestones, due dates, invoices, and paid or outstanding totals.”
3. “Build a plant-care journal with my plants, watering dates, care notes, and a view of what needs attention.”
4. “Make a volunteer event organizer with events, shifts, assignments, and an attendance summary.”
5. “Create a home-maintenance log for appliances, service dates, notes, and upcoming work.”

These are evaluation prompts, not built-in apps. For each response record first-pass validity, outcome coverage, clarifications, repairs, proposal latency, screens, entities/fields, actions, routes, and whether the host can complete a create/read/update/report cycle. Review whether each generated app is understandable at 360px and desktop width. Mark a prompt as unsupported when the requested behavior needs an operation the host does not expose. Do not infer quality from schema validity alone.

## Test results and current limit

- The deterministic grammar experiment covers eight hand-authored surfaces at 360px and 760px. All 16 grammar/action/geometry checks passed; the fixtures do not call a model.
- Workspace tests passed 70, failed 0, and skipped 16 PostgreSQL-only cases when run with loopback access.
- Chromium's synthetic-provider browser run passed its Worker path. Its main-thread path failed when the required inventory location field was absent at submission. This remains an unresolved browser acceptance defect.
- Across 16 live TaskSpec requests on one plant-care prompt, three Recursive Flint responses passed the host compiler. One actual root-workspace UI rendered temporary plant CRUD, but it omitted the requested “which plants need attention” behavior and did not ask for the watering criterion; that result is semantically partial.
- On 7 November, the approved central /assistant full-surface trial sent generationFormat surface to recursive/flint-v1.0:free. The provider returned HTTP 200 but exhausted its 12,000-token completion budget (finish_reason length) after 70.4 seconds. The host returned HTTP 502 and produced no proposal, screens, or app. This is a failed full-surface generation, not a grammar or rendering failure.

Detailed sanitized records are in [live generation evidence](evidence/2026-11-06-live-generation-attempts.json), [the full-surface UI response](../../output/live-app-generation/recursive-flint-surface-ui.json), and [the captured error screen](../../output/playwright/space-mango-flint-surface.png). No generated model tool executed an external operation.

The next architecture experiment is to generalize the ResourceStore type/applet contracts, define a compact outcome-bearing AppSpec that compiles into them, and render through a React/shadcn catalog. Compare A2UI and Flow V2 only at the surface boundary. The React workspace currently still uses the older SQLite app/session API, so the host must preserve that data during migration. It must detect missing criteria and ask the user rather than silently dropping a requirement or inventing a rule.

Do not describe the current evidence as arbitrary-app generation, live-model reliability, browser parity, or Wabi feature parity. Count truncation, timeout, clarification, repair, and failed operation attempts in all future acceptance results.
