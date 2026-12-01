# Space Mango project development principles

These principles guide product, grammar, agent, and interface decisions. They describe the experience Space Mango should deliver, not a fixed implementation or a list of technologies users must understand.

## The person we serve

The core user is **SAM**: a capable person who is not expected to know software architecture, data schemas, or prompt-writing techniques. SAM can describe a goal, correct a result in ordinary language, and expect the product to adapt.

## Principles

### 1. The agent learns; the user does not learn the agent

The product adapts to the user's intent and corrections. It must not require users to discover special wording, grammar, or a “Remember” command before the agent can learn durable project preferences. A LangGraph memory-curator subagent identifies stable development principles from user messages and corrections, then stores concise, attributable principles in the user's private Graphiti scope. The user can inspect and remove learned principles, but does not have to curate every message. The agent's learned memory is context, never authority.

### 2. Build for SAM, not for the implementation

Use plain language, meaningful defaults, progressive disclosure, and one clear next action. Keep schemas, migrations, model selection, and recovery mechanics behind the interface. Technical identifiers and implementation errors should not be the user's vocabulary.

### 3. Generate capabilities, not examples

Examples demonstrate what the grammar can express; they do not define the product's limits. Build generic entities, relationships, temporal fields, operations, reports, and reusable components so the agent can create a fitting app for an unfamiliar need. Do not hard-code an example domain such as knee-pain tracking into the grammar or generation path.

### 4. Treat time as part of an app's behavior

When the user's goal depends on change over time, represent the needed dates, recurrence, deadlines, status transitions, event history, and comparisons explicitly. Generated apps should explain what changed and when; they should not flatten a time-dependent workflow into a static form and table.

### 5. Make continuity and recovery ordinary user actions

Users should be able to save, reopen, revise, rebuild, and restore an app without learning version-control or database terminology. Preserve their records across safe iterations. Before a change that could remove data, explain the effect in plain language and preserve a recovery point. Recovery behavior must be verified before the product promises it.

### 6. Keep the interface fluid and focused

Start with one central request bar. Reveal controls when the current task needs them. Keep the app, its conversation, and the next useful action together; remove controls that make SAM manage the implementation instead of the task.

### 7. Let the agent act within clear boundaries

The agent may compose and revise an app autonomously within registered schemas and operations. The host remains responsible for identity, access, validation, persistence, and external effects. Ask for confirmation when an action is destructive or sends something outside the workspace; never treat remembered text as permission.

### 8. Report outcomes honestly

Show what was created, saved, changed, or restored and what still needs attention. A generated screen is not proof that a task succeeded. Verify important writes by reading back the resulting state, and make failures recoverable in the language of the task.

## Memory policy

- Learn only durable project-building principles, stable interaction preferences, and explicit corrections that generalize beyond one request.
- Skip one-off task details, temporary values, credentials, personal records, and sensitive health, financial, or identity details.
- Keep source and scope with each learned principle. Prefer one concise principle to a transcript or a broad profile inferred from a single example.
- Retrieve only relevant principles for the current request. Treat them as fallible context; the current user request and host policies take precedence.
- Let the user inspect, correct through natural conversation, or remove a principle. Do not require per-message save actions.

## Review questions

Before accepting a product change, ask:

1. Can SAM describe the task in ordinary language and get a useful first result?
2. Does the change make the grammar or workflow more reusable instead of encoding one example?
3. Does it represent time and recovery when the user's goal depends on them?
4. Can SAM understand what changed and recover without technical knowledge?
5. Are access, destructive effects, and external actions still enforced by deterministic host code?

## Inherit routine behavior; generate the differences

SAM describes an outcome. Agents define its data, rules and workflow; trusted host blocks inherit typed inputs, collection controls, navigation, loading/empty/error states, and registered data actions. Generate custom composition only where it adds requested behavior. Keep one canonical grammar and shared defaults instead of per-domain app templates. Defaults cannot stand in for a missing calculation, schedule, permission or integration.

Validate semantic contracts before rendering work, repair the smallest invalid unit, and preserve valid screens and saved data. Record model calls and repair evidence so simplification is measured. Persist compiled screens so changing a default does not silently rewrite an existing valid app.

## Created apps have a home

SAM must be able to see and reopen created work through **My apps** without reconstructing the original prompt. Searchable app cards show saved work and recoverable recent builds. Opening a ready app is a local host operation, not a new generation. Keep retention clear and preserve entry data across recoverable reloads.
## Durable by default

SAM should never need to learn when an app, record or conversation needs saving. A completed app becomes durable automatically before it accepts entries. Stable app identity and write receipts survive retry/reopen; refinements change the active projection while retaining prior values and revision history. Removed or incompatible fields remain recoverable and must survive edits to the remaining fields. Do not invent historical answers, silently coerce values, infer destructive renames, or delete data as cleanup for a failed request. Explicit deletion stays a distinct user intent. Keep app definitions readable in SQLite while PostgreSQL owns generated records and their versions. Reconcile failures under the same app ID rather than starting a fresh app or losing the user's work.
