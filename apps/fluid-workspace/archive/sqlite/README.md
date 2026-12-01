# Archived SQLite workspace runtime

PostgreSQL is the default workspace store in production and local development. Default startup fails when no workspace Postgres URL/pool is configured; it never silently creates a SQLite workspace. For local development use `npm run supabase:start` and `npm run start:local` in `apps/fluid-workspace`, or `npm run workspace:local` from the repository root after local Supabase setup. Apply the checked-in Postgres migrations as described in the [migration guide](../../../../docs/architecture/WORKSPACE_POSTGRES_MIGRATION.md).

This archive preserves the retired SQLite implementation for isolated compatibility tests and deliberate offline recovery investigation. The host loads it dynamically only when no workspace Postgres pool is configured and `FLUID_WORKSPACE_LEGACY_SQLITE=1` explicitly enables nonproduction compatibility mode. The flag is ignored in production: the existing explicit database, authentication, origin, and frontend-build gates still apply. Configured Postgres always takes precedence over this flag.

## File manifest

| Archived file | Original location | Retained purpose |
| --- | --- | --- |
| `runtime.js` | SQLite driver/query/write branches and SQLite-only initialization DDL in `server.js` | Fixture initialization, local schema migrations, SQLite transactions and rollback behavior |
| `collaboration-store.js` | `apps/fluid-workspace/collaboration-store.js` | Legacy sharing/chat fixture behavior |
| `app-build-store.js` | `apps/fluid-workspace/resources/app-build-store.js` | Legacy checkpoint fixture behavior |

The active server retains its `sqliteQuery`, `sqliteWrite`, and `postgresSqlite*` names because the PostgreSQL compatibility adapter and shared React API handlers still use that SQL grammar. Those names do not indicate an automatic SQLite fallback. Postgres owner initialization and production DDL remain active. `/api/applets`, temporary-session APIs, `legacyImport`, generated-app import, receipts, and explicit data-recovery APIs remain available; they are not part of this archive.

## Tests and migration tools

- `npm test` aliases `npm run test:legacy`: the complete retained host suite, including `workspace.test.js`, explicitly enables archived SQLite fixtures. It also includes independent Postgres adapter tests; passing fixtures do not establish live Postgres acceptance.
- `npm run test:postgres-migration` keeps its original Postgres fake-pool and SQLite import-fixture coverage without enabling a runtime fallback.
- `npm run test:supabase` remains the live local PostgreSQL/Auth acceptance command.
- `test:browser`, `test:resources`, `test:assistant:browser`, and `benchmark:orchestration` explicitly enable isolated compatibility fixtures. Their outputs are synthetic/local evidence.
- `scripts/import-workspace-postgres.js` and `scripts/import-resource-postgres.js` remain in their original locations. `better-sqlite3` remains installed for the SQLite importer and retained fixtures. The importer does not require the runtime compatibility flag.

For a targeted legacy test, from `apps/fluid-workspace` run `FLUID_WORKSPACE_LEGACY_SQLITE=1 node --test test/workspace.test.js`. Do not enable compatibility mode against a live source database for inspection: the runtime performs initialization, retention maintenance and writes. Work from a complete offline copy, including relevant WAL sidecars, after stopping all writers. The one-shot importer preserves its original stopped-host, explicit owner-mapping, checksum, transaction, and count checks; prefer that tool for migration.

## Data and identity are preserved

This archive moves source code only. Existing `.sqlite`, `-wal`, `-shm`, `.users/`, `.shared.sqlite`, and `.resources-pg` data must remain intact, together with all backups. It does not import, delete, rename, reconcile, or prove successful cutover of any user data. Keep the SQLite sources and local ResourceStore cluster until import and hosted acceptance have been independently established.

Keep `FLUID_WORKSPACE_DB` and the default `.sqlite`-named `databasePath` stable. That historical path still participates in owner lookup, path-derived PostgreSQL ResourceStore namespaces, and local `.resources-pg` cluster discovery. Its extension does not select a storage engine. Preserve the explicit `FLUID_RESOURCE_NAMESPACE` when moving hosts. Switching back to a backup after hosted writes requires stopping writers and reconciling changes; archived code alone is not a safe data rollback.
