# Agent Interface Runtime

Agent Interface Runtime is a browser-first, framework-neutral library for rendering compact, declarative screens. An agent describes a screen with a small intent grammar; the host application supplies data, handles input and actions, stores flows, and decides when to call an agent.

The proposed product direction is a fluid workspace built around **fluid interfaces, fast authorized actions, and durable memory with explicit contracts**, starting with personal productivity and extending to team workflows. The [project development principles](docs/strategy/PROJECT_DEVELOPMENT_PRINCIPLES.md) define the core user as SAM: a nontechnical person the product must adapt to. The [north-star and architecture plan](docs/strategy/NORTH_STAR_AND_ARCHITECTURE.md), [POC gap register](docs/strategy/POC_GAP_REGISTER.md), and [investor presentation outline](docs/strategy/INVESTOR_PRESENTATION_OUTLINE.md) distinguish current evidence from future targets. The ten-second target and connected personal-memory architecture are not implemented guarantees.

The [Wabi product inspection](docs/strategy/WABI_PRODUCT_INSPECTION.md) records interface observations and design implications for Space Mango, with direct evidence separated from recommendations and incomplete static analysis.

The [Space Mango social collaboration direction](docs/strategy/SPACE_MANGO_SOCIAL_COLLABORATION.md) adapts Wabi's task-centered social patterns to scoped task sharing and an in-task conversation. Collaboration controls now live in the React task workspace. Global people directories, direct messages, and calls remain deferred.

The [agentic flow fix list](docs/strategy/AGENTIC_FLOW_FIX_LIST.md) records work for chat-owned clarification and delegation, non-blocking app builds, and conflict-safe changes in joint app chats. App generation now plans first, pauses for essential missing details, and resumes from its saved draft; the remaining items are still target work.

The runtime is intended to reduce the amount of interface code an agent must generate and the number of layout choices it can make. It is **not** an HTML, CSS, React, or application-backend replacement. It renders a constrained component vocabulary on Canvas and provides a hidden DOM bridge for native text input and accessibility semantics.

The [complete technology stack](docs/architecture/TECH_STACK.md) covers dependencies, architecture, rendering, agent contracts, storage, authentication, configuration and verification.

For the next product phase, review the [proposed resource-centric architecture](docs/architecture/FLOW_RESOURCE_ARCHITECTURE.md) and [F00–F10 epic plan](docs/strategy/FLOW_RESOURCE_EPICS.md). They define an adaptive personal assistant, shared typed resources and portable applet contracts, with future multiuser boundaries. The [resource host module](apps/fluid-workspace/resources/README.md) now implements the bounded PostgreSQL resource model; the existing SQLite studio remains compatible. The browser SDK stays independent of storage and models. Inputs typed during a pending Worker layout are preserved when that frame activates.

The next Space Mango product architecture is documented in the [build-versus-adopt plan](docs/architecture/SPACE_MANGO_BUILD_VS_ADOPT.md) and [module boundaries](docs/architecture/SPACE_MANGO_MODULE_BOUNDARIES.md). The React/shadcn client routes app definitions, messages, collaboration, and generated entity data through the configured Postgres workspace/resource stores; local development also uses PostgreSQL. When configured, a LangGraph principle-curator subagent automatically extracts reusable product preferences from natural requests and corrections. The React workspace lets users inspect and remove principles; it does not require per-message Remember actions or a retrieval toggle. Graphiti remains off until separately configured, and hosted acceptance is pending.

