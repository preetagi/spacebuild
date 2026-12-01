# Teaching agents the Flow interface grammar

Updated 6 November 2026. The SDK grammar and the host's application contract serve different purposes. V2 screen intent describes components and event names; the resource host decides which data and operations those components may use. An interface proposal cannot install a capability or execute an operation. Initial app creation in `/assistant` now sends the model the complete V2 screen grammar and accepts a `SurfaceProposal` with generated screens, routes, entities, and action bindings. The root studio still offers TaskSpec v1 as a compact schema-to-standard-CRUD compiler. Neither path contains per-app templates; the model composes from the declared grammar, while the host validates the result and determines which operations actually run.

The browser's `isTaskAppRequest()` boundary in `public/task-intent.js` routes explicit app-building and repeated-tracking language into that full-surface path; for example, requests to make a system, tool, calculator, portal, or tracker are handled by the same grammar. One-off reminders and calendar-monitoring requests remain on the commitments path. The grammar is broad enough to compose many app interfaces, but generated behavior still requires a registered operation and host data contract. A new external service or unsupported business operation must be added to the host before a model can use it.

## One vocabulary, several ways to learn it

The SDK exports `COMPONENT_GRAMMAR`, `COMPONENT_ARGUMENT_ENUMS`, `STRUCTURAL_GRAMMAR`, `GRAMMAR_LIMITS`, `grammarPrompt()` and `grammarJsonSchema()`. The lexer, validator, prompt generator and schema metadata share these definitions. Structural `primary-[ ... ]`, `supporting-[ ... ]`, and `secondary-[ ... ]` regions communicate task hierarchy, receive trusted theme treatments, and expose named accessibility groups. Legacy screens without these roles remain valid; when any semantic section is used, validation requires exactly one primary. Put primary first so source order remains usable when content stacks. Existing `card-[ ... ]` remains valid. Structural discovery declares a 220px minimum child width for `row`; the compiler stacks the row's children if the available width cannot meet that minimum plus layout gaps. Positional enums include heading levels, button/badge variants, input types, chart types and boolean control values. Numeric ranges validate finite bounds, an in-range initial value and a positive step; the Business kit emits numeric updates and native slider semantics. Required enum arguments reject empty strings.

Specialist component implementations can register an optional `agent` contract containing a description and a bounded JSON Schema subset for props. `ComponentRegistry.agentGrammar()` returns metadata only for types that are both registered and agent-allowed; pass it, plus the current allowed binding catalog, to `createLayoutAgentPrompt()` and `grammarJsonSchema({extensions, bindings})`. A prop can opt into scalar or collection interpolation with `x-binding`; `InterfaceRuntime` requires a matching `componentBindings.isAllowed(path, kind)` policy before it resolves the host view-model value. It then checks the resolved value against the declared schema and host validator before layout. Host-only registrations and allowed registrations without a declared agent schema are not offered to the model. This keeps application-specific component types out of the fixed V2 token list. The workspace currently registers no such specialist extensions, so its scoped catalog remains unchanged.

`grammarJsonSchema()` describes a bounded string with `x-component-grammar` annotations. A general JSON Schema validator cannot validate the language inside that string. Always run `AgentOutputValidator`, then host binding/action validation, before activating untrusted intent.

The separate workspace host generates a **scoped catalog** from those public SDK exports. It includes the full syntax, enabled kits, explicit unavailability reasons, typed bindings, permitted action names, examples, escaping and stricter host limits. It returns no business records or credentials. It does not add model or network dependencies to the SDK.

## Discovery and validation API

Start the workspace and use its authenticated same-origin session. Preserve the selected `tenant_id`, `workspace_id`, optional `collection_id`, and `instance_id` when discovering or validating. An instance's registered operation ceiling, current collection role and source availability determine the effective contract. A writable personal collection does not make a read-only applet writable.

| Request | Result |
| --- | --- |
| `GET /api/assistant/grammar?topic=index` | Versions, scoped digest, topics, component names, usable components and limits |
| `GET /api/assistant/grammar?topic=components` | Positional component syntax, enum values, availability and escaping |
| `GET /api/assistant/grammar?topic=bindings` | Offered scalar, collection, projection and form-field types |
| `GET /api/assistant/grammar?topic=actions` | Currently permitted UI event names and corresponding host effects |
| `GET /api/assistant/grammar?topic=examples` | Valid examples for this scope |
| `GET /api/assistant/grammar?topic=full` | Complete scoped catalog |
| `GET /api/assistant/grammar/tools` | Provider-neutral describe/validate tool descriptors |
| `POST /api/assistant/grammar/validate` | Validate `{surface, grammar_digest?, instance_id?}` without saving, rendering or executing |
| `POST /api/assistant/grammar/tool` | Dispatch `{name, arguments, instance_id?}` to one of those two read-only tools |

