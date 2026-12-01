# Complete technology stack

Updated against repository source and package manifests on 1 November 2026. This describes the implemented system; planned services are called out separately. Dependency ranges below come from `package.json`; the two `package-lock.json` files specify reproducible resolved versions.

The [resource-centric architecture decision pack](FLOW_RESOURCE_ARCHITECTURE.md) proposes a next phase, with an [epic backlog](../strategy/FLOW_RESOURCE_EPICS.md). The [resource implementation guide](RESOURCE_IMPLEMENTATION.md) now records PostgreSQL selection for the additive assistant path, while legacy SQLite remains compatible.

[F01 reference contracts](FLOW_RESOURCE_CONTRACTS.md) use JSON Schema Draft 2020-12 as specification artifacts. Their offline verification used already-available Python tooling; the initial specification check added no dependency. The resource host now uses Ajv for those contracts; the browser SDK dependency set remains unchanged.

## 1. System boundaries

The product consists of a reusable **Agent Interface Runtime SDK** and a separate **Fluid Interface Workspace** proof application. The SDK renders constrained interfaces and tracks flows. The workspace connects agents, stores applets and business records, executes authorized operations, and supplies data to the SDK.

```mermaid
flowchart TD
  User[User prompt / interaction] --> Workspace[Browser workspace: HTML + CSS + JavaScript]
  Workspace --> Host[Node.js HTTP host]
  Host --> Catalog[Saved applet catalog]
  Catalog --> SQLite[(SQLite: pinned applets / records / memory)]
  Host --> Agent[OpenRouter adapter / deterministic mock]
  Agent --> Contract[TaskSpec or keyed SurfacePatch]
  Contract --> Validation[Schema + semantic + capability validation]
  Validation --> Compiler[Host task compiler]
  Compiler --> Flow[FlowDocument V2 + bindings]
  Flow --> Runtime[SDK InterfaceRuntime + FlowRuntime]
  Runtime --> Text[Pretext text preparation]
  Text --> Layout[LayoutSans placement: Worker or main thread]
  Layout --> Canvas[Canvas 2D visible interface]
  Runtime --> Bridge[Hidden DOM: input / focus / accessibility]
  Runtime --> Events[Typed events + local routes]
  Events --> Host
  Host --> Google[Authorized Google Tasks / Calendar APIs]
```

Known screens and routes execute locally. Missing intent is a host-mediated agent request. New flows activate only after complete validation; partial model tokens are not rendered. The generated interface is a constrained component tree, not arbitrary generated HTML, JavaScript or SQL.

## 2. Dependency inventory

| Package | Declared version | Where | Purpose |
| --- | --- | --- | --- |
| `@chenglou/pretext` | `^1.0.0` | SDK runtime | Prepare and measure text; reuse prepared segments for wrapping |
| `layout-sans` | `^0.2.2` | SDK runtime | Flex-style component placement with intrinsic measurement |
| `typescript` | `^7.0.2` | SDK development | Strict compilation, declarations, consumer type checks |
| `@types/node` | `^26.6.5` | SDK development | Node type declarations; does not determine deployed Node version |
| `esbuild` | `^0.28.2` | SDK development | Consumer bundle smoke checks and size measurement |
| `pg` | `^8.23.1` | Resource host | PostgreSQL client for scoped resources and transactional operations |
| `ajv` | `^8.20.0` | Resource host | Full Draft 2020-12 validation for resource contracts |
| `ajv-formats` | `^3.0.1` | Resource host | Date/time format assertions |
| `better-sqlite3` | `^12.11.1` | Workspace host | In-process synchronous SQLite driver with native bindings |
| `openid-client` | `^6.8.8` | Workspace host | Single-organization OpenID Connect integration |
| `zero-dom-virtual-layout` | `file:../..` | Workspace | Consume the SDK through public package exports |
| `playwright` | `^1.64.1` | Workspace development | Real Chromium, Firefox and WebKit acceptance automation |

The SDK has two direct runtime dependencies. General and Business kits are first-party modules. React, Next.js, CopilotKit, Yoga, Textura, an ORM and an external vector database are not part of the current runtime stack. The workspace uses native browser APIs and Node's built-in HTTP server.

## 3. SDK language, build and distribution

