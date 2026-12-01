---
name: flow-interface
description: "Compose and validate Flow Canvas interfaces using the host's current grammar, data bindings and action capabilities. Use when an agent must create or adapt a Flow workspace; execution of business actions remains a separate host operation."
---

# Flow interface composition

Produce a declarative interface over resources the host already offers. Learn the live contract before inventing syntax: the host's generated catalog is authoritative for components, bindings, actions and limits.

This skill is portable instruction material. It does not install an MCP server, connect a provider, grant application permissions or automatically make HTTP tools available. Use the authenticated host URL/session and selected workspace supplied by the user or host application. Do not assume a fixed localhost port or another workspace's access.

## Discover only what is needed

Fetch `GET /api/assistant/grammar?topic=index`, retaining `grammar_version`, `catalog_version` and `digest` from the response. Preserve the selected workspace query parameters (`tenant_id`, `workspace_id`, and explicit `collection_id` when present) on discovery and validation requests. Include the selected installed applet as `instance_id` in discovery query parameters and validation/tool-dispatch request bodies; its offered operation pins determine the effective grammar.

Use the index to choose details:

- `topic=components` for supported syntax, positional arguments, kits and escaping.
- `topic=bindings` for typed view-model paths and collection fields.
- `topic=actions` for enabled event names and their host behavior.
- `topic=examples` for current valid composition examples.
- `topic=full` when the request needs the complete supported grammar.

Prefer relevant topics to repeatedly placing the full catalog in every prompt. Cache only by the returned grammar identity and workspace/capability context; refresh after a workspace, permission, kit or binding change. Never interpret cached action names as a durable execution grant.

If the host exposes callable tools, fetch `GET /api/assistant/grammar/tools` and register its current `flow_describe_grammar` and `flow_validate_surface` descriptors through the agent framework's normal tool adapter. Hosts can dispatch these descriptors through `POST /api/assistant/grammar/tool` with `{ "name": ..., "arguments": ..., "instance_id": ... }`. Otherwise use the authenticated HTTP discovery and validation endpoints directly. Tool registration is host/framework work, not something prose in this skill accomplishes.

## Compose a surface

A surface has `title` and `intent`. `intent` is the supported V2 screen grammar, not HTML, CSS, SQL or executable JavaScript.

Use registered components and their exact positional arguments. Follow catalog escaping and nesting limits. Bind changing content to declared view-model paths instead of embedding guessed records. For tables, lists, searches and charts, use the collection and field combinations the bindings topic permits.

Only use currently offered action names. A button can request a host operation; it cannot implement that operation or grant permission. Preserve host form-field names for capture and selected-record actions so their typed inputs reach the existing handler. Do not add a working-looking control when the required capability is unavailable; explain the limitation or ask for the missing binding.

A custom assistant plan uses:

- `view: "custom"` and `surface: { "title": ..., "intent": ... }`.
- Supported `focus` and `sections` from the plan schema supplied by the host.
- `title: null` and `due_date: null`; those fields are reserved for capture-prefill plans.
- `grammar_digest` from discovery, so activation is checked against the exact effective contract.
- An honest `explanation` of what the interface presents, without claiming reads or writes already occurred.

The host-supplied plan schema decides any additional required fields. If the host version does not offer custom surfaces, use its supported plan format rather than guessing an upgrade.

## Validate before proposing activation

Call `flow_validate_surface`, or POST to `/api/assistant/grammar/validate` with:

```json
{
  "surface": {
    "title": "Commitment overview",
    "intent": "card-[ heading-'Commitment overview';1 table-'Commitments';viewModel.commitments;'title,due,status' ]"
  }
}
```

Pass the discovery response’s `digest` as `grammar_digest` when supported by the tool/request schema. Validation returns its current `grammar_digest` and `grammar_version` for comparison. The example is illustrative; its binding must exist in the selected host scope. Use live examples when the component vocabulary differs.

A valid result means the surface passed the host's current declarative checks. It does not execute business actions, save an applet, prove that external data is fresh, or promise completion of the user's task.

For a stale grammar result, refresh discovery and revalidate against that version. For syntax/binding/action issues, correct the named problem and revalidate; do not remove a required behavior merely to obtain a green result. If the required behavior is unavailable, return a clear limitation instead of escalating permissions or generating code.

Activation, persistence and external actions require the host's separate accepted proposal/execution path. Do not invent an apply endpoint or describe validation as installation.

## Keep the three contracts distinct

- **Resource contracts** define data meaning, identity and registered operation signatures. The host supplies them; a new UI does not create a new capability.
- **V2 screen intent** defines presentation and event bindings. That is what surface discovery and validation cover.
- **`applet.md`** packages a reusable composition and its requirements. A transient surface is not automatically a published applet. Use the host's package contract when the user asks to save, install or share one, and exclude private records, credentials and execution snapshots.
