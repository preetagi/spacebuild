# Resource-backed personal assistant: implemented local proof

Updated 1 November 2026. This guide describes the implemented bounded path, not the complete long-term Flow OS vision. [ADR 0002](decisions/0002-resource-storage.md) records the measured PostgreSQL choice; [F01](FLOW_RESOURCE_CONTRACTS.md) defines the contract vocabulary.

## Start and use

From the repository root:

```sh
npm ci
npm run workspace
```

Open **http://127.0.0.1:8766/assistant**. The existing studio remains at `/`, with a Personal assistant link. Start empty: add a commitment, switch between Today and Weekly Review, select a row and open it to complete or reschedule it. Both views read the same resource IDs and versions. Local actions do not call a model.

The host needs PostgreSQL for this path. Set `FLUID_RESOURCE_DATABASE_URL` to a dedicated PostgreSQL database, or set `FLUID_PG_BIN` to installed PostgreSQL binaries. On this development machine the helper discovers the installed Homebrew binaries. The helper initializes a private local cluster beside the SQLite path (`<FLUID_WORKSPACE_DB>.resources-pg`), uses a short private Unix-socket directory with TCP disabled, and enables synchronous durable commits. It never removes an existing lock or upgrades an existing cluster automatically. The cluster stays available across HTTP-host restarts.

The default SQLite path remains `apps/fluid-workspace/data/fluid-workspace.sqlite`. Legacy applets continue using that file. The new resource runtime uses PostgreSQL, with a deterministic isolated schema per configured host database path. This is an additive compatibility transition, not mirrored data or a silent conversion. The local helper is development setup, not managed production provisioning.

Stop the managed local cluster after stopping hosts using it:

```sh
npm --prefix apps/fluid-workspace run resources:stop
```

External PostgreSQL services are not stopped by this command. For deployment, provision a supported server release, appropriate roles/backups/connection security, authenticated identities and operational policy. PostgreSQL 14.17 is the measured development environment, not the recommended production version.

## Assistant and persistence

Local commands are a deterministic, explicitly bounded connector: simple “remember/add” capture, today/weekly views and open/completed filters. They do not supply general natural-language intelligence. A capture request prefills a form; **Save commitment** confirms persistence. Data durability is independent of pinning an interface.

OpenRouter BYOK uses the existing provider adapter, negotiated structured output/tool mode, a compact validated plan, cancellation and a bounded deadline. The key stays in tab memory and is not stored in resources or package exports. Plans select supported views/sections and prefill fields; they cannot register code, grant permissions or execute a write. Offered operations are narrowed for read-only members and unavailable calendar sources. Real provider latency remains dependent on the selected model/account; the previous 12.76-second smoke does not measure this new path.

Assistant requests create or refine an actor-owned durable execution checkpoint. Resume reloads its current resource dependencies. Task conversation messages persist in `run_messages`, ordered by a database sequence and bounded to 4,000 characters per message. Reads and appends reauthorize the run's collection and resource references in the same transaction; another workspace member cannot read messages because the current run remains actor-owned. Message IDs make retries idempotent and conflicting reuse returns a conflict. Interface history can adapt/restore presentation without changing resources. Draft values, focus, selection and navigation are tab/session-local. Checkpoint writes are serialized in the browser and version-checked by the host.

Checkpoints now persist bounded presentation preferences or a policy-validated custom surface, rather than arbitrary browser `surface_document` snapshots. Known views rebuild from trusted host UI code. Custom surfaces are revalidated on resume; a revoked surface returns an unavailable marker. Immutable presentation history/restore remains local to the active tab; durable replay of arbitrary revision history requires a separately validated format. SDK and legacy studio flow-history APIs are unchanged.

Local resource pages render before calendar network reads. Local mutation refresh uses the resource-only endpoint, so calendar retries do not delay a confirmed local action. Read views poll local resource changes every ten seconds while visible; explicit Refresh updates scope/source state. This is bounded polling, not distributed realtime collaboration.

The first surface supports local commitment create/read/list/complete/reschedule and optional calendar reads. Full CRUD over arbitrary domains remains available only through the existing studio's supported contracts; it is not automatically a shared canonical type. No external write handler is added to this resource path.

## Resource and execution module boundary

`apps/fluid-workspace/resources/` is host code, separate from `src/` and the SDK package:

| Module | Responsibility |
| --- | --- |
| `contracts.js` | Full Ajv Draft 2020-12 structural validation, semantic date/type checks, bounded strict JSON, registry pins and package/calendar helpers |
| `storage.sql`, `store.js` | Scoped collections/resources, memberships/grants, transactions, receipts, history/outbox, runs/checkpoints/messages, installs, import and evidence |
| `postgres.js` | External database configuration or private development-cluster lifecycle |
| `service.js` | Authenticated HTTP binding, current scope, calendar authority, assistant planning, run-scoped messages and explicit legacy import |
| `assistant-agent.js` | Deterministic or live compact intent plan; no application writes |
| `applets/*/applet.md` | Authoritative built-in declarative source contracts |

The Canvas SDK, Pretext, LayoutSans and optional kits remain the interface engine. No database/model dependencies enter SDK exports. New host dependencies are `pg`, `ajv` and `ajv-formats`; exact versions are locked in the workspace lockfile. Reference schemas remain single-source under `docs/architecture/contracts/`, loaded by the repository-hosted app. A standalone workspace deployment must include those files and the built-in applet sources; the published SDK does not include or require them.

Type/operation/relationship pins hash canonical descriptors, including relevant referenced schema dependencies. Applet pins hash compiled manifests and compiler identity. Package bytes do not include runtime data. Exact pins are checked against trusted host registrations; a published description cannot invent a handler.

## Sharing and source authority

Without OIDC the loopback app uses one explicit local development identity. Configure the existing OIDC settings before shared use. Server-established issuer/subject maps to the resource actor; client actor fields cannot authenticate a request.

A collection owner can grant another known member ID read or edit access. The member selects a granted workspace in the assistant. Selection is verified against current membership and collection grants; incomplete or guessed selectors are rejected. Grants apply to the whole commitment collection, including its notes. The UI discloses this. Read-only members are not offered local-write plans; the server independently denies writes/escalation. Uninstall never deletes the shared collection.

A personal calendar is **not** retagged into another/shared workspace merely because an actor switches context. The first implementation disables calendar context outside that actor's personal workspace. Future shared source bindings require separate grants. Private memory from the old studio is never automatically added to assistant requests.