- Package: `zero-dom-virtual-layout`, version `0.2.0`, ESM.
- Source: strict TypeScript in `src/`; target ES2022, NodeNext module resolution.
- Build: clean `dist/`, then `tsc`; JavaScript and TypeScript declarations are emitted. Declaration maps and source maps are disabled.
- Published files: `dist`, root README and master documentation. The workspace is a separate private package, version `0.1.0`.
- Public imports: root package plus `/flow`, `/actions`, `/worker`, `/interface`, `/extensions`, `/kits/general`, `/kits/business`.
- Optional kit modules register their measurement, rendering and semantics through the kit registry. Specialist types use the extension registry and policy checks.
- `prepack` rebuilds the SDK. Consumer checks verify package contents, public imports, TypeScript usage and optional kit separation.

Sources: `package.json`, `tsconfig.json`, `scripts/clean-dist.js`, `scripts/package-smoke.js`, `scripts/consumer-bundle-smoke.js`.

## 4. Interface grammar and contracts

The SDK exports canonical positional enum metadata alongside its component manifest. The resource host uses those exports to generate scoped catalog V1 over screen grammar V2, a compact composition guide, and provider-neutral `flow_describe_grammar` / `flow_validate_surface` descriptors. HTTP discovery/tool dispatch and a repository-local agent skill expose the same contract to external agents; the built-in assistant prefetches the guide for composition and requests one final structured plan. This adds no SDK dependency or iterative model tool loop. See [agent grammar integration](AGENT_GRAMMAR.md).

| Layer | Format / implementation | Responsibility |
| --- | --- | --- |
| Screen intent | Compact V2 text grammar; lexer/parser in `src/parser/` | Component tree, properties, typed bindings and event names |
| Screen policy | `src/agent/schema.ts`, validator and action-capability registry | Reject unknown syntax, components and unauthorized actions; bounded input |
| Flow definition | Versioned `FlowDocument` JSON or text codec | Named screens, routes, immutable revisions, parents and summaries |
| Runtime history | Separate versioned graph snapshot | Active flow/revision/screen, action metadata, expiring output nodes and edges |
| Initial host proposal | TaskSpec v1, default | Resource schemas, allowed operations and typed reports |
| Advanced proposal | SurfaceProposal | Explicit screens, routes, entities and action bindings |
| Refinement | Keyed SurfacePatch | Revision-bound upserts/removals with bounded authoritative context |
| Host data | Typed entity fields and validated JSON | Business records, optimistic versions, report results |

The host's TaskSpec compiler generates list/create/detail/report screens and routes. Blocked or unsupported task proposals explain the missing capability without activating a partial flow. Schema validation is a bounded in-repository JSON Schema subset; semantic validation separately checks routes, bindings, operations and report constraints. These contracts are related but serve different boundaries; the host schema is not the SDK's screen grammar.

Sources: `apps/fluid-workspace/task-spec.js`, `surface-schema.js`, `surface-patch.js`, `schema-check.js`, `domain.js`; `src/flow/`.

## 5. Rendering, measurement and interaction

**Visible applet renderer:** Canvas 2D. Layout is computed before drawing; generated components do not require a visible DOM subtree or DOM box measurement. The workspace shell itself uses ordinary HTML/CSS.

**Text:** `PretextAdapter` uses `prepareWithSegments`, `measureNaturalWidth` and `layoutWithLines`. Its bounded LRU cache holds up to 2,048 prepared text/font pairs. Prepared text is reused across wrapping widths. Native Canvas/OffscreenCanvas provides font measurement where available. Headless Node execution without either uses an approximate glyph-width fallback (`fontSize × 0.55` per character), so Node measurements are not browser typography evidence.

**Component placement:** LayoutSans consumes component constraints and intrinsic measurements. This extends the prepare/measure/layout model to supported components; it does not implement a general HTML/CSS browser engine or establish a universal speed advantage over DOM applications.

**Compiled frames:** `InterfaceRuntime` caches using revision, screen, width, theme, view-model identity/version and collection page state. Hosts must update view-model versions when data changes. Canvas driver code handles pixel dimensions, device pixel ratio, clipping and viewport drawing; the workspace explicitly owns CSS canvas dimensions across resize and runtime recreation.

**Workers:** module Web Workers perform supported validation/layout tasks, with main-thread fallback. The workspace uses the SDK's default dispatch thresholds (intent length 1,024 characters; collection threshold 256 records). Large collections are paged before Worker layout. Worker use is progressive, not mandatory for every screen.

