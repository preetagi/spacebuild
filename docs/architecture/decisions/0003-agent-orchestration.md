# ADR 0003: Agent orchestration outside the interface SDK

Date: 2 November 2026. Status: accepted; the bounded host workflow is implemented. Langflow remains optional and is not installed.

## Decision

Keep the current bounded planner for interface composition and local handlers for known actions. Choose **LangGraph.js as the intended host-side orchestration runtime** when implementing resumable multi-step assistant tasks. Keep **Langflow optional**, accessed through a registered host connector when visual workflow authoring or an existing Langflow deployment is valuable. The browser SDK and portable applet contracts must not depend on either framework.

This is a fit judgment based on our JavaScript host, existing transaction-backed operation gateway, latency target and need for explicit pause/resume behavior. It is not a measured claim that LangGraph runs faster than Langflow. A framework addition must pass the acceptance workload below before becoming the default execution path.

## What exists today

The resource assistant uses `resources/assistant-agent.js` and the host-only OpenRouter provider adapter. The host resolves current capabilities, supplies a scoped grammar guide for composition, requests one structured plan and validates it before activation. A deterministic mock supports tests. The provider may transport its final proposal as a named tool call; this is not a general tool-execution loop.

Known screens, routing and button actions use local SDK/host handlers. PostgreSQL stores canonical resources, authorized applet bindings, execution receipts and bounded task checkpoints. These checkpoints support the existing presentation and resource workflow; they remain distinct from the new LangGraph execution checkpoints. LangGraph.js and its PostgreSQL checkpointer now power a bounded read/propose/review/execute/observe/publish workflow. It supports review and explicitly selected commitment completion through existing contracts. See the [implementation and operating guide](../AGENT_ORCHESTRATION.md). Langflow is not installed; arbitrary autonomous tool selection remains outside this first workflow.

## Options and fit

| Option | Useful capability | Cost or gap for this project | Decision |
| --- | --- | --- | --- |
| Current custom planner | One bounded model proposal; direct integration with current schema, provider diagnostics and deadline | No general persistent tool loop, interrupt/resume or multi-step recovery | Keep for simple composition and as the baseline |
| LangGraph.js | Code-defined orchestration combining deterministic and model steps; checkpointers, interrupts and streaming | Requires explicit state schema, tool adapter, persistence ownership and replay testing | Preferred host runtime for multi-step tasks |
| Langflow | Visual workflow authoring, components, agents and API/MCP integration | Adds a Python-based runtime/service to this JavaScript host; its flow definitions need a translation boundary to our contracts | Optional connector and authoring environment |

Langflow is a capable runtime, not merely a diagram editor. Its official documentation describes Python-based workflow construction and API/MCP execution. We can reuse those capabilities without making Langflow flow JSON the canonical format for our applets. [Langflow overview](https://docs.langflow.org/), [external execution](https://docs.langflow.org/concepts-publish).

LangGraph's documented strengths match the missing host behavior: controlled deterministic/model steps, persistence, streaming and human intervention. The JavaScript library can be embedded in the existing host; LangChain's broader agent abstractions are not required to use LangGraph. [LangGraph.js overview](https://docs.langchain.com/oss/javascript/langgraph/overview).

## Boundaries and state ownership

```mermaid
flowchart TD
  Request[User request or interface action] --> Host[Host identity, policy and context]
  Host --> Known[Known local route or operation]
  Host --> Simple[One-call interface planner]
  Host --> Multi[LangGraph.js bounded task runner]
  Multi --> Tools[Scoped grammar and resource tool gateway]
  Multi --> Optional[Optional Langflow connector]
  Simple --> Check[Validate declarative proposal]
  Multi --> Check
  Optional --> Tools
  Check --> UI[Flow SDK: Canvas, inputs, routes]
  Tools --> Resources[Canonical resources and operation receipts]
```

Keep three graphs distinct:

1. The **interface flow** contains screens, routes and immutable definition revisions.
2. The **agent execution graph** contains task steps, budgets, interruption points and references to confirmed tool results.
3. The **resource/context graph** contains canonical identity, relationships, contracts, provenance and access policy.

A framework checkpoint does not become a business record or an authorization grant. Use a separate database namespace for orchestration checkpoints, scoped to server-derived actor, tenant, workspace and run IDs. Canonical resources and action receipts remain in the resource host. Persist references and minimum continuation metadata rather than duplicating datasets, credentials or raw form drafts into agent state. Any selected output/context must have an explicit host retention and disclosure policy.

LangGraph distinguishes thread checkpointers from stores for cross-thread data; adopting those APIs does not require replacing our canonical resource store. [Persistence model](https://docs.langchain.com/oss/javascript/langgraph/persistence).

## Agent/tool contract

The next runner should accept a bounded task request and return a validated outcome through a host-owned interface. Its nodes should resolve scope, retrieve authorized context, plan, validate, execute permitted operations, observe results and compose a surface. Unknown capabilities must remain unsupported outcomes.

Expose the current `flow_describe_grammar` and `flow_validate_surface` tools through a framework adapter. Register resource reads and writes separately with exact operation schemas. Derive identity and ceilings on the server; never take agent-supplied tenant IDs or tool descriptions as authority. Existing operation version checks, request keys, receipts and external-effect reconciliation must remain in force. Replayed orchestration steps must reuse the same operation identity: checkpointing alone does not promise exactly-once external effects.

An optional Langflow connector receives a bounded request, deadline and explicitly selected context. Validate its returned surface/actions through the same host gateway. Do not import arbitrary generated Python components, SQL or executable code as applet contracts. A future MCP adapter must authenticate and preserve the same scope; today's grammar HTTP dispatcher is not an installed MCP server.

## Ten-second target

Keep known navigation and authorized button operations outside a model loop. Reuse validated existing surfaces when they satisfy the request. For a novel simple interface, retain one final model call with the compact generated grammar guide and a bounded response. Hydrate more context and start orchestration only when the task requires it.

For slower multi-source tasks, show a useful validated interface with explicit pending/partial data status, then update it as confirmed results arrive. First useful rendering and completed-task latency must be separate metrics. Do not present a loading shell as successful completion.

Share an end-to-end deadline across retrieval, model and tools. Bound tool rounds and parallelism, propagate cancellation, and allow a correction only when the remaining budget permits. Track first useful render, provider time, validation/layout/render time, task completion, correctness, attempts and token cost. No framework selection alone establishes a sub-ten-second p95.

## Implementation gate for the next orchestration ticket

Build one concrete multi-step workflow: read authorized commitments and available calendar context, produce a supported plan, pause for any required write decision, execute through the operation gateway, and render confirmed results. Compare this against the existing planner using the same provider/model, prompts, warm/cold conditions and result criteria.

Acceptance must cover crash/restart between operation and checkpoint, duplicate delivery, changed grants before resume, cancelled runs, missing/expired selected context, uncertain external outcomes, instance isolation and grammar rejection. No duplicate write, unauthorized effect, credential persistence or partial invalid surface is acceptable. Report p50/p95 and failures; retain the current planner if the new runner adds cost without useful task capability. Langflow can undergo the same workload as an optional adapter when there is an actual authoring/integration need.