Google assistant connection requests `calendar.readonly`, supporting both calendar metadata for verified primary-account identity and event reads. The connector pages a bounded window and reports partial coverage when the page budget is exhausted. Source identity includes the actor, verified account/calendar and provider event/occurrence identity. Permissions, timeouts, invalid items, denied access and empty complete results are distinct. Sources: [calendar metadata scopes](https://developers.google.com/workspace/calendar/api/v3/reference/calendars/get), [event pagination](https://developers.google.com/workspace/calendar/api/v3/reference/events/list).

The legacy studio and assistant currently share a host Google connector per principal. Reauthorizing changes its actual granted capabilities; read-only assistant consent does not retain old write/task grants. Credentials are process-memory only and require reconnection after host restart. OAuth callbacks currently return to the studio; follow the Personal assistant link after authorization. Real-account OAuth/browser acceptance has not been run in this implementation pass.

## Packages and installation

Expand Reusable applet contract to export the selected contract, inspect/edit it and validate/install it against the explicit current collection. The first package format is one self-contained `applet.md` with exactly one fenced `flow-applet` JSON manifest. Referenced files, remote imports, arbitrary executable code and arbitrary SQL are rejected. Supported package views are Today and Weekly Review; a public arbitrary-component applet format is not claimed.

Exports regenerate only validated definition material. They exclude records, credentials, calendar bindings, personal settings and run state. Forking uses a new publisher-qualified ID; built-in `flow.*` namespaces cannot be impersonated. Exact versions/digests are immutable. The host supports controlled replacement of an owned installation using a validated package; no schema migration or new permission is inferred automatically. Public marketplace/moderation/distribution and organization publication approval are future work.

## Legacy import

Use the explicit import form to name a saved studio applet, local entity, title field and optional notes/date fields. It copies active local rows as **open** commitments with the chosen timezone. The source is scoped to the current authenticated principal's legacy database and includes that actor in the import identity. Unknown or invalid field mappings fail. Batches over 5,000 records are rejected explicitly rather than silently truncated.

The resource transaction preserves source-to-target mappings, so repeating an import does not duplicate records. Validation failure/interruption rolls back the target batch; the legacy applet/records are unchanged. Similar labels do not trigger automatic merging. This is explicit import/compatibility, not automatic migration of every existing applet or shared source.

## API map

All routes are below `/api/assistant/` and inherit host authentication, same-origin restrictions and no-store responses. Selected context uses validated `tenant_id`, `workspace_id` and optional `collection_id` query parameters; it never changes authenticated identity.

| Route | Use |
| --- | --- |
| `GET bootstrap` | Personal or explicitly selected resource scope, instance/type/operation descriptors, authorized workspace choices |
| `GET resources` | Current local resource page and source-authorization metadata without a provider network read |
| `GET context` | Current resource page and explicitly allowed calendar coverage; optional signed resource cursor |
| `GET runs` | Actor-owned, currently authorized run checkpoints |
| `GET messages?run_id=…`, `POST messages` | Read or append bounded, owner-only messages attached to an authorized run |
| `POST commands` | Strict typed local action proposal; current grants, exact pins, CAS and replay checks |
| `POST ask` | Validated compact plan and new/existing run checkpoint; no automatic business mutation |
| `GET grammar`, `grammar/tools` | Scoped generated grammar catalog and provider-neutral describe/validate descriptors |
| `POST grammar/validate`, `grammar/tool` | Read-only declarative validation or tool dispatch; selected instance ceiling and current grants apply |
| `POST checkpoint` | Versioned actor-owned presentation/checkpoint update |
| `POST packages/install`, `packages/export`, `packages/uninstall` | Explicit contract binding/export/lifecycle |
| `POST grants`, `grants/revoke` | Owner-only collection grant changes |
| `POST google/connect` | Personal read-only OAuth request |
| `POST import-legacy` | Explicit source mapping and repeat-safe copy |
| `POST generated-apps/register`, `GET generated-apps/:app_id/data` | Register validated active entity contracts, import legacy records once, and load the PostgreSQL-backed app view model |
| `POST generated-apps/:app_id/action`, `DELETE generated-apps/:app_id` | Run a registered local app operation with version/idempotency checks, or delete the app's resource datasets |

Unknown fields, duplicate JSON keys, malformed UTF-8 and excessive complexity fail before resource mutation. Protected API errors do not expose SQL/provider diagnostics. A successful local mutation commits resource state, receipt and outbox together. Exact replay resolves before stale-domain/version preconditions, but current access is rechecked before returning results. Changed request content conflicts. Authorization uses application policy and SQL integrity constraints; this implementation does **not** claim database RLS is configured for the runtime connection.

The assistant's Auto/Navigate/Compose setting controls grammar hydration. Compose asks for a custom V2 surface over existing typed resources, with a current scoped digest. The host validates before changing a run, and saved custom surfaces are revalidated on resume. External agents can use the [grammar API and reusable skill](AGENT_GRAMMAR.md); the built-in connector prefetches its guide and makes one final structured-proposal call. There is no automatic MCP installation or generated-code execution.

## Verification commands

```sh
# Existing SDK and host regressions
npm test
npm run smoke:package
npm --prefix apps/fluid-workspace test

# Creates/cleans a disposable private PostgreSQL cluster when no test config is supplied
npm --prefix apps/fluid-workspace run test:resources

# Install browser engines once from apps/fluid-workspace: npx playwright install chromium firefox webkit
FLUID_BROWSER_ENGINES=chromium,firefox,webkit npm --prefix apps/fluid-workspace run test:assistant:browser
```

`FLUID_RESOURCE_TEST_CONFIG` can instead identify an isolated test PostgreSQL connection JSON file. Never point acceptance setup at production. Legacy-only `npm test` in the app skips PostgreSQL-dependent acceptance when no explicit test connection is supplied; the `test:resources` wrapper provisions one so those tests execute. Browser outputs go to ignored `output/playwright/`.

Verification includes schema/package/planner tests; real PostgreSQL CAS/replay/grant/history/import tests; HTTP identity/scope/source checks; and Chromium/Firefox/WebKit Canvas pointer, keyboard/synthetic composition, local routes, resource read-back, package privacy, restore and reload. Synthetic composition is not native OS IME certification. WebKit is not installed Safari certification. The browser/provider fixtures prove plumbing, not general live model success or user adoption.

## Explicit remaining scope

The resource proof is usable end to end locally. It does not complete the full enterprise release gate: production OIDC deployment, durable auth/provider secrets, organization provisioning/administration, audit/retention operations, distributed workers, real-account OAuth acceptance, external writes, public community governance and measured user retention remain work. No under-ten-second live-agent guarantee, universal GraphRAG, automatic identity merging or arbitrary-app execution is claimed.

The storage proof covered 21 database invariants and timing sets over 100k synthetic resources. The actual host and browser acceptance closes additional bounded product cases; neither substitutes for a full production workload, external-effect guarantee or enterprise security review.


## LangGraph task execution

The resource assistant now has an optional LangGraph.js host path for read/propose/review/execute/observe/publish tasks. Current operations are review and confirmation-gated completion of a selected commitment. Its checkpoints are separate from canonical resources and interface revisions. See [task setup and recovery](AGENT_ORCHESTRATION.md) for APIs, 30-minute context expiry, credentials, duplicate execution and cancellation semantics.