**Input and accessibility:** the hidden DOM bridge provides native text fields, focus, keyboard/composition handling and semantic hierarchy while Canvas supplies visible drawing. Typed SDK events identify flow revision, screen, component and action. Input values are transient event/render data; action graph nodes exclude keyboard-entered values. Hosts deliberately store business records or selected output nodes through separate APIs.

Sources: `src/engine/`, `src/renderer/`, `src/interface/`, `src/a11y/`, `src/kits/`, `src/extensions/`.

## 6. Workspace browser application

- The legacy studio uses plain ESM JavaScript, HTML and CSS in `apps/fluid-workspace/public/`.
- SDK imported through package public exports, served locally by the host; no framework build pipeline is required for the shell.
- Chat command bar, Canvas stage, screen graph/inspector, immutable revision restore, applet library, memory/task controls and generation diagnostics.
- Legacy studio generation lifecycle: selecting → generating → validating → activating → ready, with failure/cancellation and stale-operation guards.
- `fetch` for host requests, `AbortController` for cancellation, Web Workers for layout, `ResizeObserver` for viewport changes, browser event APIs for interaction.
- Useful-result timing ends after data readiness and two animation frames; model, validation and render durations are recorded separately. This is a completed-frame proxy, not GPU presentation telemetry.
- The separate React app in `apps/space-mango-web/` is the progressive Space Mango builder and uses host-held provider configuration; its interface has no model or key controls.

New React app builds use a LangGraph `StateGraph`: a blueprint node runs first, screen nodes generate one screen at a time, then a verifier checks button/event links, entity references and operation bindings. Focused repair nodes can fix the blueprint contract, regenerate a broken screen, or repair routes. The host streams blueprint and completed-screen events over SSE and checkpoints each stage in owner-scoped SQLite `app_build_runs`. Checkpoints expire after seven days and allow reload/stop recovery. A partial preview contains only completed screens; full validation remains the activation gate. Screen calls are sequential in this version. The graph uses no explicit provider completion-token limit; the canonical grammar, 8,192-character screen-intent bound, 2 MiB response transport cap and request deadlines still apply.

## 7. Agent and model connectivity

The SDK is model-neutral. The current live workspace connector is OpenRouter-compatible; a deterministic mock supplies repeatable test flows.

The host probes endpoint metadata, caches capability profiles for 60 seconds, and selects strict schema output or a named proposal-tool response. Completion requests require compatible provider parameters. Tool arguments are declarative proposals validated before use; they do not execute generated business tools.

The adapter supports bounded SSE assembly, cancellation, deadlines, finish-reason validation and sanitized attempt diagnostics (resolved model/provider, first event/token timing, token usage and failure category). Raw reasoning is not retained. Provider requests do not set an explicit completion-token limit; providers may still impose their own limits. The legacy correction path is permitted only when its request deadline has at least 3 seconds and 1.2 times the first attempt duration remaining.

The progressive app builder uses a per-stage deadline of 180 seconds by default, bounded to 180 seconds; `FLUID_AGENT_DEADLINE_MS` can change its per-stage deadline. Other legacy generation routes retain their own deadline defaults. A model's provider-side output cap and generation time vary by endpoint; compatibility does not imply a performance guarantee.

Sources: `agent.js`, `providers/openrouter.js`, `public/generation.js`.

## 8. Host server, operations and integrations

**Runtime:** Node.js, native ESM and `node:http`. The app declares Node >=20.12; native dependencies must also support the chosen Node/platform combination. Node built-ins supply crypto, filesystem access, URL/path utilities and request-scoped `AsyncLocalStorage`.

**Transport:** same-origin JSON HTTP APIs for sessions, applets, generation, catalog, actions, data, graph snapshots, memory, task context, migration and receipts. Static routes serve the React workspace from its Vite build with SPA fallback; the old `/assistant` page redirects to React. Local development listens on loopback port 8766. Render binds to `0.0.0.0`; Vercel uses a Node function adapter that awaits the same registered HTTP request listener without opening a listener socket. Both trust the checked request `Host` plus an HTTPS origin configured explicitly or derived from Vercel's deployment URL; neither trusts arbitrary forwarded host headers. Production state-changing browser requests require an Origin header.

