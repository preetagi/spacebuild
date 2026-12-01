# App data lifecycle

## Product contract

SAM describes an app, enters information, and returns later. The app and its records remain available without learning Save, databases, migrations, or agent operations. Changing the app changes its presentation and active data contract; it must not silently erase information previously entered.

This implementation slice prioritizes durable creation and reversible schema evolution. It does not introduce model-written migration scripts or claim that arbitrary semantic renames can be inferred safely.

## One data path, from creation to recovery

```mermaid
flowchart TD
  A[User request] --> B[Validated blueprint and screens]
  B --> C[Stable app identity]
  C --> D[Durable owner-scoped definition and initial conversation]
  D --> E[Register active revision in PostgreSQL ResourceStore]
  E --> F[Ready for data entry]
  F --> G[Typed host action and durable receipt]
  G --> H[PostgreSQL record version and history]
  H --> I[Read back active projection]
  I --> F
  F --> J[App refinement]
  J --> K[Append definition revision]
  K --> L[Retain old field values and entity datasets]
  L --> E
  D --> M[Reopen or restart]
  M --> E
```

When `FLUID_WORKSPACE_DATABASE_URL` is configured, owner-scoped workspace Postgres stores app definitions, conversations, revision contracts, themes, receipts, and task state; public workspace tables store build checkpoints and collaboration. The separate PostgreSQL ResourceStore owns generated operational records and record history. Local development can still use SQLite for workspace state. Supabase Auth supplies verified identity and does not itself import existing local data. Graphiti remains private reference context, never the business record store or a recovery authority.

## Invariants

- One app ID survives generation retry, screen replacement, revision changes, reload and reopening. The initial blueprint cannot overwrite an existing app's newer revision.
- A completed app definition is saved before exposing writable controls. A failed record-store registration leaves a durable app that can be retried; cleanup must not delete its records.
- Each write is validated against the active contract, scoped to verified ownership, committed with an idempotency receipt, and read back. A presentation failure is not evidence that the write failed.
- Layout, screen and theme changes do not mutate business values.
- Added fields do not fabricate historical answers. Existing records may be incomplete under a new schema; new writes still respect declared validation rules.
- Removing a field or entity hides it from the active projection while retaining its underlying information. Editing the remaining fields must preserve dormant values.
- An incompatible type/choice/bounds change preserves the prior value separately. A compatible field restored later can recover it. No lossy type coercion or inferred field/entity rename is permitted.
- Retained historical values stay out of active view models, exports, prompts and unrelated users' responses. Existing account/tenant checks still apply.
- Explicit record/app deletion remains a separate user action. Schema evolution is not deletion authorization.

## Failure boundaries

Workspace definition persistence and ResourceStore registration are separate commits, even when both configured URLs point to the same Supabase project. Treat registration as retryable reconciliation under the stable app ID; do not describe this as one transaction. If the definition commits and registration fails, reopen the saved definition and retry registration before allowing data entry. Existing operational data remains in PostgreSQL. If a write's response is lost, reuse its invocation ID before creating another write.

Historical field recovery is deterministic by identity and compatible contract. A request that changes the meaning of a field, merges entities, or renames keys needs an explicit validated mapping in a later migration protocol; a language model's guess is insufficient.

## Acceptance

Prove automatic create/reopen across host restart; idempotent creation that preserves later revisions; successful record read-back; removed-field preservation through edits and reintroduction; incompatible-type preservation and restoration; entity removal/reappearance; and isolation between accounts. Exercise recovery after registration failure. Browser visual acceptance and deployed multi-host operation remain separate evidence.

## Historical implementation and verification — 9 November 2026

Luna implemented the durable endpoint, React activation/recovery, retained schema variants and integration regressions under this contract. Review added deterministic newest-compatible recovery, account-scoped browser recovery cleanup, and native numeric/boolean input decoding without blank-to-zero defaults. `POST /api/apps` accepts existing build-derived `session_` IDs as well as `app_` IDs; promotion copies legacy session records before saved scope shadows them. A retried creation reads the existing conversation rather than replacing it.

The earlier implementation passed 20 focused tests against isolated local Supabase PostgreSQL schemas, plus a two-account local Auth CRUD/read-back test. Those results predate the current migration and collaboration acceptance script; they do not prove the current code against live Postgres. The current focused adapter/importer suite uses fake pools and SQLite fixtures. Current local Supabase Auth/HTTP acceptance is outstanding where the shell cannot reach loopback. Browser visuals and hosted sign-in are also unverified. Workspace definitions and ResourceStore records remain separately committed; network failure may require reopening/retrying the saved app.
