# Space Mango social collaboration direction

**Status:** The React task workspace and local host now include task-scoped invitation, membership, chat, shared generated-app data, view/contribute checks, revocation, and configuration-only copy paths. Synthetic two-actor HTTP and ResourceStore acceptance pass; live production-account browser acceptance remains unverified. The former /social-prototype route has been removed; collaboration belongs in the task-local workspace.

## Product decision

Borrow Wabi's task-centered collaboration pattern, not its complete navigation shell. Space Mango stays prompt-first at home; once a task exists, people, messages, decisions, and outcomes can live with that task.

The first useful social unit should be a **shared task space**. It gives a small group one place to discuss a task and see changes without requiring a global chat, public feed, contact directory, or persistent social sidebar.

## Growth and scalability feedback

Social features can help product growth when one person's useful task naturally brings another person into the product. A task invitation can create a low-friction acquisition path, while a shared plan and visible contributions can give the group a reason to return. That is a possible distribution and retention loop, not an automatic network effect: invitees need to accept, complete a useful action, and return to another shared task.

Social features do not make the software system scale by themselves. They add identity and invitation abuse controls, per-task authorization, revocation, message storage, concurrent edits, delivery and retry behavior, notification preferences, and eventually realtime infrastructure. Start with task-scoped invitations, membership, conversation, and activity. Consider a cross-task shared-work list only after people repeatedly collaborate across tasks; add global People, direct messages, presence, or calls only when observed usage justifies their separate cost.

Measure invite acceptance, invitee activation, time to first contribution, shared-task completion, repeat collaboration, retained collaborators, permission denials, revocation latency, and reports of unwanted access. Invitation count by itself rewards sending more invitations without proving that the product became more useful.

## Current collaboration UI

The React task workspace presents the agent conversation beside the generated app and exposes task-scoped members, invitations, and app copying. Invitations create a link for a specified email; the host does not send email. Copy app duplicates configuration only, without records, conversation history, or shared access.

The conversation is the existing app's thread: member prompts go through the app agent and validated update path, and message records retain author and time. The app's generated records use an app-scoped ResourceStore workspace with per-member reader/writer grants. Viewers cannot submit agent requests or perform app writes. Contributions remain subject to the app's existing operation bindings and destructive-schema confirmation.

The old `/social-prototype` sample-data route and assets have been removed. Calls are not included because they need a real media service and device-permission flow.

## Evidence and current baseline

The Wabi inspection directly observed a People destination, New chat, New call, Invite, a pending invite, and a generated task app displayed beside its conversation. The inspection did not exercise invitation acceptance, send messages, start a call, or change sharing settings. See the [Wabi inspection record](WABI_PRODUCT_INSPECTION.md) for limits and evidence details.

The legacy Options panel still has an advanced collection-level **Share this collection** control. It grants the whole selected commitment collection and its notes; calendar access stays separate. It is independent of task sharing.

The React task workspace now offers task-scoped invitations to a verified matching email, view/contribute roles, attributed messages, shared generated-app data, owner removal/revocation, and configuration-only **Copy app**. The host returns an acceptance link but does not send email. The client polls messages rather than using realtime delivery. Synthetic two-actor HTTP tests and ResourceStore grant tests cover invite acceptance, read/write roles, attribution, copy scope, and revocation. A live browser run with two separate production accounts has not been performed. There is no presence, notification delivery, or call service; test coverage does not establish production deployment readiness.

## Next acceptance work

### 1. Share one task

After a task is created, offer one **Share** action in that task's header or task options. The share sheet names the task and shows exactly which task data and files will be visible before an invitation is sent. It must not silently grant access to the owner's other commitments, calendar, API keys, or private context.

For the initial role set, use **Can view** and **Can contribute**. Viewers can read the shared task and its conversation. Contributors can comment and edit the task's shared fields through the host's authorized operations. Destructive actions and external side effects still require the existing approval flow and server-side permission checks.

Invitations need a trusted recipient identity, an expiry, single-use acceptance, and a server-issued membership. The browser must not be able to choose or impersonate the accepting actor. If the deployed identity provider cannot verify a recipient, keep invitations unavailable rather than presenting actor IDs as a normal consumer flow.

### 2. Keep the conversation with the task

Give each shared task one conversation. Messages, task changes, approval requests, and confirmed operation results appear in that context with an author and time. This is the useful part of Wabi's thread boundary: people can see what the conversation is about and which task surface it belongs to.