**Deployment:** `vercel.json` builds the SDK and React client, serves Vite output statically, and sends API/Auth/OAuth paths through one Vercel Node function. `render.yaml` remains an alternate long-lived Node web service with a `/api/health` probe. Both require Supabase Auth or organization OIDC, workspace/resource Postgres URLs, a stable resource namespace and the built React client; no persistent local disk is needed when Postgres is active. Vercel pools default to one database connection per warm function instance (`FLUID_DATABASE_POOL_MAX` can override this); use Supabase Postgres pooler URLs and check the account's connection limits. Saved React apps, app-build checkpoints, collaboration records and messages use Postgres. Unsaved temporary sessions, OIDC session maps, Google connector tokens and active request bookkeeping remain process-local, so Supabase Auth is the supported React sign-in path and Google may need reconnection after a cold start. These deployment files are not evidence of hosted authentication, database acceptance or successful deployment.

**Tools:** local list/get/create/update/archive/export, typed reports and navigation. Host registration and revision-bound contracts authorize operations. Local writes use transactions, idempotency receipts and optimistic record versions. External writes have reconciliation paths; universal exactly-once execution is not guaranteed.

**Reports:** a bounded declarative query engine supports typed filters, timezone-aware date boundaries, grouping, numeric aggregates, sorting and explicit offset/limit. Results have separate view-model keys and metadata. It executes fixed host code, with no generated SQL or application code.

**Connected applications:** Google OAuth plus Google Tasks and Calendar REST APIs, constrained by granted scopes and host-enabled operations. The resource assistant adds read-only calendar metadata/events with account-qualified identity and paging; its local writes do not wait on provider reads. Credentials and authorization live in the host connector. Other apps require host connector implementations; arbitrary external applications are not automatically supported.

Sources: `server.js`, `report-query.js`, `google.js`.

## 9. Persistence and memory

The resource assistant uses PostgreSQL through `pg`, with scoped resources, grants, receipt/outbox transactions and independent applet bindings; see [the operating guide](RESOURCE_IMPLEMENTATION.md). The legacy studio continues using SQLite WAL mode through `better-sqlite3`. Calls are synchronous and can block the Node event loop during large work.

| Data | Storage / lifetime |
| --- | --- |
| Temporary sessions, data and graph adapters | Host/browser memory; temporary by default |
| Pinned applet definitions and graph snapshots | SQLite `applets` |
| Business records with versions/archive state | SQLite `records` |
| Reversible record/schema migration snapshots | SQLite `record_data_migrations` |
| Invocation/idempotency and reconciliation metadata | SQLite `action_receipts` |
| User-selected durable memory | SQLite `user_memories` |
| Active task goal/location/checkpoint | SQLite `task_contexts` |
| Progressive app-build blueprint, screens and resume state | SQLite `app_build_runs`, owner scoped, seven-day expiry |
| Schema migration bookkeeping | SQLite `workspace_schema_migrations` |

Flow definitions and runtime history remain separate data models even when stored in the same database row. Output graph values require expiry; expired values are denied/deleted and leave value-free tombstones. Hosts explicitly allowlist output retrieval for agent context. Workspace maintenance expires values and periodically compacts history; default graph metadata retention is 90 days.

Catalog reuse is bounded lexical matching with a short in-memory cache. There is no embedding model or vector index. Matching searches flow metadata/contracts, not business record values. Memory selection and task context are host-mediated.

## 10. Authentication and security boundaries

Optional single-organization OIDC uses `openid-client`, issuer discovery, authorization-code flow and organization claim checks. Auth sessions are process memory; OIDC identities select isolated database contexts. Google authorization is separate from workspace login. Deployment still needs identity-provider configuration and real denial/restart acceptance.

The host validates proposals, routes, capability names, bindings, data and graph ownership before commit. Same-origin and request protections are implemented in the host. Agent keys are not written into the database. Input values are excluded from runtime action history, but business records and explicitly stored output values may contain sensitive data by host design.

This is a single-process proof host. Durable auth sessions, secret-vault integration, multi-process coordination, broader deployment hardening and operational audit policy remain additional work.

## 11. Configuration

