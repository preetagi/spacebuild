# ADR 0002 — PostgreSQL for the resource-runtime implementation path

Date: 31 October 2026. Status: **selected for the bounded local implementation; full Gate B acceptance remains evidence-dependent**.

Inputs: [ADR 0001](0001-resource-runtime-baseline.md), [F01 contracts](../FLOW_RESOURCE_CONTRACTS.md), [F02.1 workload](../RESOURCE_STORAGE_WORKLOAD.md). Evidence: [native PostgreSQL spike](../../strategy/evidence/resource-storage-postgresql.json), [reproducible runner](../evaluation/README.md).

## Decision

Implement the new resource runtime against PostgreSQL using parameterized SQL, transactions, explicit scoped references and named registered operations. Keep storage/network policy outside the browser SDK. Do not add a separate graph/vector service for the commitment-and-calendar slice. Explicit joins and registered relationship queries are sufficient for its first context path.

Native PostgreSQL 14.17 is available on this development machine and passed the bounded spike below. This version/configuration is a reproducible local test environment, **not a recommendation to deploy that version to production**. Production must select and verify a supported release, configure actual database roles and rerun the appropriate evidence on the intended topology.

One selected resource database is the new persistence foundation. The existing SQLite host remains a legacy compatibility path until explicit imports/migrations are implemented and accepted. This transitional coexistence is not a second mirrored knowledge database and does not authorize silent conversion or broader sharing of old applet data.

## Measured evidence

The isolated runner generated 100,002 synthetic resources, with distinct scoped collections and explicit type references. PostgreSQL ran on a private Unix socket with TCP disabled; `fsync`, `synchronous_commit` and `full_page_writes` were all on. No actual workspace SQLite file, provider credentials, real user data or live agent was accessed.

Twenty-one assertions passed: scoped composite foreign-key rejection, exact type-version absence, one-hop relationships, local complete, idempotency before changed resource preconditions, changed replay conflict, atomic resource/receipt/outbox state, concurrent CAS with 1/5/20 clients, low-privilege read-policy denial/access/revocation, replay access recheck, valid/recorded-time correction queries, explicit derived-content invalidation, dump/restore to another database and immediate-stop restart/receipt recovery.

Twelve timing sets ran: four operations × three repeats, each with five warm-ups and 100 measured queries over the 100k fixture. Observed per-repeat p95 ranges:

| Operation | p95 range |
| --- | --- |
| Exact resource read | 0.025–0.033 ms |
| Grant-filtered list, limit 100 | 0.071–0.078 ms |
| Explicit relationship join | 0.049–0.051 ms |
| Bounded temporal assertion query | 0.028–0.031 ms |

These are local `psql` query timings over warm data. They exclude HTTP, complete host policy evaluation, result projection, model generation and browser rendering. They do not establish an enterprise latency budget or the ten-second product target.

## What the spike does not prove

- Only the available native PostgreSQL candidate was measured. There is no cross-vendor superiority claim. No unmet requirement currently justifies implementing another store before the resource proof.
- Type-version lookup was exercised; trusted artifact digest resolution and executable handler authorization remain host acceptance work.
- Read policies were tested with a restricted role. The disposable cluster owner can bypass row-level security; application actor context must be server-established. The spike's SQL actor parameter and session setting are trusted test inputs, not a secure public API.
- The SQL operation body demonstrates transaction/CAS/replay primitives; it is not shipped business logic. Source identity, applet bindings, session isolation, package installation, invocation payload protection and upgrade behavior remain runtime tests.
- Derived invalidation was explicitly performed in a transaction. No automatic generalized dependency engine was benchmarked. Temporal queries used a tiny fixed assertion fixture, not broad knowledge ingestion or large history reconstruction.
- The backup restored into another database in the same disposable cluster. Independent-environment provisioning, database roles, credential recovery and deployment-level disaster recovery remain unverified.
- Concurrency correctness at 1/5/20 clients passed. Sustained mixed-workload p50/p95, every proposed size tier, semantic retrieval quality and complete W01–W20/S01–S20 host evidence remain outstanding.

## Gate disposition and implementation sequence

This is an explicit staged refinement of Gate B, made under the user's end-to-end implementation instruction: the measured storage primitives select PostgreSQL and permit isolated/additive runtime implementation. **It does not mark the entire original Gate B workload complete.** The new path must remain behind its resource-specific configuration/API boundary while host and browser evidence completes the remaining cases.

Implement scoped resources and operations, then execute the shared-resource, calendar-state, package, session/revocation, replay/recovery and legacy-import workload against the actual host. Record failures and limitations. Do not migrate existing user databases, remove SQLite compatibility or claim enterprise readiness based only on this spike.

The first local path may use a privately managed development cluster; a configured PostgreSQL connection supports externally managed deployment. Configuration and process ownership must be documented, with no arbitrary network listener or database creation against an unapproved external instance. Test stores use disposable schemas/data directories and are cleaned explicitly.

Reopen this decision if an actual required query/invariant cannot be implemented correctly, if the measured workload misses its agreed budget, or if operational burden outweighs the alternatives. Graph-backed context remains a logical model over scoped resource relationships; vector indexing is optional and requires relevance evidence.
