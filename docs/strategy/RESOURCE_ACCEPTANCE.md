# Resource assistant implementation and acceptance status

Updated 1 November 2026. The user authorized end-to-end implementation after the F00/F01 planning review. This record distinguishes implemented bounded behavior from the broader epic goals. Operating instructions: [resource assistant guide](../architecture/RESOURCE_IMPLEMENTATION.md).

## Implemented proof

The new `/assistant` experience uses PostgreSQL collections shared by Today and Weekly Review, with local create/complete/reschedule, immutable interface adaptation/restore, private applet package export/install, explicit legacy import, actor-owned execution resume and current grant checks. It retains the existing studio, SDK and SQLite applets.

The storage ADR uses a staged local-proof gate: PostgreSQL is selected from an actual isolated invariant/recovery spike, while product/host/browser cases are then tested on the selected implementation. It does not assert that all vendor comparisons or future enterprise gates were complete before coding. No vector/graph service was added because this slice resolves registered capabilities and explicit relationships directly.

## Epic disposition

| Epic | Implemented and evidenced | Remaining / not claimed |
| --- | --- | --- |
| F00–F01 | Reviewed architecture, strict contract specifications and full-validator implementation | Broader domain contracts remain future registered extensions |
| F02 | Native PostgreSQL invariant/recovery/timing proof; storage ADR; exact structured discovery | No cross-vendor benchmark or fixed thirty-query semantic-retrieval quality study; no vector relevance claim or production topology benchmark |
| F03 | Independent collections, scoped access, atomic versions/receipts/outbox, repeat-safe explicit legacy import | No automatic conversion of every legacy applet; operational backup/retention rollout remains deployment work |
| F04 | Local registered operations, read-only paged calendar adapter, source-account identity and explicit coverage states | Real-account Google browser acceptance and external writes remain open |
| F05 | Self-contained `applet.md` manifest compiler, exact pins, sanitized export/fork/install and reserved publisher checks | Referenced files, arbitrary layouts/types/code and public distribution are not supported by this package version |
| F06 | Persisted runs/checkpoints, matching receipts, typed state validation, UI cancellation/stale-response guards and restart resume | No distributed worker scheduler, unattended external-effect workflow or universal cancellation guarantee |
| F07 | Exact scoped resource/context reads, explicit relationships, bounded evidence/assertion temporal history and invalidation APIs | No generalized extraction/GraphRAG/embedding pipeline, full historical world reconstruction or privacy-certified erasure across backups |
| F08 | Canvas personal-assistant flow, live-connector boundary plus deterministic browser fixtures, local operations independent of model/calendar network | No live-provider acceptance for the new path, user adoption study or under-ten-second live p95 claim |
| F09 | Private contract export, inspect/install/fork primitives and explicit version/digest compatibility | Public catalog, publisher-verification/moderation/governance and independent-user field study remain open |
| F10 | Owner/read/write collection grants, selected shared scopes, revocation denial, read-only planning and personal-source separation | Enterprise provisioning/admin, deployed OIDC/secret custody, production audit/retention and organization pilot are not complete |

These distinctions replace earlier blanket “runtime not started” language for the bounded implementation. They do not close unrelated G-series production gaps or convert synthetic tests into real-provider evidence.

## Evidence map

| Requirement | Evidence scope |
| --- | --- |
| Shared resources, CAS, replay ordering, no-change writes and local atomicity | Native PostgreSQL resource-store tests; HTTP read-back tests; isolated SQL spike |
| Two actors/read-only/revocation and guessed scopes | Store integration plus HTTP request-context tests using trusted fixture provisioning; no client identity backdoor |
| Separate session presentation and retained data on uninstall | Store lifecycle tests and browser instance/session-local UI; no claim of full collaborative editing |
| Provider identity, partial/empty/unavailable/denied results | Modeled Google adapter tests, normalized source fixtures and HTTP account-switch tests |
| Durable resume and UI restore without data changes | HTTP restart tests and Chromium/Firefox/WebKit browser flow |
| Private package export/install and invalid source rejection | Contract tests, HTTP and browser fixtures; exported data contains only definitions |
| Legacy source remains unchanged; invalid batch rollback; repeat safety | SQLite-to-PostgreSQL HTTP import acceptance and failure-injected store tests |
| Temporal correction, evidence invalidation, current access | Bounded store tests and SQL history probe; no general knowledge ingestion |
| SDK independence, clean package and kit subpaths | Existing SDK tests and package/consumer smoke checks |

The storage spike is [recorded here](evidence/resource-storage-postgresql.json). The [release verification record](evidence/2026-11-01-resource-release.json), [assistant browser results](evidence/2026-11-01-resource-browser.json) and [legacy browser results](evidence/2026-11-01-studio-browser.json) record the final local checks: 40 SDK tests, 60 host tests with PostgreSQL, 25 self-provisioned resource acceptance tests, package consumer smoke, three assistant engines and six legacy configurations. Always distinguish the PostgreSQL proof's row-level-security experiment from this runtime's actual application-policy/SQL-constraint enforcement; runtime RLS is not claimed.

## Release boundaries

The app is a working local end-to-end resource proof. Default loopback identity is for development. Shared deployment requires the existing OIDC configuration plus production identity/session/credential and infrastructure work. Provider credentials remain memory-only. Personal calendar access is not inherited by selecting a different workspace. Exact APIs are authoritative; search and model output do not grant permissions or assert effect success.

Use the documented independent acceptance commands before deployment. No real user/credential corpus is included in committed evidence. Browser runs use synthetic records and deterministic agent output; composition events are synthetic and WebKit is not native Safari certification. Future implementation should target the remaining rows explicitly rather than claim the entire epic backlog complete.