Start the host with `npm run workspace`, then open [Space Mango](http://127.0.0.1:8766/). PostgreSQL is required for production; the [operating guide](docs/architecture/RESOURCE_IMPLEMENTATION.md) covers external database configuration or private local setup.

For Vercel, follow the [hosted configuration guide](apps/fluid-workspace/README.md#vercel-deployment), including both database URLs and `FLUID_AGENT_MODEL`. The adapter removes reserved `__vercel_path` and `__vercel_route` rewrite metadata before API query validation; ordinary caller query fields remain subject to each endpoint's allowlist.

The [React/shadcn workspace](apps/space-mango-web/README.md) owns the central prompt, task conversation, app generation/refinement, save/resume flow, and task screen. `npm run workspace` builds and serves it at the host root; use `npm run workspace:web` with the host running only when you want Vite hot reload at <http://127.0.0.1:5173>. The old `/assistant` page redirects to React while its `/api/assistant/*` endpoints remain available. Copy `apps/fluid-workspace/.env.example` to `.env.local` for server-side OpenRouter configuration. The provider key stays in the host process and is not exposed to the React client.

Space Mango opens with one centered task prompt. After you submit, the React workspace keeps the conversation beside the generated app, and the same central bar refines it. During generation, a compact app-icon progress card stays in the conversation; on narrow screens, the app preview stays available without taking over the view. Save and resume controls appear only after a task exists. The old assistant and studio pages redirect to the current home; their API routes remain available to the React workspace.

Agents can now discover the current grammar through scoped describe/validate tools or use the repository's [Flow interface skill](skills/flow-interface/SKILL.md). The [agent grammar guide](docs/architecture/AGENT_GRAMMAR.md) explains integration, versions, validation and custom composition. In the assistant settings, choose **Compose** to generate a custom Canvas surface over registered resource bindings; known navigation stays local. The skill requires host-provided tool/HTTP access and is not installed automatically.

The [grammar app experiment](docs/strategy/GRAMMAR_APP_EXPERIMENT.md) compares eight representative app surfaces with Wabi's observed and publicly described examples. Its fixtures run locally through the real parser, validator and Canvas runtime; they do not call a model or connect app services.

The assistant retains its fast constrained planner and now uses LangGraph.js for resumable review and selected-commitment completion. Choose the Execution mode in `/assistant`; the host persists task checkpoints, pauses before the write, rechecks permissions and executes through registered operation receipts. [Setup, APIs and recovery](docs/architecture/AGENT_ORCHESTRATION.md) document the bounded workflow. Langflow remains an optional future integration; the SDK stays framework-neutral.

For development with focused Sol/Luna agents, the [five-agent specification and implementation plan](docs/architecture/DEVELOPMENT_AGENT_SYSTEM.md) defines UX, orchestration, context/memory, operation and verification ownership. Each standalone skill includes strict task/result schemas and scoped context rules. These are repository development instructions, not additional runtime agents or an automatic model configuration.

F00's review is recorded in [ADR 0001](docs/architecture/decisions/0001-resource-runtime-baseline.md). The [F01 reference contracts](docs/architecture/FLOW_RESOURCE_CONTRACTS.md) define the first resource/operation/binding formats and their acceptance cases. These schemas are design artifacts and are not current package exports or workspace API payloads.

## Contents

For current live-generation limitations and next steps, see the [31 October diagnosis and recovery plan](docs/strategy/AGENT_GENERATION_DIAGNOSIS.md). The central `/assistant` app builder sends the model the complete V2 screen grammar and asks for a validated `SurfaceProposal` containing its screens, data fields, routes, and registered actions. The host negotiates strict schema output, a named proposal tool, or JSON-object output with the same schema embedded in the prompt; every response is compiled and validated before activation. JSON-object mode relies on host validation because the provider does not enforce the schema. This removes the TaskSpec CRUD layout as the ceiling for generated app interfaces. The host still limits real behavior to its registered local and connected operations; a grammar does not invent a backend or grant access. The root workspace also retains **Compiled task** for compact CRUD/report workflows.

- [How it works](#how-it-works)
- [Install and run](#install-and-run)
- [Fluid workspace proof app](#fluid-workspace-proof-app)
- [Unified Petri Kernel and Cloud Run SSE](#unified-petri-kernel-and-cloud-run-sse)
- [Fast Core App Builder, Actionable Blocks, Formulas & Live Connectors (v5.2.0)](#fast-core-app-builder-actionable-blocks-formulas--live-connectors-v520)
- [Quick start](#quick-start)
- [Intent grammar](#intent-grammar)
- [Data bindings and inputs](#data-bindings-and-inputs)
- [Actions and local routing](#actions-and-local-routing)
- [Flows, revisions, and patches](#flows-revisions-and-patches)
- [Host and agent integration](#host-and-agent-integration)
- [Runtime graph and persistence](#runtime-graph-and-persistence)
- [Canvas, input, and accessibility](#canvas-input-and-accessibility)
- [Workers](#workers)
- [App kits and extensions](#app-kits-and-extensions)
- [Security and limits](#security-and-limits)
- [V1 migration](#v1-migration)
- [Package exports](#package-exports)
- [Development and verification](#development-and-verification)
- [Development agent skills](#development-agent-skills)
- [Space Mango AI Studio ticket handoff](#space-mango-ai-studio-ticket-handoff)
- [Current limitations](#current-limitations)

## How it works

The SDK separates interface description from application behavior:

```mermaid
flowchart LR
  Host[Host application] -->|intent + view data| Flow[Flow Runtime]
  Flow -->|known screen| UI[Interface Runtime]
  UI --> Validate[Validate and parse]
  Validate --> Measure[Pretext prepares text]
  Measure --> Layout[LayoutSans places components]
  Layout --> Frame[Compiled frame]
  Frame --> Canvas[Visible Canvas]
  Frame --> Bridge[Hidden DOM input and accessibility bridge]
  Canvas -->|typed events| Host
  Bridge -->|typed events| Host
  Host -->|optional agent request| Agent[Host-selected agent]
  Agent -->|constrained proposal| Host
```

The host owns durable application state, API calls, credentials, action execution, persistence, and agent/model choice. The SDK makes no model or application-network calls. Known flow routes run locally without asking an agent for a new screen.

### Pre-DOM text and layout

The rendering path prepares content and computes geometry before drawing:

1. The V2 grammar is validated and parsed into typed component nodes.
2. Host-provided view data is bound to text and collection components.
3. Pretext prepares text using Canvas/OffscreenCanvas measurement and caches reusable glyph/segment widths. It avoids hidden-DOM layout measurement.
4. LayoutSans computes component placement using the prepared text data.
5. The Canvas renderer draws the compiled frame. It does not call `measureText()` to lay out the visible frame.

Prepared frames are cached by flow revision, screen, width, theme, view-model key/version, and collection page. The hidden DOM bridge is used for keyboard, IME, focus, and assistive-technology semantics; it does not determine visible component placement.

## Install and run

This repository is an ES module TypeScript package. In a checkout, install the locked dependencies, then build and run the checks:

```sh
npm ci
npm run build
npm test
npm run smoke:package
```

To try it from a separate local application before publishing, build this package and install the `.tgz` produced by `npm pack` as a local dependency. `prepack` runs the clean TypeScript build; the package exports point at the generated `dist/` files.

For the local agent comparison lab:

```sh
npm run chat
```

Open `http://127.0.0.1:8765/`. The lab can compare a model-produced V2 intent screen with HTML/CSS rendered in a sandbox. A model request requires a model ID and API key entered in the browser. The key is held in tab memory and sent through the localhost proxy; it is not saved by the page. Do not use the lab as a production agent connector.

Other repository commands:

| Command | Purpose |
| --- | --- |
| `npm run build` | Clean `dist/` and compile TypeScript. |
| `npm test` | Build and run Node tests. |
| `npm run smoke:package` | Type-check consumer imports, inspect package contents, report dependency-closure estimates, and build minified main/Worker consumer bundles to verify kit splitting. |
| `npm run benchmark` | Run the local Node parse/layout/render benchmark. Compare results on the same machine and runtime. |
| `npm run demo` | Run the command-line compatibility demo. |
| `npm run chat` | Start the localhost agent comparison lab and proxy. |
| `npm run visual` | Open the visual test page on macOS. |
| `npm run db:migrate` | Run `scripts/migrate-production.mjs` with `pg_advisory_lock` and SHA-256 `schema_migrations` verification. |
| `npm run codex:dispatch` | Dispatch a Codex CLI worktree task via `scripts/codex-dispatch.mjs` (`--ticket=... --branch=...`). |
| `npm run codex:review` | Run a read-only Principal Architect branch review via `scripts/codex-review.mjs` (`--branch=...`). |

## Fluid workspace proof app

`apps/fluid-workspace` is a separate host application that exercises the SDK as a task-oriented, fluid interface workspace. It starts with no sample applets. Describe a task to create a temporary multi-screen flow, refine it with another request, and pin useful flows for reuse. The resource-backed `/assistant` keeps its home prompt minimal, then places a private task conversation beside the generated canvas; task messages persist on the owner-scoped run. The right inspector shows screens, local routes, registered host actions, and immutable revisions; selecting a known route or screen stays inside the SDK.

Generated apps may declare bounded `aiTasks` in their blueprint. Each task provides concise instructions plus JSON-encoded input and output schemas; a named `ai.run` action invokes it through the host-configured model. Image forms use `input-'Food photo';photo;image`: users select a JPEG, PNG, or WebP image up to 3 MiB, and the host sends it only when that action runs. Images are transient. Validated results are available under `viewModel.aiTasks.<taskId>` and later tasks may map declared inputs from an earlier task's output. The generated app cannot choose a provider, model, endpoint, tool, or credential. Model calls require explicit user action. Tests use synthetic provider responses; live vision support depends on the configured model and has not been verified.

Start the local workspace:

```sh
npm ci
npm run workspace
```

Open [http://127.0.0.1:8766/](http://127.0.0.1:8766/). Configure the workspace Postgres URL before starting; the [local Supabase steps](#supabase-accounts-and-local-development) provide a separate development database. After `supabase:start`, `npm run workspace:local` builds and starts the host with that local environment. The script builds the SDK and React client, then installs host dependencies. The host requires Node.js 20.12 or newer. Local development binds to loopback; Vercel uses a Node function adapter and Render binds to `0.0.0.0`. Production requires HTTPS origin, authentication, Postgres configuration, and the React build. Temporary sessions remain process-local; saved app state, Google OAuth credentials and state, and build checkpoints persist in their configured stores. Saved applets appear in **My apps** and can be reopened after a new invocation or host restart.

Workspace **Settings** includes General, Connectors, and Privacy & Security. The catalog contains 13 services; Google Workspace is the only implemented adapter, and the other entries report that an adapter is still required. Google authorization and agent actions use the verified caller's connector instance. A collaborator's provider credentials are never borrowed from the app owner; shared app records follow the app's existing role permissions. In Postgres deployments, encrypted Google tokens and pending OAuth state are stored per verified caller, allowing callbacks to complete across serverless instances and cold starts. Local development keeps this state in memory.

### Deploy Space Mango

The repository supports both **Google Cloud Run + Cloud SQL PostgreSQL** (`cloudrun-service.yaml`, `cloudrun-worker.yaml`, Drizzle ORM `src/db/schema.ts`) and Vercel + Supabase Postgres (`supabase/migrations/`), keeping DDL parity across both environments. On Cloud Run, `cloudrun-service.yaml` configures `containerConcurrency: 500`, `timeoutSeconds: 3600` (60-minute SSE stream lifetime), `cpu: "2"`, `memory: 1Gi`, Cloud SQL Unix socket binding (`SQL_HOST`), and Secret Manager credentials; a standalone worker runs via `npm run worker` (`apps/fluid-workspace/worker.js`, `cloudrun-worker.yaml`). A Vercel static React build + Node function adapter and a Render Blueprint ([`render.yaml`](render.yaml)) remain configured as well.

Automated Git-to-Cloud-Run production delivery is wired in [`.github/workflows/deploy-production.yml`](.github/workflows/deploy-production.yml):
1. **Verify job**: Runs `npm ci`, `npm run build`, `npm test`, v5.1/v5.2 suites, `node scripts/run-evals.js --mode=offline`, and `node scripts/check-bundle-budget.js`.
2. **Deploy job**: Authenticates via keyless GCP Workload Identity Federation ([`scripts/setup-gcp-wif.sh`](scripts/setup-gcp-wif.sh)), opens Cloud SQL Auth Proxy, runs `npm run db:migrate` ([`scripts/migrate-production.mjs`](scripts/migrate-production.mjs) with `pg_advisory_lock` and SHA-256 `schema_migrations`), builds the multi-workspace [`Dockerfile`](Dockerfile), deploys `space-mango-worker`, and deploys `space-mango` as a `--no-traffic` canary verified on `/api/health` with automatic rollback on failure.

Postgres app-build checkpoints use an expiring, owner-checked lease so instances cannot resume and overwrite the same build concurrently. Apply the ordered migrations in [`supabase/migrations/`](supabase/migrations/) (through `202612030001_v53_lite_ontology.sql`, totaling 53 reconciled `public` tables in [`src/db/schema.ts`](src/db/schema.ts) plus `schema_migrations`) before deploying. Temporary sessions remain process-local; saved React apps, conversations, collaboration, Petri transitions, Space blocks/events, and hosted OAuth state/tokens use PostgreSQL.

### Supabase accounts and local development

New React-generated apps are saved automatically as soon as they are ready, before accepting data. Their stable ID is reused on retry/reopen; no Save step is required. The legacy studio's temporary sessions/Pin remain separate. [The data lifecycle](docs/architecture/APP_DATA_LIFECYCLE.md) defines the complete creation → record → refinement → recovery path.

The React shell supports email/password sign-in, signup, enabled social providers, and emailed password recovery with the official Supabase Auth SDK. Set `FLUID_SUPABASE_URL` and `FLUID_SUPABASE_PUBLISHABLE_KEY` in `apps/fluid-workspace/.env.local`, restart the host, and open [the React client](http://127.0.0.1:5173/). Add that origin and `http://127.0.0.1:5173/?auth=recovery` to Supabase Auth's URL settings. Enable social providers and configure their OAuth credentials in Supabase; see the [account setup guide](apps/fluid-workspace/README.md#supabase-sign-in). Only the public publishable/legacy anon key reaches the browser. The host verifies each access token before deriving account scope. Partial configuration fails startup; configure either Supabase or OIDC.

With `FLUID_WORKSPACE_DATABASE_URL`, app definitions, conversations, receipts, memories, tasks, build checkpoints and collaboration use Postgres. Each verified Supabase identity gets a private `ws_<hash>` schema. Generated operational records use the separate PostgreSQL ResourceStore. Default local startup requires the workspace PostgreSQL URL too; use `supabase:start` and `start:local` below. SQLite is retained only for explicit nonproduction test/recovery mode in the [archive](apps/fluid-workspace/archive/sqlite/README.md). The checked-in importer preserves SQLite sources and requires an explicit verified issuer/subject mapping for each database. Existing local data is not assigned to a cloud identity automatically; task-scoped sharing is available for saved React apps after Postgres is configured. The legacy studio does not offer Supabase sign-in; use the React shell.

For a separate local Auth/PostgreSQL stack, install Docker and run (build the SDK first with `npm run build` if this is a fresh checkout):

```sh
npm --prefix apps/fluid-workspace ci
npm --prefix apps/fluid-workspace run supabase:start
npm --prefix apps/fluid-workspace run test:supabase
npm --prefix apps/fluid-workspace run start:local
```

Start the React shell separately with `npm run workspace:web`. The pinned official CLI binds its Docker network to loopback and writes private `.env.supabase.local` while preserving hosted `.env.local`. Studio uses port 54323; local mail uses 54324. Local signup confirmation is disabled for development accounts. `supabase:status`, `supabase:env`, and `supabase:stop` inspect, regenerate local settings, or stop containers while retaining data. See the [host guide](apps/fluid-workspace/README.md) for prerequisites, account isolation and deployment limits.

### Optional single-organization OIDC

The workspace can require sign-in through one OpenID Connect issuer and accept users whose configured organization claim exactly matches one allowed value. Set all six variables before starting the server; partial configuration causes startup to fail:

```sh
export FLUID_OIDC_ISSUER="https://identity.example.com/tenant/v2.0"
export FLUID_OIDC_CLIENT_ID="your-client-id"
export FLUID_OIDC_CLIENT_SECRET="your-client-secret"
export FLUID_OIDC_REDIRECT_URI="http://localhost:8766/oauth/oidc/callback"
export FLUID_OIDC_ORG_CLAIM="tid"
export FLUID_OIDC_ORG_VALUE="your-organization-id"
npm run workspace
```

Register the redirect URI exactly with your identity provider. The issuer must use HTTPS; localhost HTTP is allowed for the development callback. Vercel resolves the request origin from `FLUID_PUBLIC_ORIGIN`, `VERCEL_PROJECT_PRODUCTION_URL`, or the current `VERCEL_URL`; Render uses the explicitly configured bare HTTPS `FLUID_PUBLIC_ORIGIN`. Requests must match both the trusted origin and request host. The workspace uses `openid-client` to validate RSA RS256 ID tokens, discovery, issuer, audience, expiry, nonce, and the exact organization claim before creating a login session. OIDC sessions are HttpOnly, SameSite=Lax cookies backed by process memory and expire after eight hours; a cold function may require a new sign-in. Production persistence uses the configured Postgres workspace/resource databases. See the [Vercel deployment guide](apps/fluid-workspace/README.md#vercel-deployment) or [Render guide](apps/fluid-workspace/README.md#vercel-deployment) for required settings and limits.

The legacy studio's **Mock** connector is deterministic and requires no key or network access. The React Space Mango app builder uses host-managed OpenRouter configuration; its interface does not ask the user to configure a model or key. A new app starts with a generated blueprint that assigns each screen its actions and entities. The host validates that contract before building screens, then inherits standard collection, typed form, report, navigation and empty-state blocks. A screen agent composes only screens marked custom or defaults that need repair; each completed screen streams into the preview. The LangGraph workflow checks links, screen reachability, and screen/data contracts including exact schema field identifiers, repairs the blueprint, affected screen, or routes, and activates the app only after the complete flow validates. Each build stage is checkpointed in the configured workspace store: PostgreSQL in production and local development. A new request can resume from the owner's latest unfinished checkpoint; in-memory execution state is per invocation. **My apps** opens a searchable gallery of saved apps and recent builds; completed apps save automatically and retain their app identity across reload. No explicit completion-token limit is sent, while provider limits and the V2 screen/transport validation limits still apply. The model defines the requested data and workflow; reusable defaults compile from those contracts without per-app templates. Compatible completed screens survive contract repair. Functional operations remain limited to the host's registered local and currently authorized Google capabilities; the model cannot invent a backend, connector, or permission. Ordinary reminders and one-off calendar monitoring retain the commitments assistant flow. The completed app and its initial conversation are saved automatically; subsequent app requests append revisions and messages. Reopen it through **My apps**. The legacy studio still offers explicit Pin for temporary sessions. **Delete saved app** removes that app and its records and conversation after confirmation.

The app's generic registered tools support list, get, create, update, archive, report, and CSV export operations over declared entity fields. The workspace sends only values allowed by the active action contract, and the host rejects undeclared action inputs. Malformed refinement surfaces are rejected before a provider call, and prompt context uses host-derived provider capabilities. Date fields accept real Gregorian dates in `YYYY-MM-DD` form; rollover values are rejected by the host. Required text inputs containing only whitespace are treated as empty. Non-empty typed choice lists are validated against field types, and invalid boolean strings or blank required booleans are rejected rather than silently stored as `false`. Intent can scope a search to a named collection and its declared fields, bind metrics to collection lengths, and read selections per entity; query text remains transient. Reports and exports use registered filter fields and the reserved `_query` input. These behaviors are described in the [workspace guide](apps/fluid-workspace/README.md). A limited Google Calendar/Tasks connector can read the primary calendar/default task list, create calendar events, fetch tasks, and mark tasks complete after OAuth consent and per-write confirmation. Its live OAuth behavior still needs an end-to-end run with real credentials. The app does not execute agent-provided SQL or code. The SDK remains model- and host-independent; the workspace is a separate package that imports the SDK through its public package entrypoint and General/Business kit subpaths.

TaskSpec local numeric fields can set `minimum`, `maximum`, and an optional positive `step`. The compiler emits a native range control, and the host enforces those bounds and increments on create/update. This is a generic data-entry primitive for workflows that explicitly need bounded values. See the [compiled-task contract](apps/fluid-workspace/README.md#compiled-task-generation-r03).

The legacy `/assistant` **Memory & goals** panel stores preferences, goals, and context separately from applet flows and business data; users select those items for one request. In the React task workspace, the optional Graphiti path instead learns only reusable project principles automatically, retrieves matching context when configured, and exposes principles for inspection/removal. That derived context is never authorization. Active task checkpoints can accompany refinements for their own flow. Personal memory and task context expire according to their configured retention, and forgotten/expired content is cleared. Temporary task context cannot survive a server restart; pin the applet to reopen its flow and checkpoint. See the [workspace storage and privacy notes](apps/fluid-workspace/README.md#storage-and-privacy-boundary) for endpoint and local-host limits.

Confirmed destructive schema changes in the workspace save a bounded recovery snapshot in the same transaction as the schema and record updates. That transaction uses the Postgres compatibility adapter; archived SQLite fixtures retain their original transaction behavior. Restoring a flow revision changes the active interface/schema only; it does not restore records. After switching back to the snapshot's exact source schema, use **Data Recovery → Restore data** to replace that applet's full record set, or **Forget** to delete the snapshot. Snapshots are limited to 25,000 records and 16 MiB. Temporary-session snapshots last only until the invocation process ends. Workspace operations run through `pg` and the owner-schema compatibility adapter. The archived SQLite test/recovery runtime uses `better-sqlite3` in-process.

For a new task, the workspace searches its host-owned saved-flow catalog before contacting the selected agent. It scores only flow names/summaries, screen labels, entity schemas, and action contracts; business records and action outputs are not used as retrieval text. A high-confidence match opens its currently saved revision and best matching screen without a model request. The host revalidates the offered flow/revision/screen, refreshes current data and connector permissions, and records catalog lookup time, candidate count, in-memory cache hits, and reuse hits in the session benchmark panel. Ranked results are cached in memory for up to 30 seconds and invalidated when saved flow revisions change. Low-confidence or unavailable matches continue through normal generation. Integration coverage checks exact selection, stale-head rejection, cache invalidation, ambiguity abstention, and lexical misses. Retrieval uses bounded lexical matching in this POC, so it can miss semantically related applets; the fixture does not establish real-world retrieval accuracy, and there are no user-specific permission scopes.

The workspace keeps request-scoped samples for provider attempts, server/client validation, completed Canvas render, action, and end-to-end time. It includes failed and discarded request counts, excludes local redraws, and tracks the latest 50 samples in the tab. OpenRouter generation percentiles are grouped by selected model and full/patch response mode; streaming attempts also report first-token p50/p95 when the provider supplies SSE content. Render percentiles use successful renders. React app builds run as host-managed background work and save durable checkpoints; the task composer stays available for bounded natural-language chat while generation continues, and the browser polls the saved draft for progress. The host activates the app after the complete flow validates. On Vercel, background work is bounded by the configured function duration and can be resumed from its saved checkpoint. Refinements still send a compact patch merged and validated against the saved surface. Provider calls have per-stage deadlines. Custom screen generation is bounded to three concurrent calls; app-build progress exposes call count, repairs, cumulative model time, and provider token usage when available. This telemetry does not establish live-model latency improvements.

Run the host integration tests with:

```sh
npm run test:workspace
```

For same-prompt live model comparisons, configure `FLUID_OPENROUTER_API_KEY` and `FLUID_BENCH_MODELS`, then run `npm --prefix apps/fluid-workspace run benchmark:models`. The suite reports validity, first-token and validated wall-time p50/p95, and ten-second target hit rate; it makes billable OpenRouter calls and does not measure browser rendering.

The package smoke check remains useful for verifying SDK public exports:

```sh
npm run smoke:package
```

## Unified Petri Kernel and Cloud Run SSE

Space Mango V5.1 introduces **`@space-mango/petri-kernel`** ([`packages/petri-kernel/`](packages/petri-kernel/)) and **`apps/fluid-workspace/modules/petri-runtime/`** to execute interactive agentic lanes, parallel Space builds, and resumable AG-UI SSE streams over PostgreSQL:

- **Kernel Scheduler & Token Rules (`packages/petri-kernel/src/`)**:
  - `scheduler.ts` (`193` lines): atomic `claimTransition` (`FOR UPDATE SKIP LOCKED`), lease-generation fenced `commitToken`, `executeTransition` with `AbortController` timeouts and upfront paid-lane entitlement checks, `checkJoin` for idempotent `join_commit`, and `sweepExpiredTransitions`.
  - `contracts.ts`: enforces the `<= 16 KiB` (`MAX_TOKEN_BYTES = 16_384`) pointer-only token rule (`assertTokenByteLimit`) paired with Postgres `CHECK` constraints; large outputs remain out-of-band behind `ArtifactPointer` `dataRef`.
  - `lanes.ts`: deterministic `<1ms` `L0_Dispatch` (`classifyUtterance` / `dispatchUtterance`), `ContextDiscovery` gate (`OntologyProvider.resolveContext` detecting competing definitions via `InterruptCard`), and 5 Agentic Lanes (`DIRECT_QA`, `SPACE_QUERY`, `PERMISSION_ADMIN`, `MEMORY_RETRIEVE`, `SPACE_BUILD`). `SPACE_BUILD` fans out Branch A (`ui_compile` → `LayoutInit`) in parallel with Branch B (`data_hydrate` per block, **3s connector SLA**) before converging at `join_commit`.
  - **4 Future-Tier Seams (`interfaces.ts` & `providers-default.ts`)**: `OntologyProvider` (`CatalogOntologyProvider` → Stage 3 Paid **NVIDIA Auto Ontology**), `ComputeRunner` (`ReadOnlyConnectorRunner` → Stage 2 Paid **Serverless Agent Notebooks** via gVisor + DuckDB/Polars), `AuthzProvider` (`PostgresRebacAuthzProvider` → **OpenFGA**), and `EntitlementGate` (`DefaultEntitlementGate` backed by `tenant_entitlements`).
- **Cloud Run AG-UI SSE & Command Transport (`apps/fluid-workspace/modules/petri-runtime/`)**:
  - `GET /api/v3/spaces/:spaceId/stream`: authorizes reads via `AuthzProvider`, emits `STATE_SNAPSHOT` on initial connect or replays `space_event_log` via `?after_seq=<n>` / `Last-Event-ID`, sends 20s `: heartbeat` frames (`X-Accel-Buffering: no`), and immediately emits `ACCESS_REVOKED` and closes the stream if access is revoked mid-stream.
  - `POST /api/v3/spaces/:spaceId/command`: handles `ui_mutation` (optimistic CAS on `space_blocks` → `409 VERSION_CONFLICT` or `STATE_DELTA`), `confirm_operation` (bound permission approvals or interrupted build resume), and `dispatch_utterance`.
  - `pg-fanout.js` (`createPgNotifyFanout`): holds at most **1 dedicated `LISTEN space_events` PostgreSQL connection** per Cloud Run instance across up to `500` concurrent SSE subscribers (`cloudrun-service.yaml`), backing both `router-petri.js` and `apps/fluid-workspace/worker.js` (`startPetriWorkerLoop`).
  - V3 telemetry and ephemeral storage reuse the process Cloud SQL pool when configured. With `FLUID_WORKSPACE_DATABASE_URL`, their shared fallback pool is cached by URL and capped at five connections per process.
- **Feature Flags & Runtime Guards**:
  - `PETRI_KERNEL_V1_ENABLED`: enabled by default; set to `'0'` to disable Petri runtime routes and worker polling.
  - `ALLOW_LOCAL_PYTHON_SANDBOX`: unset/`'0'` in production; [`runtime-sandbox.js`](apps/fluid-workspace/modules/v3/runtime-sandbox.js) fails closed with `503 SANDBOX_ISOLATION_REQUIRED` in production unless an isolated `ComputeRunner` or explicit opt-in is configured.

## Fast Core App Builder, Actionable Blocks, Formulas & Live Connectors (v5.2.0)

Space Mango `v5.2.0` upgrades [`@space-mango/spec`](packages/space-spec/), the Core App Builder, actionable Desk blocks, live connector sync, and `v4.0` Remix:

- **3-Zone Intent Gate ([`intent-gate.js`](apps/fluid-workspace/modules/v3/intent-gate.js)) & Two-Stage Low-Token Builder ([`builder.js`](apps/fluid-workspace/modules/v3/builder.js))**:
  - `classifyChatBuildIntent` applies `<1ms` Zone 0 hard disqualifiers (`non_build` for questions, prose/code artifacts, memory/routine/share commands, and single-row entries), `reuse_existing` & `explicit_evolve` checks, `<1ms` Zone 1 `explicit_build` direct dispatch, and a `<=250ms` `<=150`-token Hydrogen (`ThinkingLevel.LOW`) Zone 2 router emitting a 1-click `"Shape into a Space"` `action_card` for implicit multi-part goals.
  - `synthesizeSpaceFast` pairs `generatePrunedBlockCatalog` (`<= 2,400` chars, `>70%` catalog reduction), `CompactBlueprint` tuple expansion ([`compact-blueprint.ts`](packages/space-spec/src/compact-blueprint.ts)), `recallUnifiedContext` (`<= 800`-char bi-temporal + dual-grant memory injection), 1-shot targeted Zod repair, `summarizeSpaceOutline` (`<= 1,200` chars = `-80%` edit tokens), recursive `children[]` container normalization, and Petri `layout_init` → `block_patch` SSE streaming (`emitPetriLayoutInit`, `emitPetriStageBPatch`).
- **Safe Formulas & `$0`-Token Deterministic Actions**:
  - [`formula.ts`](packages/space-spec/src/formula.ts) evaluates `SpaceFieldDefinition.formula` expressions via a zero-eval recursive-descent AST (`validateFormulaSyntax`, `evaluateFormula`, `round`/`min`/`max`/`abs`/`coalesce`/`if`/`days_until`).
  - [`actionRunner.ts`](apps/space-mango-web/src/features/v3-desk/desk/actionRunner.ts) executes 5-kind `SpaceActionStep` pipelines (`set_fields`, `increment_field`, `create_record`, `navigate_card`, `sync_connector`) deterministically at `$0` LLM cost.
  - Actionable blocks: DB-persistent [`ChecklistBlock`](apps/space-mango-web/src/features/v3-desk/blocks/checklist/index.tsx), 1-tap [`QuickLogBlock`](apps/space-mango-web/src/features/v3-desk/blocks/quick-log/index.tsx) presets, [`ChartBlock`](apps/space-mango-web/src/features/v3-desk/blocks/chart/index.tsx) `aggregate` (`sum`/`count`/`avg`/`min`/`max`) + `dateBucket` (`none`/`day`/`week`/`month`), and [`KanbanBoardBlock`](apps/space-mango-web/src/features/v3-desk/blocks/kanban/index.tsx) HTML5 drag-and-drop + inline `+ Add`.
- **Unified 13 OAuth Connector Sync & Full `v4.0` Remix**:
  - `SpaceQueryDefinition.connectorSource` and [`query-connector.js`](apps/fluid-workspace/modules/v3/tools/query-connector.js) unify dispatch across all 13 OAuth catalog adapters (`applyFieldMap`, `normalizeConnectorItems`, `capOutputTo4KiB`), powering `$0`-LLM `POST /api/v3/spaces/:spaceId/queries/:queryId/sync` (3s SLA + `STATE_DELTA`) and `ReadOnlyConnectorRunner` Petri hydration (`router-petri.js`).
  - [`space-sharing.js`](apps/fluid-workspace/modules/v3/store/space-sharing.js) & [`ShareSheet.tsx`](apps/space-mango-web/src/features/v3-desk/desk/ShareSheet.tsx) deliver full `v4.0` `remixFromShareToken` (preserving `docs`/`actions`/`aiTasks`/`version: '4.0'` + optional `includeStarterRecords`), populated `/s/:token` previews (`resolveShareToken`), non-revoking share links (`revokeExisting = false` default), and `editor`/`member`/`viewer` card ACLs.

## Quick start

Register the event names that the UI may emit, create a flow, then render its first screen into a Canvas context:

```ts
import {
  ActionCapabilityRegistry,
  FlowRuntime,
  InterfaceRuntime
} from 'zero-dom-virtual-layout';
import { GENERAL_APP_KIT } from 'zero-dom-virtual-layout/kits/general';
import { BUSINESS_APP_KIT } from 'zero-dom-virtual-layout/kits/business';

const actions = new ActionCapabilityRegistry();
actions.register('customers.summary');
actions.register('customers.back');

const flow = FlowRuntime.create(
  'customers',
  [
    {
      id: 'home',
      title: 'Customers',
      intent: "card-[ heading-'Customers';1 search-'Find customers';query list-'Recent customers';viewModel.customers row-[button-'Open summary';customers.summary;primary] ]"
    },
    {
      id: 'summary',
      title: 'Summary',
      intent: "card-[ heading-'Customer summary';2 box-'Select a customer in the host application.' button-'Back to customers';customers.back;secondary ]"
    }
  ],
  [
    { from: 'home', event: 'customers.summary', to: 'summary' },
    { from: 'summary', event: 'customers.back', to: 'home' }
  ]
);

const canvas = document.querySelector<HTMLCanvasElement>('#app')!;
const accessibilityHost = document.querySelector<HTMLElement>('#a11y')!;

const ui = new InterfaceRuntime({
  flow,
  kits: [GENERAL_APP_KIT],
  actionCapabilities: actions,
  onEvent(event) {
    // The host decides what every action means and whether to call an API.
    console.log('Interface event:', event);
  },
  onScreenChange(screenId) {
    console.log('Active screen:', screenId);
  }
});

ui.renderScreen(canvas.getContext('2d')!, 'home', {
  containerWidth: 420,
  viewportHeight: 640,
  viewModel: {
    customers: [{ name: 'Ada Lovelace' }, { name: 'Grace Hopper' }]
  },
  accessibilityHost
});
```

`InterfaceRuntime` does not automatically install pointer listeners. The host should translate browser pointer coordinates into the logical Canvas coordinates and call `handlePointerClick`:

```ts
const viewportHeight = 640;
canvas.addEventListener('pointerup', (event) => {
  const rect = canvas.getBoundingClientRect();
  const currentFrame = ui.getCurrentFrame()!;
  const x = (event.clientX - rect.left) * currentFrame.containerWidth / rect.width;
  const y = (event.clientY - rect.top) * viewportHeight / rect.height;
  ui.handlePointerClick(x, y);
});
```

Use the latest frame if the viewport changes. If the host scrolls the Canvas content, call `ui.setScrollTop(scrollTop)`; pointer `y` remains in viewport coordinates and the runtime accounts for its scroll offset during hit testing.

## Intent grammar

Intent is a compact string, not executable code. Components are written left to right, with positional fields separated by semicolons. Containers use matching brackets. Quoted fields may use single or double quotes; escape quotes, backslashes, and grammar delimiters in quoted text.

```text
primary-[ heading-'Add a check-in';1 input-'Date';checkin_date;date button-'Save check-in';checkin.save;primary ]
supporting-[ heading-'Recent trend';2 chart-'line';'Pain score';viewModel.checkins.score ]
secondary-[ button-'View history';checkin.history;secondary ]
```

Whitespace and newlines may be used to make a screen easier to read. The parser rejects unknown tokens, malformed fields, unmatched brackets, and invalid values instead of rendering a partial screen.

### Components

The first-party component manifest in `COMPONENT_GRAMMAR` and positional values in `COMPONENT_ARGUMENT_ENUMS` drive prompt text, validation, and JSON Schema metadata. `ComponentRegistry.agentGrammar()` adds only host-allowed typed extensions to `createLayoutAgentPrompt()` and `grammarJsonSchema()`. Required enum fields cannot be empty. The host must still validate its own bindings and enabled actions. The workspace's [scoped discovery API](docs/architecture/AGENT_GRAMMAR.md) marks components unavailable when their necessary data, sources or handlers are missing.

Generated app identity uses the separate `appIcon` proposal field, selected from the imported Space Mango icon catalog and persisted with the saved app. The supplied 100 app-purpose icons are archived under `apps/space-mango-web/design-libraries/space-mango-100-icons/`; their names map one-to-one to the existing 100 catalog IDs. The active catalog remains the optimized set under `apps/fluid-workspace/public/assets/app-icons`, staged at `/assets/app-icons/`. The exact brand library is archived at `apps/space-mango-web/design-libraries/space-mango-exact-icons/`. The app-wide mango-with-orbit mark is the centered transparent `apps/space-mango-web/public/brand/space-mango-orbit.png`, used by the header, home, sign-in, assistant identity and favicon. Neither library supplies in-screen grammar glyphs.

| Family | Intent form | Notes |
| --- | --- | --- |
| Structure | `card-[ ... ]`, `primary-[ ... ]`, `supporting-[ ... ]`, `secondary-[ ... ]` | Card-like regions with default, main-task, supporting-context, or optional-content emphasis. Legacy cards remain valid; if semantic sections are used, exactly one primary is required. Put primary first; roles map to trusted theme treatments and named accessibility groups, not pixel styling. |
| Structure | `row-[ ... ]`, `col-[ ... ]` | A `row` stays horizontal when each child can get 220px plus its share of the gaps; otherwise it stacks. `col` always stacks. |
| Structure | `divider` | Horizontal separator. |
| Text | `heading-'Title';1` | Heading level is 1–6. |
| Text | `box-'Description'` | Text surface. |
| Text | `badge-'Active';success` | Variants: `success`, `warning`, `danger`, `info`, `neutral`. Variant is optional. |
| Action | `button-'Save';customer.save;primary` | Variants: `primary`, `secondary`, `danger`, `ghost`; variant is optional. The action name must be enabled by the host. |
| Action | `link-'Details';customer.open` | Emits the named action; it does not navigate to an arbitrary URL. |
| Input | `input-'Check-in date';reported_on;date` | Fields: placeholder, field key, optional input type (`text`, `number`, `email`, `password`, `date`, `image`). Date inputs emit an ISO `YYYY-MM-DD` string. Image inputs open the native picker from the Canvas control and emit a transient JPEG, PNG, or WebP data URL up to 3 MiB; hosts decide whether to send or retain it. |
| Input | `range-'Pain score';pain;0;10;4;1` | Label, numeric field key, minimum, maximum, initial value, and optional positive step (default `1`). Emits a numeric input event and exposes native slider semantics. |
| Input | `textarea-'Notes';notes` | Multiline field: placeholder and field key. |
| Input | `search-'Find customer';customer_query;viewModel.customers;'name,email'` | Search field: placeholder and field key, with an optional declared collection and filter fields. Without a field list, all declared scalar fields in that collection are searched. |
| Input | `checkbox-'Enabled';enabled;true` | Fields: label, field key, initial checked state (`true` or `false`). |
| Input | `toggle-'Notifications';notifications;false` | Fields: label, field key, initial checked state (`true` or `false`). |
| Input | `select-'Plan';plan;'Free,Pro,Enterprise'` | Fields: label, field key, comma-separated options. |
| Navigation | `tabs-'section';'Overview,Activity'` | Fields: field key and comma-separated tab names. |
| Content | `list-'Recent';viewModel.customers` | Fields: label and a `viewModel` binding. Lists page locally. |
| Content | `table-'Accounts';viewModel.accounts;'name,status'` | Fields: label, binding, and comma-separated exact field identifiers; display labels do not rename fields. Snake/camel field keys receive readable headers while their binding keys remain exact. Tables page locally. |
| Data | `metric-'Accounts';'{{viewModel.customers.length}}'` | Label, value and optional delta; values and deltas can bind to host view-model paths. |
| Data | `progress-'Usage';40;100` | Label, current value, and maximum value. Maximum must be positive. |
| Data | `chart-'bar';'Revenue';viewModel.revenue` | Chart type is `bar`, `line`, or `donut`; data comes from a view-model binding. |
| Dialog | `dialog-'Confirm';'Delete this customer?'` | Inline information surface. |
| Dialog | `dialog-'Confirm';'Delete this customer?';customer.delete.cancel` | Add a registered close event to make the dialog modal and closable. |
| Icon | `icon-book;'Books'` | Bundled Lucide vector from the General kit for small in-screen glyphs. Omit the label for decoration. `ICON_NAMES` exposes the supported names; unknown names and remote SVG are rejected. |
| Resource | `resource-'image';'Customer avatar';avatar_123` | The host resolves the resource ID. The SDK does not fetch it. |
| Extension | `custom-rating;'{"value":4}'` | JSON props for a registered, host-owned component extension. Hosts can publish a strict prop schema for each allowed extension. |

Avoid putting dimensions, CSS, HTML, JavaScript, unregistered actions, or secrets in intent. Geometry is computed by the runtime; app-specific behavior stays in the host.

### App appearance

One short app line, such as `"theme": "linen"`, selects a complete trusted appearance. Presets are `linen` (warm editorial), `studio` (spacious plum), `mono` (crisp neutral), plus `mango`, `paper`, `forest`, and `midnight`. All seven profiles coordinate typography, spacing, corners and surface treatment as well as color; all screens inherit the choice. Primary regions use a quiet tinted surface and a visible accent boundary, supporting regions use the normal surface, and secondary regions recede to the page surface. These treatments come from the preset, so semantic roles never introduce arbitrary styling. Preset action geometry reserves at least 44 pixels of height, and existing responsive layout rules still control wrapping. When initial host generation omits the field, books/libraries select Linen, music/creative apps Studio, and health/log/utility apps Mono; other subjects retain Mango. Explicit presets win. SDK `APP_THEME_PRESETS` and `APP_THEME_SCHEMA` generate the host's SurfaceProposal, TaskSpec and progressive blueprint theme contracts. `grammarJsonSchema()` advertises the same app metadata, while screen intent strings contain content and actions.

```ts
import { InterfaceRuntime, type AppThemePreset } from 'zero-dom-virtual-layout';
const preset: AppThemePreset = 'linen';
const runtime = new InterfaceRuntime({ flow, appTheme: preset });
```

Keyed refinement accepts a preset, or null/omission to retain the current appearance. `themesByRevision` persists in the configured workspace store (Postgres in production and local development), so save/reopen/restore retain themes independently of records and permissions. Existing states without metadata remain Midnight. Arbitrary CSS, fonts, scripts and remote URLs are not accepted. First-party controls consume tokens; host extensions own their own rendering. SDK callers can also use `appLayoutTheme()` and `appRenderTheme()` separately. Use `appTheme` to keep measurement and painting synchronized. A preset changes the design system, while the agent still chooses the screen composition.

For a visual comparison, serve the repository root after `npm run build` (for example `python3 -m http.server 8799 --bind 127.0.0.1`) and open [the appearance preview](http://127.0.0.1:8799/examples/app-appearance.html). It uses illustrative local fixtures and logs button events; it does not call a model or save records. Icons are a bundled 21-name subset of Lucide with no added SDK dependency or network request; attribution ships in `THIRD_PARTY_NOTICES.md`.

### Data bindings and inputs

Text-bearing fields may interpolate scalar values with `{{viewModel.path}}`:

```text
heading-'Welcome, {{viewModel.user.firstName}}';1
```

Lists, tables, and charts use a binding path without braces:

```text
list-'Recent';viewModel.customers
table-'Invoices';viewModel.invoices;'Number,Status,Total'
chart-'line';'Monthly revenue';viewModel.revenue
```

Hosts may bind a list or table to any declared entity collection (`viewModel.orders`) and a chart to one of its typed scalar fields (`viewModel.orders.total` or `viewModel.orders.status`). Scalar field paths over arrays project that field from each record; charts plot numeric values and aggregate categorical values. Metrics can bind to collection lengths or declared scalar values. A scoped search filters only its declared collection and fields for the active screen; search values stay transient in the workspace client. Each collection's selection is available as `viewModel.selectedItems.orders.<field>`. The host validates each path, search selector, and table column against the active entity schema before it accepts the flow. It does not synthesize global `count` or `chart` aliases from an arbitrary first entity.

The host passes data through `renderScreen({ viewModel })`. When mutable data changes, render again and either pass a fresh immutable object or increment `viewModelVersion`. The cache uses the explicit version when supplied and otherwise uses the view-model object identity, so in-place mutations require a version change. This avoids serializing large collections on every render.

Hosts whose collections load asynchronously can pass the exported `ViewDataSource<T>` envelope at the bound collection path. Existing callers may continue to pass arrays directly; they are treated as ready data.

```ts
import type { ViewDataSource } from 'zero-dom-virtual-layout/interface';

type Order = { number: string; status: string };
let orders: ViewDataSource<Order[]> = { status: 'loading' };

ui.renderScreen(ctx, 'orders', {
  containerWidth: 420,
  viewModel: { orders },
  viewModelVersion: 'orders-request-1'
});

// When the host request resolves, pass a fresh model and advance its cache version.
orders = { status: 'ready', data: [] }; // Explicit loaded-but-empty state
ui.renderScreen(ctx, 'orders', {
  containerWidth: 420,
  viewModel: { orders },
  viewModelVersion: 'orders-request-2'
});
```

The envelope variants are `{ status: 'loading' }`, `{ status: 'missing' }`, `{ status: 'error', message? }`, and `{ status: 'ready', data }`. A ready empty array is rendered as an empty state. Lists, tables, and charts draw a bounded, wrapped message using their kit's text measurement path, and project the message into the hidden accessibility bridge; error messages use the public-facing text provided by the host (capped at 160 characters). Missing bindings, pending requests, failed requests, loaded-empty collections, and populated collections therefore remain distinct. A malformed non-array collection produces a visible data error instead of silently appearing empty. The SDK regression suite exercises all five states on Canvas component records and accessibility status nodes. Text interpolation for a non-ready value remains blank; hosts should bind async collections to the collection components when they need state feedback.

Input changes are emitted to `onEvent` as typed `input` events. A tab change uses `kind: 'input'` and `name: 'navigation'`; range controls emit numeric values, text/select/search controls emit strings, and toggles/checkboxes emit booleans. Collection paging uses `kind: 'navigation'` and `name: 'collection.page'`. Selecting a list item or table row emits `kind: 'selection'`, `name: 'collection.select'`, the selected item in `value`, and the collection path plus absolute row index in `payload`. The runtime keeps current input and selected-row feedback transiently so it can redraw the active screen, but it does not persist them in the flow graph. For state that must survive navigation or reload, the host should own that state and pass it back in `viewModel`.

List and table rendering uses explicit local paging rather than dropping the rest of the data. The current defaults are 8 list items and 6 table rows per page. Binding slices the requested page before row normalization and text measurement; the frame keeps `totalItems`, `page`, and `pageSize` for pagination. Collection controls emit `collection.page`. Hosts can also pass `collectionPages` keyed by component ID when rendering. Canvas rows are selectable by pointer; the hidden DOM listbox and table rows support click and keyboard selection.

## Actions and local routing

An action name is an event capability, not executable behavior. Register only the names the current application is prepared to handle:

```ts
const actions = new ActionCapabilityRegistry();
actions.register('customer.create');
actions.register('customer.open');
actions.register('dialog.close');
```

Button, link, and modal-close event names must be registered and enabled. If they are not, the runtime fails closed and can report the violation through `onPolicyViolation`. The host receives events and decides whether to call an API, update app state, show an error, or ignore the request.

Hosts with asynchronous actions can set `shouldRouteActionLocally` to return `false` for tool-backed button events. The runtime records the action and sends it to `onEvent` without changing screens. After the host confirms success or failure, it calls `dispatchHostEvent()` with the matching result event. Pass through the original action's `revisionId`, `screenId`, and `invocationId`; the runtime delivers stale result metadata to `onEvent` but refuses to route if the flow revision or active screen has changed. An un-routed `.failed` result leaves the current screen in place and does not request an agent flow patch; other missing routes may still request one when extensions are enabled. Events handled as pure local navigation can keep the default immediate routing behavior. The SDK suite verifies that a host-backed save stays on the form while pending, stays there after an un-routed failure without an agent request, navigates only after the saved success event arrives, and ignores stale or duplicate success results without routing twice.

Events include `kind`, `name`, `screenId`, `revisionId`, and usually `componentId`. Action and submit events also carry a unique `invocationId`, which hosts can use to correlate the result with its value-free action-history node. Input events include the `fieldKey`, changed `value`, and available `values`; those values are transient host event data. Action events may include active field values so the host can validate a submission. Do not treat agent-generated labels or values as authorization to perform an action.

The workspace host derives versioned input/output/effect contracts from registered flow bindings and its entity schema. It exposes them from `/api/sessions/:id/contracts` and `/api/applets/:id/contracts`. Local writes reserve a value-free receipt before executing, then commit the record mutation and completed receipt status in the configured workspace transaction (PostgreSQL by default; SQLite only in explicit archived test/recovery mode). Replays return the existing outcome without repeating a completed write, and uncertain outcomes have an explicit reconciliation path. Record updates and archives require an expected resource version. After inspecting records, a user can explicitly mark a stuck receipt as completed or not applied; this lets the workspace recover without blind replay. These guarantees apply to the workspace's adapter; an external host must define its own permission checks, idempotency behavior, and recovery contract for each provider.

Known routes are resolved locally:

```ts
const routes = [
  { from: 'home', event: 'customer.open', to: 'customer-detail' }
];
```

When a host API completes asynchronously, it can publish a named result event only after it has a result:

```ts
// `action` is the original action event captured by the host before its API call.
ui.dispatchHostEvent({
  kind: 'custom',
  name: 'customer.create.succeeded',
  invocationId: action.invocationId,
  revisionId: action.revisionId,
  screenId: action.screenId,
  componentId: action.componentId,
  payload: { customerId: 'cus_123' }
});
```

If a matching saved route exists, the runtime redraws that screen locally. A `.failed` result event can route to a recovery screen; without such a route, the current form remains active. The host still owns the result data and must decide what to provide in the next `viewModel`.

## Flows, revisions, and patches

`FlowRuntime` stores named screens and event routes in a V2 `FlowDocument`. Each document has immutable revisions; branches point at revisions. A patch, restore, or new branch changes a branch head or creates a new revision without rewriting earlier revisions.

```ts
const flow = FlowRuntime.create('checkout', screens, routes, {
  canExtend: (patch) => hostPolicyAllows(patch)
});

const firstRevision = flow.currentRevision();
flow.createBranch('experiment', firstRevision.id);
const restored = flow.restore(firstRevision.id, 'main', 'Restore stable checkout');
```

Use `flow.snapshot()` to obtain a portable JSON-compatible document. `FlowCodec` validates and converts between JSON and a line-oriented text format:

```ts
const jsonText = FlowCodec.toJSON(flow.snapshot(), true);
const restoredDocument = FlowCodec.fromJSON(jsonText);

const flowText = FlowCodec.toText(flow.snapshot());
const sameDocument = FlowCodec.fromText(flowText);
```

`FlowPatchCodec.toText()` and `.fromText()` handle compact patches. Intent blocks are preserved, including escaped `end-intent` and leading backslash lines. Applying an agent patch requires both flow-level `canExtend` permission and interface-level policy approval.

Example patch text:

```text
!agent-interface-patch 2
summary "Add a customer summary screen"
screen "summary" "Customer summary"
intent
card-[ heading-'Customer summary';1 box-'Summary data is provided by the host.' ]
end-intent
routes
route "home" "customer.summary" "summary"
end-patch
```

Flow JSON/text documents are portable definitions; the SDK does not choose a file path or save them to disk. The host decides where and how to store them.

## Host and agent integration

The runtime deliberately does not depend on an agent provider. When an active route is missing or unhandled and `allowAgentExtensions` is enabled, `onIntentNeeded` receives a request containing the flow/revision/screen identifiers and safe source-event metadata. It does not include field values or the source event's payload.

The host may then:

1. List eligible flows using its `FlowCatalog` adapter.
2. Call its chosen agent with `buildFlowDecisionPrompt()` or `LAYOUT_AGENT_SYSTEM_PROMPT` plus `grammarJsonSchema()`.
3. Validate the response using `validateAgentFlowDecision()`.
4. Load a selected, host-offered flow or review a proposed flow under host policy.
5. Apply a constrained `FlowPatch` with `ui.applyAgentPatch()` only after authorization.

Example provider-neutral decision check:

```ts
const offered = await catalog.list();
const answer = await chosenAgent.complete(buildFlowDecisionPrompt(offered));
const decision = JSON.parse(answer);

const checked = await validateAgentFlowDecision(decision, offered, {
  actions,
  requireRegisteredActions: true,
  authorizeProposal: (document) => hostPolicyAllowsNewFlow(document)
});

if (!checked.valid) throw new Error(checked.issues.join(' '));
// The host now loads the selected flow or separately reviews/stores the proposal.
```

The callback in this example is host pseudocode; the SDK provides no provider client, credentials store, network request, or automatic retry policy.

## Runtime graph and persistence

Flow definitions and runtime history are separate. Pass a `FlowGraphRuntime` when the host needs active-flow continuity and action/output history:

```ts
const graph = await FlowGraphRuntime.open(hostStorageAdapter, actions);
const ui = new InterfaceRuntime({ flow, graph, actionCapabilities: actions, kits: [GENERAL_APP_KIT, BUSINESS_APP_KIT] });
await graph.purgeExpiredOutputs();
const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
await graph.compactHistory(cutoff); // apply the host's chosen retention policy
```

`FlowGraphStorageAdapter` is implemented by the host and must provide atomic compare-and-swap commits. `compactHistory(olderThan)` removes older action, selection, and tombstone history while preserving the active flow and action provenance needed by retained outputs. Purge expired values before compacting so their tombstones follow the same host retention cutoff. Choose a cutoff that matches the host's audit and privacy policy; compaction is explicit and is not scheduled by the SDK. The Fluid workspace host schedules it daily with a 90-day default; set `FLUID_GRAPH_HISTORY_DAYS=0` to disable automatic pruning or choose a different positive day count. Each mutation still clones, validates, and commits the complete graph snapshot, so persistent hosts should compact periodically as history grows. `InMemoryFlowGraphStorageAdapter` is for demos and tests; it does not survive a process restart.

The graph records:

- The active flow, revision, screen, and screen IDs.
- Action metadata: action name, flow/revision/screen/component IDs, and timestamp. It never contains typed input values.
- Flow selection nodes and action-to-selection edges.
- Host-provided JSON output nodes with source action IDs and required expiry timestamps.
- Value-free tombstones after output expiry.

Output values are not automatically added to an agent prompt. The host explicitly chooses IDs and passes an allowlist when calling `graph.retrieveOutputs(ids, allowedIds)`. Expired values are denied and purged into tombstones. Stored outputs default to a 1 MiB per-value size limit. The host remains responsible for deciding which values are appropriate to persist or share.

The Fluid workspace host caps a persisted graph snapshot at 16 MiB of serialized UTF-8 JSON. Its graph seed, graph commit, and session pin requests accept up to 21 MiB for the snapshot plus wrapper; other JSON write requests remain capped at 5 MiB. The host also requires valid UTF-8 JSON, rejects non-finite numbers, and caps nesting at 80 levels and parsed values at 250,000 per ordinary request or 1,000,000 per graph request. This permits several maximum-sized output values in one snapshot within a bounded request. It does not remove the host's full-snapshot clone, validation, and write costs as graph history grows.

The in-memory catalog `InMemoryFlowCatalog` provides a small test/demo implementation. Production applications should provide their own `FlowCatalog` backed by the same policy-controlled store used for saved flows.

## Canvas, input, and accessibility

Canvas is the visible renderer. The host provides the canvas context and logical `containerWidth`; `viewportHeight` enables clipped rendering and host-controlled vertical scrolling. The renderer scales its backing buffer for the current device-pixel ratio. If the SDK first sets CSS width/height itself, it updates those dimensions on later renders; pre-existing host CSS sizing is preserved.

`handlePointerClick(x, y)` accepts logical viewport coordinates. The SDK does not install a DOM pointer listener for you. Map actual pointer coordinates using `getBoundingClientRect()` as shown in [Quick start](#quick-start). The host should call `setScrollTop()` when the viewport scroll position changes.

Pass an `accessibilityHost` element to `renderScreen()` to mount the visually hidden semantic/input bridge. It exposes native controls for keyboard use and IME composition, hierarchical groups, links, tabs, lists, tables, progress, resources, and dialogs. Same-screen redraws reconcile elements by component ID to preserve control identity; root-level event delegation resolves events against the current frame so retained nodes do not keep callbacks to stale records or accumulate input listeners. Canvas clicks on fields transfer focus into this bridge. Modal dialogs expose `role="dialog"`/`aria-modal`, trap Tab navigation, close on Escape by emitting the registered close action, and restore focus when a modal disappears or the bridge is replaced or destroyed if the prior focus target remains connected.

`ui.getAccessibilityTree()` returns a framework-neutral semantic tree for the active frame. It is useful for inspection or a host-specific accessibility adapter; the hidden DOM bridge is the browser-native path for screen readers.

For resources, provide `resolveResource(resourceId, resourceType)` to `InterfaceRuntime`. Return an already-authorized drawable source or `undefined`. Resource resolution and fetching remain host responsibilities.

## Workers

Workers are optional. `renderScreenAsync()` sends screens with at least 1,024 intent characters to the Worker for validation, parsing, binding, and layout, with the same registered-action policy used on the main thread. When the host view model contains a collection larger than 256 records, the runtime validates and binds only the visible page on the main thread, then sends the bounded AST to the Worker so it does not clone the entire data set. Both dispatch thresholds can be tuned per host through `InterfaceRuntime({ workerIntentThreshold, workerCollectionThreshold })`; setting either to `0` opts into that Worker path whenever its corresponding input is present. These are starting heuristics, not performance guarantees—measure on the target browser and device. Smaller screens stay on the main thread by default to avoid message overhead. A Worker failure, timeout, unsupported environment, or screen containing a host extension falls back to main-thread compilation. `renderScreen()` remains synchronous.

Worker entry:

```ts
// layout-worker-entry.ts — bundle this entry with your application's Worker bundler
import { installLayoutWorker } from 'zero-dom-virtual-layout/worker';
import { GENERAL_APP_KIT } from 'zero-dom-virtual-layout/kits/general';
import { BUSINESS_APP_KIT } from 'zero-dom-virtual-layout/kits/business';

installLayoutWorker(self, [GENERAL_APP_KIT, BUSINESS_APP_KIT]);
```

The Worker must register every kit used by its host. If a required kit or host extension is missing, the runtime compiles that screen on the main thread. The workspace proof app serves a module Worker entry at `/apps/fluid-workspace/public/layout-worker.js` and rewrites the two external package imports to same-origin module URLs for browsers, since import maps are not inherited by module Workers.

Host setup:

```ts
const layoutWorker = new Worker(new URL('./layout-worker-entry.ts', import.meta.url), {
  type: 'module'
});

const ui = new InterfaceRuntime({ flow, actionCapabilities: actions, layoutWorker });
await ui.renderScreenAsync(canvas.getContext('2d')!, 'home', {
  containerWidth: 420,
  viewportHeight: 640,
  viewModel
});
```

The entry must be bundled or otherwise have its bare package imports resolved for the Worker environment. The Worker entry must import the same kit modules and pass them to `installLayoutWorker(scope, [GENERAL_APP_KIT, BUSINESS_APP_KIT])`; the main thread sends only their names. If a Worker lacks a required kit, compilation falls back to the main thread. If you do not configure a Worker, the interface uses the main thread. Call `ui.dispose()` when the runtime is no longer needed; this removes event listeners and clears cached frames.

## App kits and extensions

Enable first-party component families explicitly in `InterfaceRuntime`:

| Kit | Components |
| --- | --- |
| Core | `card`, `row`, `col`, `heading`, `box`, `badge`, `button`, `divider` |
| General | `link`, `search`, `tabs`, `list`, `dialog`, `resource` |
| Business | `input`, `range`, `textarea`, `toggle`, `checkbox`, `select`, `metric`, `progress`, `table`, `chart` |

If a screen uses a General or Business component without enabling its kit, rendering rejects the screen. Import `GENERAL_APP_KIT` from `zero-dom-virtual-layout/kits/general` or `BUSINESS_APP_KIT` from `zero-dom-virtual-layout/kits/business` and pass the module object in `kits`. Each optional module contains its own Pretext measurement, Canvas renderer, semantic-tree projection, and hidden DOM input/accessibility implementation. The core package exports only the kit types and registry; it does not import either optional module.

### Host-registered extensions

Specialist components use `ComponentRegistry`. The registry runs trusted host functions; agent output can provide only a JSON object of props. Add an `agent` contract when the extension should be discoverable by the model. Its bounded JSON Schema subset is the source for both prompt guidance and runtime prop validation:

```ts
import { ComponentRegistry, InterfaceRuntime, createLayoutAgentPrompt, grammarJsonSchema } from 'zero-dom-virtual-layout';
import { GENERAL_APP_KIT } from 'zero-dom-virtual-layout/kits/general';

const components = new ComponentRegistry();
components.register({
  type: 'message-list',
  agent: {
    description: 'A read-only, compact list of recent conversation messages.',
    propsSchema: {
      type: 'object', additionalProperties: false, required: ['messages'],
      properties: {
        messages: {
          type: 'array', maxItems: 50, 'x-binding': 'collection', description: 'Messages in display order.',
          items: {
            type: 'object', additionalProperties: false, required: ['author', 'text'],
            properties: {
              author: { type: 'string', maxLength: 80 },
              text: { type: 'string', maxLength: 2_000 }
            }
          }
        }
      }
    }
  },
  validate: (props) => Array.isArray(props.messages) && props.messages.length <= 50,
  measure: (_props, availableWidth) => ({ width: availableWidth, height: 40 }),
  render: (ctx, record, theme) => {
    // Draw using the host's trusted implementation.
  },
  accessibility: (record) => ({
    role: 'list',
    label: 'Recent conversation messages'
  })
}, true); // `true` permits agent use; omit it to keep the type host-only.

const extensionGrammar = components.agentGrammar(); // only allowed, described extensions
const bindings = [{ path: 'viewModel.messages', kind: 'collection', description: 'Current conversation messages.' }] as const;
const systemPrompt = createLayoutAgentPrompt(extensionGrammar, bindings);
const outputSchema = grammarJsonSchema({ extensions: extensionGrammar, bindings });
const ui = new InterfaceRuntime({
  flow, components, kits: [GENERAL_APP_KIT],
  componentBindings: { isAllowed: (path, kind) => bindings.some(binding => binding.path === path && binding.kind === kind) }
});
```

Intent example: `custom-message-list;'{"messages":"{{viewModel.messages}}"}'`. `agentGrammar()` omits host-only components and extensions without an agent schema. At registration, the SDK checks the schema shape; at render time, it enforces required properties, types, enums, bounds, and unknown-key rejection before the host validator. A registered extension must return finite, non-negative measurements within available bounds. Its code is never supplied or executed from intent. Bindings must carry `x-binding` in the prop schema and pass the host's `componentBindings` allowlist. This extension contract currently covers display-oriented custom components; interactive collaboration components still need explicit event and native-control integration in their kit.

Keep first-party grammar stable and small. Add a new token/parser path only when a component is broadly reusable and needs first-party runtime behavior; use a host-registered typed extension for app-specific or specialist visuals. A collaboration kit should own its message/member UI and event/DOM behavior as an optional module instead of making social components part of the core package.

### Tree-splitting status

The kit modules have separate package subpaths and contain measurement, Canvas drawing, semantics, and native DOM bridge behavior. The host registers only imported modules. `npm run smoke:package` checks core-only, General-only, Business-only, and combined imports; reports dependency-closure estimates; and builds minified browser ESM bundles for both the main thread and matching Worker entry. The bundle check includes Pretext and LayoutSans, asserts that each bundle contains exactly its registered kit modules, and preserves the font-measurement initializer. With esbuild 0.28.2 on 2026-10-30, core measured 58.6 KiB Brotli for the main-thread bundle and 50.0 KiB for Worker; General-only measured 60.9/52.6 KiB, Business-only 61.1/52.5 KiB, and both kits 62.5/54.5 KiB. These are SDK consumer-entry measurements for browser ES2022, not the full workspace application or a release size ceiling.

## Security and limits

Treat agent output as untrusted data. Validate before parsing or applying a patch; do not execute generated HTML, JavaScript, or CSS as an interface. Action registration authorizes event emission only. The host must still authenticate, authorize, validate input, and execute application actions.

Default grammar limits:

| Limit | Default |
| --- | ---: |
| Intent UTF-8 size | 262,144 bytes |
| Tokens | 4,096 |
| Container nesting | 32 |
| One field | 16,384 characters |
| Options/columns | 128 entries |
| Identifier length | 128 characters |
| Extension prop nesting | 8 levels |
| Extension object properties | 64 per object |
| Extension enum values | 64 per enum |

Flow and patch text files are limited to 4 MiB. Runtime graph output values default to 1 MiB each and must be finite JSON with a future expiry. Hosts can configure parser validation limits where supported, but should keep strict bounds appropriate to their application.

Unknown grammar, component variants, actions, invalid bindings, malformed flow shapes, and unauthorized patches are rejected. `resource` URLs are resolved by the host; `javascript:` sources are forbidden. Extension props are JSON data; extension implementation functions are host-owned. Typed extension props share the bounded component limits shown above, and host-bound values must pass the component binding policy.

## V1 migration

Use `FlowRuntime.importLegacyIntent(intent, flowId?)` to validate a supported legacy intent and wrap it as a one-screen V2 flow. It returns a `LegacyImportResult` with the new document, parsed AST, and warnings. Review warnings and unsupported component syntax before storing the result. The V2 runtime does not run a separate V1 parser in its render hot path.

`VirtualLayoutRuntime` remains as a compatibility facade for direct intent compilation. New applications should use `FlowRuntime` and `InterfaceRuntime` so screens, routing, action policy, data binding, and host integration remain explicit.

## Package exports

| Import path | Main exports |
| --- | --- |
| `zero-dom-virtual-layout` | Types, grammar/agent helpers, parser, compiler, Canvas, accessibility, flow, interface runtime, and extensions. |
| `zero-dom-virtual-layout/flow` | Flow documents, codecs, runtime, catalog, validation, and runtime graph. |
| `zero-dom-virtual-layout/actions` | `ActionCapabilityRegistry`. |
| `zero-dom-virtual-layout/worker` | Worker installer and client. |
| `zero-dom-virtual-layout/interface` | Interface runtime, events, and DOM bridge. |
| `zero-dom-virtual-layout/extensions` | Component extension registry. |
| `zero-dom-virtual-layout/kits/general` | General kit registration with measurement, Canvas, DOM, and accessibility code. |
| `zero-dom-virtual-layout/kits/business` | Business kit registration with measurement, Canvas, DOM, and accessibility code. |

### Internal workspace packages

| Package | Location | Purpose |
| --- | --- | --- |
| `@space-mango/spec` | [`packages/space-spec/`](packages/space-spec/) | Canonical `SpaceDocument` / `AppSpec` Zod schemas, `defineBlock` discriminated registry (`generatePrunedBlockCatalog`), `CompactBlueprint` + `summarizeSpaceOutline`, zero-eval `formula.ts` engine, `SpaceActionStep`, `SpaceQueryConnectorSource`, `AppSpecDiff`, and `sanitizeDocumentForRemix`. |
| `@space-mango/petri-kernel` | [`packages/petri-kernel/`](packages/petri-kernel/) | Lite Petri Net scheduler (`scheduler.ts`), 5 Agentic Lanes (`lanes.ts`), `<= 16 KiB` token contracts (`contracts.ts`), and 4 Future-Tier Seam interfaces + Stage 1 defaults (`interfaces.ts`, `providers-default.ts`). |
| `@space-mango/lite-ontology` | [`packages/lite-ontology/`](packages/lite-ontology/) | Zero-Touch Auto-Ontology (`165`-line `engine.ts`, `profiler.ts`, `contracts.ts`): automatic column profiling, Jaccard value-overlap cross-Space join discovery, abbreviation + optional LLM semantic auto-drafter, `draft -> validated -> certified` metric lifecycle, `checkAnswerable` anti-hallucination gate, and portable OSI YAML/JSON export/import. |

The package build removes `dist/` before compilation, omits source maps, and excludes stale Yoga output. The package smoke also bundles public core and kit imports with esbuild, includes external runtime dependencies, minifies browser ESM, and reports gzip/Brotli sizes for matching main-thread and Worker entries. It checks that unused kits are tree-shaken and that each Worker imports the same kit set as its host entry. A separate source-closure report remains available for tracking module distribution.

## Development agent skills

Choose one skill for a bounded task; supply its `SKILL.md`, relevant source references, exact writable files and acceptance criteria. A coordinator handles dependencies and integration. The [architecture guide](docs/architecture/DEVELOPMENT_AGENT_SYSTEM.md) includes model assignment, task examples, context lifecycle and an ordered implementation backlog.

| Skill | Development responsibility |
| --- | --- |
| [Flow UX Engine](skills/flow-ux-engine/SKILL.md) | Canvas SDK, grammar, input/accessibility and assistant interaction states |
| [Flow Task Orchestrator](skills/flow-task-orchestrator/SKILL.md) | Bounded model proposals, task execution and recovery |
| [Flow Context and Memory Gateway](skills/flow-context-memory/SKILL.md) | Scoped reads, canonical persistence, provenance and retention |
| [Flow Operation Gateway](skills/flow-operation-gateway/SKILL.md) | Operation contracts, authorization, connector effects and receipts |
| [Flow Verification](skills/flow-verification/SKILL.md) | Independent acceptance and cost/quality evidence |

Validate the specs with Node.js 20.12 or newer and the existing host dependencies:

```sh
npm --prefix apps/fluid-workspace ci
node scripts/check-agent-skills.mjs
```

To check an actual development handoff, run `node scripts/check-agent-skills.mjs flow-ux-engine /tmp/flow-task.json /tmp/flow-result.json`. This checks schemas, task/baseline correlation, declared ownership and artifact paths. It does not execute agents, enforce a sandbox, validate evidence truth or prove production readiness. The skills are not globally installed or included in SDK package exports; explicitly provide the selected file to the development agent. The existing [Flow interface skill](skills/flow-interface/SKILL.md) separately guides runtime surface composition.

## Space Mango AI Studio ticket handoff

For AI Studio sessions without the GitHub connector, use the portable [Space Mango scope handoff](docs/AI_STUDIO_SCOPE_HANDOFF.md). It snapshots all currently open GitHub issues with scope and acceptance criteria, product context, and the delivery process. Check each linked issue before starting because status and details can change. The handoff is not authorization to execute every open ticket: select work with the PM, confirm the issue is Ready, claim its Agent field, move it to In Progress, and record the branch/worktree, dependencies, and owned files on the issue. Use an isolated branch/worktree, meet the acceptance criteria, and record exact verification evidence. Follow root `AGENTS.md` for repository-wide model, review, and release requirements. `MASTER_DOCUMENTATION.md` remains the architecture reference.

## Development and verification

### Graphify code navigation

[Graphify](https://github.com/Graphify-Labs/graphify) builds a local code knowledge graph for architecture, caller, and impact queries. This optional developer tool uses Python 3.11–3.14 (verified here with 3.12) and [uv](https://docs.astral.sh/uv/getting-started/installation/); it is separate from the JavaScript runtime dependencies.

From the repository root:

```sh
uv venv --python 3.12 .graphify-venv
uv pip install --python .graphify-venv/bin/python -r requirements-graphify.txt
npm run graphify:index
npm run graphify -- query "FlowRuntime"
npm run graphify -- explain "LayoutParser"
npm run graphify:setup-codex
```

On Windows use `.graphify-venv/Scripts/python.exe` in the install command. The Node wrapper selects the appropriate interpreter automatically. The Codex setup command requires the `codex` CLI on PATH and adds a user-level MCP server named `graphify-flow`, using absolute paths to this checkout. Restart Codex or start a new chat after registration so its MCP tools can load. Re-run registration if you move the checkout. To remove it, run `codex mcp remove graphify-flow`.

Codex can use `query_graph`, `get_node`, and the other Graphify MCP tools against this repository, including from other chats. Repository instructions in `AGENTS.md` guide graph use and source verification. Run `npm run graphify:index` after code changes; refresh is explicit, with no background watcher or Git hooks. The wrapper always runs from this repository root, disables Graphify query logging, and uses local AST extraction with `--code-only` for indexing. It skips semantic processing of docs and media, needs no model API key, and includes the SQL parser for schema files. Generated `graphify-out/` and `.graphify-venv/` stay untracked; `.graphifyignore` excludes dependencies, generated outputs, credentials, certificates, and private local state.

The index contains symbols and inferred relationships, not proof of runtime behavior. Verify source and tests before changing code. Some files yield no symbols or have unresolved dynamic calls; use focused searches when graph coverage is incomplete. A fresh checkout must install the tool and build its index before the MCP server starts. For a local report and visualization without model-based community naming, run `npm run graphify -- cluster-only . --no-label`.

Observed with Graphify 0.9.112: the file nodes for `docs/architecture/evaluation/resource-storage.py` and `resource-storage.sql` collide; Graphify keeps the Python file node and drops the SQL file node. Consult those files directly when investigating that evaluation fixture.

### Node suite and package smoke

```sh
npm test
npm run smoke:package
```

The Node suite covers grammar validation, codecs, revisions, host action policy, graph persistence/expiry, text preparation, worker request handling, layout, and rendering contracts. The package smoke type-checks a consumer import sample, imports each declared subpath, and checks the package contents for Yoga artifacts and source maps.

### Browser smoke page

Build first, then serve the repository over loopback so browser module imports can load the SDK and its dependencies:

```sh
npm run build
python3 -m http.server 8766 --bind 127.0.0.1
```

Open `http://127.0.0.1:8766/tests/browser/production-readiness.html`. The fixture checks Canvas DPR sizing and resizing, Canvas pointer hit testing, DOM focus, IME events, dialog semantics, known local routes, collection paging, graph history, and Worker fallback behavior in the browser running it. The Worker fixture is intentionally unbundled, so it verifies fallback rather than successful package dependency resolution inside a Worker bundle.

Use a separate bundled Worker entry to verify Worker success in your app's actual bundler and browser matrix. Browser-level results depend on browser, fonts, operating system, and assistive technology; the current fixture is not a substitute for manual screen-reader or cross-browser release testing.

### Grammar app experiment

Run the deterministic coverage experiment across health check-in, trip planning, meeting notes, CRM review, a shared task with conversation, a project board, an email inbox, and order operations:

```sh
npm run experiment:grammar-apps
```

To open the rendered Canvas gallery, serve the repository locally after the build and open the page in a browser:

```sh
python3 -m http.server 8768 --bind 127.0.0.1
```

Open `http://127.0.0.1:8768/examples/grammar-app-experiment.html`. Switch between 360px and 760px previews and select the buttons to see their named host events. The gallery uses fixture data; it does not call an LLM, persist form values, or perform external writes. The CLI experiment tests grammar validation, rendering and synthetic runtime hit testing; it is not a browser or production verification. The SDK includes a numeric `range` control, while the commitment host keeps it unavailable until a numeric field is part of its authorized contract.

## Current limitations

- The vocabulary is constrained. It does not render arbitrary web pages or replace a full web framework.
- Kit dependency closure sizes are source estimates; repeat release size checks with the application's actual bundler and external dependencies.
- A production host must supply persistent `FlowCatalog` and `FlowGraphStorageAdapter` implementations, user isolation, application state, APIs, credentials, and agent policy.
- The Fluid workspace is a functional proof app with a Vercel Node-function adapter and a long-lived Render alternative. Production selects Postgres and Supabase Auth; default local startup also requires Postgres. SQLite is isolated in the explicit nonproduction test/recovery archive. Vercel temporary sessions, OIDC sessions, and active request bookkeeping remain process-local; hosted Google OAuth credentials and pending state are encrypted in Postgres. Durable auth sessions, vault-backed secrets and administrative audit/retention controls are still open. Hosted OAuth still needs real Google-account acceptance.
- Successful Worker use requires bundling the Worker entry and dependencies. The client falls back when a Worker cannot compile.
- The automated browser fixture currently runs in Chromium. Firefox, Safari, mobile, high-contrast, and assistive-technology release checks remain necessary.
- Bundle sizes and p50/p95 timing are tracking metrics, not performance guarantees. Compare equivalent workloads and include complete visible rendering when benchmarking against DOM frameworks.

## Documentation maintenance

The user guide is this `README.md`; `MASTER_DOCUMENTATION.md` records implementation and architecture decisions. When a code change alters public API, grammar, behavior, defaults, limitations, package exports, or developer commands, update the relevant README section and examples in the same change. Keep examples aligned with exported APIs and validate them with the package consumer check when practical.


### Agent recovery verification (R07)

The workspace includes a twenty-task contract benchmark and a browser acceptance harness covering CRUD, reports, local routes, pin/reopen, restore, cancellation, responsive Canvas and Worker fallback. The central `/assistant` path is exercised with a synthetic `SurfaceProposal` through date/slider input, record save, monthly trend, pin and reopen. See [workspace setup and test commands](apps/fluid-workspace/README.md) and [recovery evidence and limitations](docs/strategy/AGENT_GENERATION_DIAGNOSIS.md). A live Nemotron request succeeded on its first attempt in 12.76 seconds; this is above the ten-second target and excludes browser rendering. Provider latency remains the dominant measured cost. The synthetic app test does not establish natural-language model accuracy, a broad live success rate, or production readiness.


The resource-backed personal assistant APIs and Today/Weekly Review implementation are documented in [the operating guide](docs/architecture/RESOURCE_IMPLEMENTATION.md); the old `/assistant` screen redirects to the current React workspace. The service uses PostgreSQL resources, declarative applet contracts, explicit import and shared collection grants. See [acceptance and remaining scope](docs/strategy/RESOURCE_ACCEPTANCE.md) for measured evidence and enterprise/provider limits.

### Zero-Touch Auto-Ontology (`@space-mango/lite-ontology`, `ONT-01` & `ONT-02`)

[`@space-mango/lite-ontology`](packages/lite-ontology/) and [`apps/fluid-workspace/modules/ontology-runtime/auto-ontology.js`](apps/fluid-workspace/modules/ontology-runtime/auto-ontology.js) provide automatic semantic indexing at `$0` GPU cost across every Space build, record mutation, and connector sync:

- **Profiling & Cross-Space Joins**: `ingestSpaceProfile({ tenantId, spaceId, document, recordsByEntity }, store)` profiles `SpaceDocumentV3` entities, fields (`ColumnProfile`), formulas/queries, and actions with deterministic IDs, discovering cross-Space join paths from both field-name similarity and **Jaccard sample-value overlap** (`inferred_value_join`) across differently named columns, plus behavioral confidence boosts (`recordBehavioralJoinUsage`).
- **Auto-Drafting & Anti-Hallucination Gate**: `autoDraftSemanticEnrichment` expands cryptic abbreviations (`cust`, `amt`, `mrr`, `arr`, `qty`, `dt`, `cat`, `ref`, `usd`) and optionally applies Zod-validated LLM suggestions. `createLiteOntologyEngine(store)` filters all concepts, join paths, metrics, and actions by caller `allowedSpaceIds` and `nebula_context_grants`, enforces the `draft -> validated -> certified` metric conflict lifecycle (`ambiguous_metric` → `InterruptCard`), and serves `POST /api/v3/spaces/:spaceId/semantic/check-answerable` (`compactSubgraphPrompt <= 800` chars).
- **Enterprise OSI Portability**: `exportPortableOntologyYaml` / `importPortableOntologyYaml` (`osi.space-mango/v1`) power `POST /api/v3/semantic/import-osi` (gated to `enterprise` tenants and caller-accessible Spaces) for lossless import from Paid Enterprise `NVIDIA/auto-ontology` pipelines.

Build the spec and ontology packages before running the ontology checks: `./node_modules/.bin/tsc -p packages/space-spec/tsconfig.json && ./node_modules/.bin/tsc -p packages/lite-ontology/tsconfig.json && node --test tests/v53-lite-ontology.test.js`.