| Variable | Purpose / default |
| --- | --- |
| `PORT` | Workspace port; 8766 |
| `HOST` | Bind address for a long-lived server; loopback locally and `0.0.0.0` on Render. Vercel's function adapter does not open a server socket. |
| `FLUID_PUBLIC_ORIGIN` | Required production HTTPS origin; trusted for proxy-aware same-origin checks |
| `FLUID_WORKSPACE_DB` | SQLite path; `apps/fluid-workspace/data/fluid-workspace.sqlite` |
| `FLUID_AGENT_DEADLINE_MS` | Provider request deadline; progressive app-building defaults to 180,000 ms per stage, capped at 180,000 ms |
| `FLUID_GRAPH_HISTORY_DAYS` | Graph metadata retention; 90 days; 0 disables automatic pruning |
| `FLUID_OIDC_ISSUER`, `FLUID_OIDC_CLIENT_ID`, `FLUID_OIDC_CLIENT_SECRET` | Optional workspace identity provider |
| `FLUID_OIDC_REDIRECT_URI` | OIDC callback URL |
| `FLUID_OIDC_ORG_CLAIM`, `FLUID_OIDC_ORG_VALUE` | Organization allowlist claim/value |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI` | Optional Google connector configuration |
| `FLUID_OPENROUTER_API_KEY` | Host-held key for agent calls and benchmark scripts; React app-builder UI does not expose credentials |
| `FLUID_BENCH_MODELS`, `FLUID_BENCH_RUNS` | Benchmark model IDs and 1–20 repeats |
| `FLUID_BENCH_FORMAT`, `FLUID_BENCH_TARGET_MS` | Task/surface comparison; default task and 10,000 ms target |
| `FLUID_BROWSER_ENGINES` | Browser harness list; default chromium; supports firefox,webkit |

See the [workspace guide](../../apps/fluid-workspace/README.md) for callback configuration, operation contracts and exact setup instructions. Supply credentials through the environment/UI, never committed example files.

## 12. Development, testing and release

```sh
npm ci
npm run workspace
```

The workspace command builds the SDK, installs the host and React client's locked dependencies, typechecks/builds the React client, and starts the local server. SQLite's native module may need a compatible prebuilt binary or local native build toolchain.

| Command from repository root | Coverage |
| --- | --- |
| `npm test` | SDK build and Node test suite |
| `npm run test:workspace` | Separate app install and host/provider/compiler integration tests |
| `npm run smoke:package` | Build, TypeScript consumer, package contents, subpath/bundle checks |
| `npm run benchmark` | Local SDK benchmark |
| `npm --prefix apps/fluid-workspace run test:browser` | Synthetic-provider browser acceptance |
| `npm --prefix apps/fluid-workspace run benchmark:models` | Credentialed live twenty-task contract benchmark |
| `npm --prefix apps/fluid-workspace run evaluate:catalog -- --input ./catalog-eval.jsonl` | Host catalog reuse evaluation |

Browser setup: after installing workspace dependencies, run `npx playwright install chromium firefox webkit` from `apps/fluid-workspace`. Use `FLUID_BROWSER_ENGINES=chromium,firefox,webkit` for the full matrix. Outputs go to ignored `output/playwright/`.

GitHub Actions currently runs SDK tests and package smoke checks on Ubuntu with Node 20 and 22. A separate Node 22 job now defines PostgreSQL-backed resource acceptance and Chromium/Firefox/WebKit checks; its remote outcomes are not inferred from the local run. Package publication and production deployment are not automated here.

Latest recovery evidence: 39 SDK tests, 33 workspace tests, package checks and six browser configurations passed. Browser coverage uses synthetic provider responses, synthetic composition events, DPR 2 and Worker/main-thread paths. It does not certify native OS IME or installed Safari. One live Nemotron generation passed in 12.76 seconds excluding browser rendering; the under-ten-second target and live latency distribution remain unproven. See [recovery diagnosis and evidence](../strategy/AGENT_GENERATION_DIAGNOSIS.md).

## 13. Maintenance rule

Update this guide when adding/removing dependencies, changing module boundaries, storage, provider protocols, rendering/input behavior, configuration, deployment or verification commands. Keep the root README as the entry point, the workspace README as the operating guide and `MASTER_DOCUMENTATION.md` as the engineering record. Actual manifests, lockfiles and implementation remain the source of truth.


## Agent orchestration direction (2 November 2026)

The resource host adds exact `@langchain/langgraph` 1.6.0 and `@langchain/langgraph-checkpoint-postgres` 1.1.2 dependencies for a bounded resumable review/completion workflow. The official saver uses the host PostgreSQL pool in a separate execution schema. A fast constrained planner and direct host operations remain available. [ADR 0003](decisions/0003-agent-orchestration.md) and the [operating guide](AGENT_ORCHESTRATION.md) describe ownership, replay and limits. Langflow is not installed. No orchestration dependency enters SDK exports.
