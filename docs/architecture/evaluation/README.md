# Resource storage evaluation

This directory is an isolated F02 spike, not a shipped SDK or workspace runtime module. It uses synthetic data and a disposable PostgreSQL cluster; no actual workspace database is read or migrated.

Requirements: Python 3 standard library and PostgreSQL binaries (`initdb`, `pg_ctl`, `psql`, `pg_dump`, `createdb`). The recorded machine used `/opt/homebrew/opt/postgresql@14/bin`; set `FLUID_EVAL_PG_BIN` for a different installation. The runner creates a private temporary directory/socket, disables TCP, retains normal PostgreSQL durability, and stops/removes its own cluster on exit.

From the repository root:

```sh
FLUID_EVAL_PG_BIN=/path/to/postgresql/bin python3 docs/architecture/evaluation/resource-storage.py
```

The runner writes sanitized evidence to `docs/strategy/evidence/resource-storage-postgresql.json`. It validates primitive transactional, scoped-query, concurrency, replay, history and recovery behavior, with warm local timings at 100k records. See [ADR 0002](../decisions/0002-resource-storage.md) for precise scope and limitations. It does not run all host/browser/package cases in the [full workload](../RESOURCE_STORAGE_WORKLOAD.md), access real Google/model services, or establish production deployment support.

Temporary `trust` authentication is constrained to this private Unix-socket cluster; host TCP is disabled and the temporary parent directory is private. This is not an authentication policy for production. Row-level security assertions use a restricted test role; the cluster owner remains privileged. The SQL demonstration is not the runtime's authorizer.
