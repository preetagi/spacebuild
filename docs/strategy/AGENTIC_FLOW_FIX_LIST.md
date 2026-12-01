# Agentic Flow Fix List

This list turns the current app-building and shared-chat gaps into prioritized work. It describes a target flow; none of the items below should be read as implemented until the acceptance criteria pass.

## Implementation status

- **P0 app-definition concurrency:** Implemented expected-base-revision checks on session/applet definition updates. Pinned applet writes use a transaction-level compare-and-swap; stale competing updates return `APP_REVISION_CONFLICT`, and the client reloads the winning revision before the requester retries. A focused two-client race regression was added. Runtime execution of the HTTP regression suite is still needed where local loopback binding is permitted.
- **Shared chat refresh:** The React client now keeps polling shared messages during its own work and merges server updates without discarding local-only messages. This improves message visibility but is not a durable request lifecycle or job queue.
- **Still open:** Durable change-request records/status, background child jobs independent of the browser stream, parent intent classification and clarification, queued or conflict-resolved joint edits, and a unified routing contract.

## Target interaction

```text
User message ──> Parent chat agent ──> classify intent
                       │                  ├─ answer / clarify in chat
                       │                  ├─ apply a small app edit
                       │                  └─ delegate an app build or larger edit
                       │                           │
                       └<── status/result ── Child app worker
                                                   ├─ checkpoint progress
                                                   ├─ request missing input
                                                   └─ return validated proposal
```

The parent remains responsive while a child build runs. Delegation does not grant new data or operation permissions: the host continues to validate proposals and authorize writes. In a joint chat, the shared task owns the request, its status, and its result; collaborators can see who requested what and whether it was applied.

## P0 — Prevent concurrent app-definition changes from overwriting each other

**Problem:** A refinement checks `baseRevisionId` when proposal generation begins, then saves through an unconditional app-definition upsert. Two collaborators can start from the same revision and the later save can replace the earlier change.

**Fixes:**

- Require `expectedBaseRevisionId` on every app-definition update.
- In the same transaction as the write, compare it to the current head revision. Reject stale updates with a structured conflict response and the current revision ID.
- Never automatically retry a stale proposal by overwriting the new head. Rebase/re-propose against the new revision, or ask the requester to resolve an incompatible change.
- Keep message persistence and app-definition persistence consistent: a request must not show an assistant success reply unless its revision committed.
- Preserve already-applied app state when schema migration or an optimistic-concurrency check fails.

**Acceptance:** Race two updates based on one revision. Exactly one commits; the other receives a conflict. The stored head contains the winning revision, no update disappears silently, and each request has an accurate outcome in the shared conversation. Cover compatible rebase and incompatible conflict behavior.

## P0 — Track shared change requests as durable work items

**Problem:** The shared chat stores user messages, but a refinement has no shared pending/running/completed/failed lifecycle. A failed proposal can leave an unanswered user message. Collaborators cannot tell whether another person's request is underway.

**Fixes:**

- Create a durable request record before generation with request ID, app ID, author, prompt/message ID, base revision, status, timestamps, and eventual result/conflict details.
- Use explicit states: `queued`, `clarifying`, `running`, `committing`, `completed`, `failed`, `conflict`, `cancelled`.
- Make state transitions idempotent and scoped to an authorized app member. Record status changes as they happen; avoid treating a user message by itself as evidence that work started or succeeded.
- Surface request status and the final result in shared chat for all collaborators. Keep failures and conflicts visible with a recovery action.

**Acceptance:** A second collaborator can reload during every lifecycle state and see the same request owner, status, and outcome. Provider failure, cancellation, stale revision, and successful commit each produce one durable terminal state without duplicate replies on retry.

## P1 — Keep chat responsive while the app worker runs

**Problem:** Initial app creation waits on a streamed build request, and the composer disables submission while busy. The server has durable build checkpoints, but the active build is tied to the client stream; this is not parent/child delegation with an independently addressable worker.

**Fixes:**

- Introduce a parent chat turn that acknowledges the request and returns promptly after creating a child build/refinement job.
- Run the child through a durable job/checkpoint identity, independent of the browser connection. Disconnecting or navigating away must not silently cancel work; cancellation must be an explicit user action.
- Replace the single `busy` gate with per-request state. Permit follow-up chat messages while a build runs, without allowing duplicate submission of the same request.
- Stream or poll job events into a visible activity timeline, including blueprint, screen progress, validation/repair, waiting-for-user, completion, failure, and cancellation.
- Bind child results to the originating task and base revision; show a preview/diff and commit only after current-version validation.

