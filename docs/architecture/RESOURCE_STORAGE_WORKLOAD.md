# F02.1 — bounded storage and retrieval evaluation workload

Date: 31 October 2026. Status: **workload specification complete; no candidate benchmark executed**. Inputs are [ADR 0001](decisions/0001-resource-runtime-baseline.md), [F01 contracts](FLOW_RESOURCE_CONTRACTS.md) and their [semantic cases](contracts/semantic-cases.json). This specifies a reproducible comparison; it is not a database choice or migration approval.

## 1. Decision to make

Select one primary persistence path for the commitment/calendar proof, with exact contracts, scoped relationships and recoverable operations. Determine whether lexical search and explicit relationships suffice for the first retrieval loop; add semantic indexing only when it supplies measured benefit.

Start with PostgreSQL as the baseline candidate. Evaluate one alternative, SurrealDB or XTDB, only against a named material requirement (integrated graph/vector composition or native temporal history). Avoid implementing full adapters for every database. Pin and record the actual available release, storage backend, extensions, durability settings, deployment shape, client library and license. Do not assume current documentation describes the installed release.

Gate A and F01 specification are complete; executable spikes may now be designed outside shipped runtime paths. No new database dependency, live integration, executable spike, installation or migration occurs in this documentation ticket.

## 2. Fairness and reproduction

All candidates must implement the same logical operations and expected outcomes. Physical tables/indexes/query syntax may differ; document candidate-specific code and configuration. No candidate may pass by omitting authorization, receipts, historical records or durability work charged to another candidate.

The runner will use isolated disposable stores, synthetic/de-identified fixtures, fixed UTC evaluation instants and deterministic fixture seeds. It must not open the workspace's real SQLite file or import real credentials. Keep provisioning/migration code outside `src/` and shipped workspace paths. Setup teardown must target only explicitly created evaluation resources.

Freeze a fixture manifest and expected-result hashes before timing. Persist actual registry artifact bytes/digests for the spike; F01's repeated-letter example digests are structural placeholders and are not trusted registry fixtures. Validate shape with the reference schemas, then enforce the semantic rules through the candidate adapter/host checks. Report which invariants the database enforces and which require custom code.

## 3. Logical fixtures

| Fixture | Required content |
| --- | --- |
| Scope boundary | Personal tenant A with private workspace A; organization tenant B with shared workspace B; a second private workspace in tenant A |
| Actors | A personal owner, a second identity granted bounded access in B, and an outsider; include revoked and read-only grants |
| Resources | Open/completed and dated/undated commitments; exact immutable type pins; distinct record versions |
| Applets | Today and Weekly Review bind the same authorized collection; another installation binds a private independent collection |
| Sources | Two registered synthetic calendar accounts with overlapping provider event IDs and recurring occurrences; empty, stale, unavailable, denied and partially paged responses |
| Relationships | Explicit concerns-meeting links, protected relationship metadata, malformed/cross-scope candidates and similarly named unlinked records |
| Execution | New, active, completed and failed invocation receipts; replay keys; waiting runs; a run with an unresolved possible effect |
| History/evidence | A small assertion-history probe with changed valid/recorded intervals, retracted/deleted evidence and a derived summary with source dependencies |

The history probe is a storage capability exercise for later F07, not a declaration that the first resource schema contains a full bitemporal knowledge engine. Its logical record is an assertion ID, scoped subject reference, predicate/value, evidence reference, valid interval, recorded interval and status. Both dimensions and expected historical results must be specified in the fixture manifest before adapter implementation.

Dataset tiers: correctness fixture with 100 commitments; personal tier with 10,000; growth sensitivity tier with 100,000. Define scoped distributions, relationship/source ratios and payload sizes in the frozen manifest. These are experimental workloads, not expected user volume, product limits or scale claims. Generate equivalent record values and access distributions for every candidate.

## 4. Mandatory correctness matrix

Every semantic case S01–S20 must map to an executable assertion or an explicitly unimplemented result. Unimplemented or skipped required behavior does not count as a pass.

| Workload ID | Exercise | Expected result |
| --- | --- | --- |
| W01 | Exact installed/enabled/ready discovery with explicit type/operation pins | Return only eligible authorized instances; no semantic-search guess establishes readiness |
| W02 | Get/list with status and due-date filters, stable ordering and pagination | Exact expected IDs/versions and coverage; invalid or scope-switched cursor rejected |
| W03 | One-hop registered concerns-meeting expansion | Correct explicit neighbors; no inferred name-based merge or hidden relationship disclosure |
| W04 | Create a commitment and read it from both applet bindings | One resource ID/version; successful receipt and matching read-back |
| W05 | Concurrent complete/reschedule requests with the same expected version | One changed version; losing request conflicts. No lost update or false success |
| W06 | Replay winning completion with original expected version, then changed payload | Original authorized receipt without a second mutation; changed fingerprint conflicts before any new effect |
| W07 | Reschedule to unchanged normalized due value | Successful no_change receipt; no resource version increment or change event |
| W08 | Duplicate local delivery and outbox redelivery | One local effect; repeat-safe publication consumption and traceable receipt |
| W09 | Interrupt after commit but before UI refresh/publication; reopen store | Resource/receipt/outbox agree; safe recovery and no replayed local mutation |
| W10 | Revoke actor, instance or source access while a view/context is cached | Subsequent exact reads, traversal, result replay and delayed writes deny access; no protected counts/snippets leak |
| W11 | Calendar timeout, partial pages, invalid item or source mismatch | Explicit unavailable/partial status; never complete-empty success or cross-source contamination |
| W12 | Disable/uninstall one presenting applet | Shared collection, other applet and receipts survive; removed instance cannot perform new operations |
| W13 | Two sessions navigate/edit drafts over the same collection | Independent active screen, focus, draft and selection state |
| W14 | Historical correction with late-recorded information | Correct valid-as-of and recorded-as-of results; superseded assertions remain distinguishable |
| W15 | Historical query after revocation; delete evidence used by summary | Current policy still applies; dependent artifacts invalidated/redacted according to declared retention policy |
| W16 | Incompatible type/operation pin or upgrade during a waiting run | Fail exact resolution or require explicit migration/reauthorization; no silent change of approved meaning |
| W17 | Source identity collision across accounts/calendars/occurrences | Distinct stable references and unambiguous read-back |
| W18 | Invalid execution dependencies, missing successful receipt or unknown outcome | Reject inconsistent terminal state; preserve original invocation for reconciliation |
| W19 | Backup/restore into an isolated fresh environment | Recover declared durable state; re-establish current authorization/connector validity before exposing restored content |
| W20 | Failure-injected legacy import | Private namespaces preserved, mappings traceable, retry safe and legacy store unchanged/usable on failure |