`flow_describe_grammar` accepts a topic and optional component-name subset. `flow_validate_surface` accepts a surface and optional grammar digest. Both use the caller's current host policy. Tool descriptors use `name`, `description` and `inputSchema`; an agent framework adapter must register and call them using the same authorized host session. This HTTP adapter is not an installed MCP server.

Discovery reports `grammar_version: 2`, `catalog_version: 1`, and `digest`. Validation reports `valid`, structured `issues`, `grammar_version` and `grammar_digest`. The digest covers the complete effective catalog, so it stays stable across topic requests but changes when effective components, bindings, operations or rules change. It is a cache identity, never an authorization token. Revalidate at activation and after permission changes even when a digest was previously valid.

A minimal request, when these bindings are offered:

```json
{
  "surface": {
    "title": "Commitment overview",
    "intent": "card-[ heading-'Commitments';1 metric-'Open on page';'{{viewModel.openCount}}' table-'Commitments';viewModel.commitments;'title,due,status' ]"
  },
  "grammar_digest": "<digest returned by discovery>"
}
```

The shown digest is a placeholder; copy the current 64-character hexadecimal digest. Unknown syntax, malformed nesting, undeclared fields/bindings/actions, unavailable controls and oversized input produce issues. No partial AST is activated. Workspace surfaces are limited to 8,192 UTF-8 bytes, 512 grammar tokens, 16 nested containers and 2,048 characters per field; title length is at most 80 characters. These host limits are narrower than the SDK's defaults.

## Built-in assistant integration

`POST /api/assistant/ask` accepts `mode: "auto" | "navigate" | "compose"` and an optional `instance_id`, alongside its existing connector fields. The browser exposes the mode in settings.

- **Auto** recognizes a small set of known navigation/capture phrases and otherwise supplies the scoped composition guide. The agent can still explain an unsupported request using a known view.
- **Navigate** requests only existing Today, Weekly Review and Capture interfaces. It does not inject the component manual.
- **Compose** requests a custom surface over the existing authorized view model. It supplies the complete generated usable grammar guide and requires a custom plan.

A custom plan carries `view: "custom"`, `surface: {title, intent}`, the current `grammar_digest`, `focus`, `sections`, `explanation`, and `title: null, due_date: null`. Those last two fields remain capture-prefill fields. The host validates the complete plan and surface before changing a run/checkpoint. The browser creates an immutable presentation revision containing the accepted screen. Registered navigation and tool-backed actions retain their existing handlers; generating an interface never executes a write. Reopening a custom checkpoint revalidates its surface against current policy.

The built-in connector **prefetches** the guide in the host before requesting one final structured plan. It does not run an iterative model discovery-tool loop. External agents can use the callable describe/validate tools instead. Known routes and actions continue locally without further generation.

The resource assistant saves current presentation preferences or the validated custom surface. It rejects arbitrary `surface_document` checkpoint snapshots and omits legacy snapshots on retrieval. Known views rebuild from trusted UI code. Immutable presentation history and restore work within the active tab; arbitrary durable revision-history replay is not provided by this checkpoint path. The SDK and legacy studio retain their existing flow-history APIs.

Mock composition is a deterministic overview fixture chosen from currently offered bindings. It verifies the pipeline and is not evidence that a model understood an arbitrary request. Reported generation, validation and completed-render timings remain separate. No live-model success rate or ten-second claim follows from fixture tests.

## Reusable agent skill

The repository supplies [skills/flow-interface/SKILL.md](../../skills/flow-interface/SKILL.md). Copy/install it using the conventions of the intended agent, or provide it as host instruction material. The repository does not automatically install it in a user's global skill directory.

The skill teaches progressive discovery, current digest handling, typed resource bindings, validation before activation and the distinction between resource contracts, screen intent and portable `applet.md` packages. It points to live metadata rather than maintaining another component list. A skill supplies instructions; the host must still provide the HTTP/tool transport and authorize execution.

## Current application boundary

The full SDK vocabulary is discoverable, but this assistant has a bounded resource model: commitments, observed calendar context and registered commitment operations. It cannot synthesize new data sources or arbitrary application backends. Media has no registered resolver, the workspace has no specialist extension implementation or boolean host fields, and its offered form fields are strings rather than numeric values; those components are explicitly unavailable in this profile. Charts use declared string collection projections for category-frequency displays; they do not imply arbitrary numeric analytics. The current SDK chart omits category labels, so scoped validation requires a companion table containing that category field or a list of the same projection. Counts describe the loaded page, not an unobserved global dataset. Search is transient and binds an explicit offered collection. The generic extension contract currently supports display-oriented components; interactive collaboration components require an optional kit to add declared event handling and native DOM controls.