**Acceptance:** Start a build, send another chat message, navigate away and reopen the task. The chat stays usable, the job resumes visibly from durable state, only one worker owns a job lease, and cancellation is explicit. Test provider timeout and worker restart/reclaim.

## P1 — Clarify before delegating an underspecified app request

**Problem:** A new app request starts generation directly. The current clarification/handoff check is for edits to an existing app and uses a deterministic instruction gate; it is not a general intake/clarification step for new builds.

**Fixes:**

- Have the parent classify each message as chat response, app edit, new app/build, or unrelated task.
- Before delegation, check whether the request contains enough information to establish the app's goal, primary data, and required outcomes. Ask only the smallest consequential question set; do not block clear requests with unnecessary intake.
- Store the clarification state with the task. A user's answer resumes the same request rather than creating a duplicate build.
- Be explicit when requested behavior needs an unavailable data source or operation; do not imply the child can invent permissions or integrations.

**Acceptance:** Clear requests delegate without a questionnaire; ambiguous requests pause in `clarifying` with a focused question; the answer resumes the original request; unsupported capabilities are explained before the build is represented as feasible.

## P1 — Coordinate simultaneous requests in a joint app chat

**Problem:** Client-side busy state only blocks a second request from the same browser. Separate collaborators can refine the same app concurrently. Shared-message polling also skips refresh while a local request is busy.

**Fixes:**

- Choose an explicit concurrency policy per app: serialize definition changes through a queue, or allow parallel proposals with mandatory optimistic commit and visible conflict resolution. Do not rely on browser-local busy flags.
- Refresh shared request state independently of local composer state; use event streaming where available, otherwise poll without replacing unsaved local UI messages.
- Preserve author attribution and show the requester's identity on each queued/running/result item.
- Treat conversation append and request creation as idempotent. Ensure retries cannot create duplicate jobs or assistant outcomes.

**Acceptance:** Two authenticated contributors submit overlapping changes from separate clients. Both requests and authors remain visible, the selected concurrency policy is enforced server-side, no app update is silently lost, and both clients converge on the same committed revision and request states.

## P2 — Make edit handoff and build routing one consistent contract

**Problem:** Existing-app edits have a special handoff response, while new builds use a separate endpoint and lifecycle. This fragments routing, status, clarification, and recovery behavior.

**Fixes:**

- Define one versioned task-intent result for `answer`, `clarify`, `edit`, `delegate_build`, and `unsupported`, with a short user-facing acknowledgment and durable request ID where work is delegated.
- Have the parent own routing and conversation responses; keep the app worker focused on proposing and validating app changes.
- Carry task/app ID, actor identity, base revision, capability context, and correlation ID through every child call and checkpoint.
- Keep authorization and final validation host-owned; model/agent outputs remain proposals.

**Acceptance:** The same intent contract covers first build, follow-up edit, separate app request, clarification, unsupported request, and retry. Contract tests verify routing; authorization tests prove delegation does not widen capabilities.

## Suggested implementation order

1. Add atomic expected-revision checks to app-definition persistence and a two-client race regression test.
2. Add durable shared request records and terminal outcomes; link user and assistant messages to request IDs.
3. Decouple build/refinement jobs from the chat HTTP stream and expose resumable status.
4. Add parent classification and clarification/resume behavior.
5. Add shared live status, queue/conflict UX, and end-to-end two-client acceptance.
6. Consolidate legacy handoff and build routes under the shared task-intent contract.

## Current-evidence boundaries

- The app builder already uses a LangGraph state graph for blueprint, screen generation, validation, repair, and checkpointed progress. That is an internal build workflow, not a parent chat agent delegating an independently running child job.
- Shared chat records are durable and attributed, and contributors can request app refinements. The records do not yet represent a durable refinement lifecycle.
- Record-level writes already use expected versions. That protection is separate from app-definition revision concurrency.
- Existing automated collaboration checks cover invitations, role enforcement, shared message persistence, and authorized app writes. They do not prove concurrent app-definition updates are conflict-safe or that two browsers stay in sync during simultaneous agent work.