External reads use deterministic adapter fixtures first. W09 proves local transactional recovery; it does not establish universal external exactly-once execution. Real Google read acceptance belongs to F04/F08 and must be reported separately.

W12–W13 and related installation/session checks are shared host/application invariants, not database-engine features. Reuse equivalent host behavior across adapters and report its implementation/latency separately; attribute any candidate-specific enforcement work explicitly. W14–W15 require only the bounded history/evidence fixture and queries described above, not a generalized knowledge-ingestion, extraction or summarization engine.

## 5. Retrieval comparison

Use a fixed labeled request set before tuning: 12 exact-reference/explicit-capability requests, 8 lexical variants, 5 ambiguous or unrelated requests and 5 scope/staleness boundary requests. Labels identify expected applet/run/resource candidates, required evidence, permissible alternatives and abstention. Use synthetic representative requests first and report that limitation. Add consented representative user requests before claiming product retrieval quality.

Compare progressively:

1. Exact IDs, capability compatibility, current policy and typed resource queries.
2. Lexical candidates plus bounded explicit relationship expansion.
3. Optional semantic candidate ranking with the same current-policy and exact-read checks.

Semantic embeddings need a pinned model/version and fixture provenance. Synthetic vectors can test plumbing but cannot establish semantic relevance. Indexing cost and model calls are reported separately; do not compare one candidate's precomputed vectors to another's online embedding time without disclosure.

Report top-one eligible applet precision, candidate recall, correct unfinished-run recovery, abstention accuracy, false reuse, unauthorized exposure, stale/incomplete context handling and evidence coverage. Report denominators and per-case outcomes, not a single combined accuracy score. A semantic method is adopted only for named cases it improves without violating the correctness matrix or blowing the measured budget.

## 6. Timing and cost protocol

- Record hardware, OS, host/database topology, network conditions, version/configuration, fixture hashes, indexes, custom code and extension/license requirements.
- Run correctness before performance. A failing candidate cannot win on speed.
- For each applicable operation/tier/concurrency condition, record five warm-up iterations and at least 100 measured iterations. Keep explicit cold-start/reopen observations separate. Repeat the mixed workload independently at least three times; retain sample counts and raw timing summaries.
- Reset fixtures or use independent equivalent resources for measured mutation iterations. Repeating complete on one already-completed record benchmarks a precondition error, not mutation throughput. Replay/conflict cases have their own labeled samples and expected state transitions.
- Compare concurrency of 1, 5 and 20 workers on the same logical workload; distinguish conflicting writes from independent work. Do not count expected version conflicts as successful mutations.
- Report p50/p95 and failures for policy+exact read, mutation through durable receipt, relationship expansion, history reconstruction and context assembly. Include retries/timeouts rather than discarding them. State commit durability and read-after-write guarantees.
- Report setup time, storage/index size, indexing lag, custom implementation burden and estimated deployment cost separately from request latency. Do not replace measurements with vendor benchmark numbers.
- This experiment excludes live LLM generation and Canvas rendering. F08 must combine real provider, host and browser measurements for the under-ten-second useful-result target. No database microbenchmark alone proves that target.

No numeric storage latency release threshold is set by this document. The initial comparison establishes a baseline; the storage ADR must declare the chosen workload budget and its contribution to the product target before Gate C acceptance collection. Correctness gates are mandatory regardless of latency.

## 7. Candidate evidence and decision record

Each candidate report records fixture/schema hashes, source revision, exact configuration, enforced-versus-custom invariants, W01–W20 outcomes, S01–S20 coverage, retrieval per-case results, timings/sample counts, fault-injection/restore observations and limitations. Evidence contains no credentials, private user data or raw reasoning.

Stop when a candidate meets the required semantics and its cost/complexity is understood. Further exploration must name an unmet requirement or a material trade-off. If no candidate passes, report the failed invariant and revise the design explicitly; do not silently weaken ownership or recovery to finish the benchmark.

F02.2–F02.3 execute and analyze the comparison. F02.4 records the selected store and consequences (or insufficient evidence). **Gate B remains open until those results exist.** F03 migration begins only after that decision and its compatibility/recovery plan; this workload does not install services or alter existing data.