Hosts adding a field, source, kit or action must extend the registered contract, discovery, validation, handler and tests together. Do not widen a prompt allowlist without implementing the behavior behind it.

## Verification recorded 2 November 2026

- SDK: 41 Node tests pass; TypeScript consumer and package/bundler smoke pass. Optional kits remain separate.
- Workspace regression: 64 tests pass; 8 database-dependent cases are skipped by that command and exercised by the isolated resource runner.
- Isolated PostgreSQL resource acceptance: 42 tests pass with no skips, including grammar tools, instance ceilings, rejected proposals, checkpoint restart and current-policy revalidation.
- Chromium, Firefox and WebKit: expanded assistant acceptance passes custom search/table/chart/form, typed resource writes, local routes, focus, restore/reload, draft isolation and unauthorized proposal rejection. Provider responses are injected fixtures; no live model is called.
- Skill frontmatter validator passes. Independent scoped examples exercise the generated catalog; this does not establish that every external agent reliably follows the skill.

Reproduce with `npm test`, `npm run smoke:package`, `npm --prefix apps/fluid-workspace test`, `npm --prefix apps/fluid-workspace run test:resources`, and `FLUID_BROWSER_ENGINES=chromium,firefox,webkit npm --prefix apps/fluid-workspace run test:assistant:browser`. Browser run artifacts are written to ignored `output/playwright/assistant-acceptance.json`. Fixture suite elapsed times are not model-generation benchmarks.

## Progressive builder inheritance — 8 November 2026

The progressive builder adds semantic screen assignments, not a second component language. Each blueprint screen supplies its action/entity allowlists and may select `layout: custom`; inherited is the default. The host composes standard collection, typed form, report, navigation and empty-state behavior into the existing V2 grammar. TaskSpec and inherited screens share one field-widget policy. Custom agents receive the canonical prompt and only assigned contracts. Table/search keys use exact field identifiers; labels remain display text.

Blueprint preflight runs before screen calls. Every screen must expose its assigned controls and required create inputs, and all screens must remain reachable. Compatible screen intents survive semantic repair. These checks do not establish arbitrary task-outcome correctness or implement unsupported business logic. See [the generation learnings](../strategy/GENERATION_LOOP_LEARNINGS.md).
## Inherited appearance — 9 November 2026

SDK `APP_THEME_SCHEMA` is the only preset vocabulary. SurfaceProposal, TaskSpec and progressive blueprint schemas reference it; `grammarJsonSchema()['x-app-theme-contract']` advertises the same scope and preset descriptions. Optional app `theme` is one of `mango`, `paper`, `forest`, `midnight`. It is metadata, not an intent token. New proposals use Mango; old states without metadata retain Midnight. A custom screen agent receives no repeated style payload. The host resolves trusted tokens for every screen.

Refinement accepts a preset or null/omission to preserve the current theme. Server hydration reads the persisted revision's theme rather than trusting a browser-selected prior value. `themesByRevision` is validated/persisted separately from screen grammar and restored with revisions. A theme cannot grant actions, alter schemas, run code or fetch remote assets. Core, Business and General Canvas controls consume the tokens; host extension renderers must implement their own theme support. Local tests cover schema parity, representative rendering, text contrast and record-preserving recovery; browser visual acceptance remains pending.


## Compact appearance and icons

App contracts accept one metadata line such as `"theme": "studio"`; every screen inherits the preset. `APP_THEME_SCHEMA` advertises the shared registry, including Linen, Studio and Mono, whose typography, spacing, corners and surfaces differ. Keep this out of screen intent strings. Use `InterfaceRuntime({ flow, appTheme: preset })` to resolve painting and measured layout together. Initial host defaults use subject hints; explicit presets win and null/omitted refinement preserves the existing theme.

The canonical component manifest adds General-kit `icon-<name>;<accessible-label?>`, for example `icon-music` (decorative) or `icon-book;'Books'` (image semantics). `ICON_NAMES` and JSON Schema `x-icon-names` advertise the bounded Lucide subset. Unknown names, URLs and agent SVG are rejected. The same geometry registry drives the names, types and Canvas rendering; no external assets or repeated SVG output is needed. Theme choice is a short identifier, not a fixed tokenizer-cost guarantee.