Do not expose a separate direct-message inbox in the first release. A task conversation is available only to the task's current members, and the agent can use only the task data that those members are authorized to see.

### 3. Keep people contextual

Show the task's members and invite controls in its share panel. Do not add a global People directory, public profiles, social graph, or broad Explore destination until users repeatedly need to move between shared tasks and there is a reviewed account model.

### 4. Defer calls and broad notifications

Wabi exposes New call and reply notifications, but the inspection did not validate their end-to-end behavior. Calls add realtime media, device permissions, availability, and reliability requirements; they do not belong in the first Space Mango collaboration slice. Start with in-app task activity. Add per-user notification preferences only after shared-task participation works and users can control which events reach them.

## Grammar and UI implementation order

Keep first-party V2 grammar small and stable. Application-specific visuals use the typed `ComponentRegistry` extension contract and host-scoped data bindings; they do not need new core tokens. The current extension path supports display-oriented components. Before building a production conversation composer, member picker, or invite controls, add an optional Collaboration Kit whose components declare their named events and provide keyboard-operable native DOM controls alongside Canvas drawing and accessibility semantics. The host supplies the task-scoped message/member bindings and event allowlist; the kit never authorizes membership or sends an invitation itself.

Build the collaboration UI in this order: task-scoped member summary and message feed; accessible composer that emits a named `message.send` event; share panel that emits invite intent with the exact task and role; then activity updates from host-confirmed receipts. Keep message persistence, task membership checks, invite acceptance, and operation execution in their separate server modules. This sequence uses Wabi's co-located conversation/task surface while preserving Space Mango's single prompt-first home.

## Module boundaries

| Module | Owns | Must not own |
| --- | --- | --- |
| Collaboration surface | Share sheet, task members, task conversation, responsive entry points | Authorization decisions or invitation token validation |
| Invitation and membership service | Recipient verification, invite expiry/acceptance, membership and revocation | Browser-supplied identity claims or arbitrary task data |
| Shared task store | Task scope, authorized messages, and attributed activity records | The owner's unrelated collections, private calendar data, or provider keys |
| Operation gateway | Per-request authorization, approved writes, idempotency, receipts | Social UI state or identity lookup |
| Notification gateway (later) | Opt-in delivery of task events to the right member | Calls, broad content indexing, or implicit subscription defaults |

### Event hand-offs

These names describe the proposed service boundary; they are not current APIs:

```json
{"type":"collaboration.invite.created","space_id":"spc_…","invite_id":"inv_…","inviter_id":"usr_…","role":"contributor","expires_at":"…"}
{"type":"collaboration.member.accepted","space_id":"spc_…","member_id":"usr_…","role":"contributor","accepted_at":"…"}
{"type":"task.message.created","space_id":"spc_…","message_id":"msg_…","author_id":"usr_…","created_at":"…"}
{"type":"task.access.revoked","space_id":"spc_…","member_id":"usr_…","revoked_at":"…"}
```

The service establishes actor identity from its trusted authentication context. An event ID is not a permission, and consumers recheck current membership before reading or performing an operation. Message text and task contents should not be copied into general telemetry.

## Wider-pilot acceptance boundary

Before a broader shared-task pilot, verify with two distinct real authenticated actors that:

1. An invitee sees only the task and fields explicitly shared with them.
2. They cannot list or read the owner's unrelated collections, calendar, API key, or private context.
3. Viewers cannot write; contributors can use only the approved task operations.
4. Revocation blocks the next read and operation, including an already open browser session.
5. Messages and activity retain the correct author and task scope after reload.
6. Retries do not duplicate a message or an external effect.
7. The task can be shared, discussed, and reviewed on a phone without adding a permanent navigation rail.

Measure invite acceptance, time to first useful shared action, shared-task completion, permission denials, revocation propagation, duplicate effects, and unintended disclosure reports. Invitation volume alone is not success.

## Explicit non-goals for the first release

- Copying Wabi's full sidebar, global People page, or Explore catalog.
- Direct messages that are not attached to a task.
- Calls, contact syncing, presence, public profiles, or a social feed.
- Sharing an entire personal collection as the default task-sharing behavior.
- Letting the model infer that a person's data, calendar, or permissions are shared.

The current collection grant can remain an advanced owner action with its explicit collection-wide disclosure. It does not satisfy the proposed shared-task acceptance boundary.
