# Grammar app experiment — 6 November 2026

## Purpose

Exercise the V2 grammar across eight distinct app-shaped tasks, then compare their UI capability with Wabi's directly observed and publicly described examples. This is a deterministic SDK capability probe, not a usability study, live model-generation test, or benchmark of Wabi's implementation.

The reproducible fixtures are in [`examples/grammar-app-scenarios.mjs`](../../examples/grammar-app-scenarios.mjs). Run them with `npm run experiment:grammar-apps`; view the Canvas screens and emitted action names with [`examples/grammar-app-experiment.html`](../../examples/grammar-app-experiment.html).

The captured machine-readable run is [`evidence/2026-11-06-grammar-app-experiment.json`](evidence/2026-11-06-grammar-app-experiment.json).

## Result

All eight fixture apps passed grammar/action checks at 360px and 760px: **16 of 16 renders** passed. The test emitted each expected named host action, recorded no component outside the tested viewport, and found no card narrower than 220px; the narrowest was 235px in the three-column project board. Phone layouts stack when a row cannot give each child 220px plus its share of the gaps; wider rows remain side by side. Intents contain 14–23 SDK lexer tokens and 308–591 characters. The fixtures exercise scalar and collection bindings, numeric range input, text fields, transient search, tabs, checkboxes, lists, tables, metrics, progress, charts, and host actions.

These results show that one compact grammar can describe several recognizable task surfaces and emit typed input and action events. They do **not** establish that an LLM will generate each surface reliably. The host still has to provide business data, persist edits, authorize access, execute operations, and return success or failure. No model, browser, database, service, or external write was involved; Canvas and text measurement use test doubles. Accessibility counts come from the runtime semantic tree, not a browser or screen-reader audit.

### Capability levels used here

| Level | What it means |
| --- | --- |
| **1 — Rendered surface** | Structured UI can be validated and drawn with fixture data. |
| **2 — Task prototype** | Inputs and controls can produce typed or named events for a host to handle. |
| **3 — Connected app** | A host persists data, applies authorization, executes the operation, and presents a confirmed result. |
| **4 — Shared product** | Multiple identified users share authorized state with reliable updates, membership, notifications, and device continuity. |

The grammar/runtime supplies Levels 1–2. All fixtures stop at Level 2; they are interface prototypes, not connected apps. Wabi's observed task/chat composition is a product surface with surrounding product behavior, while this experiment measures the SDK canvas and event boundary only. We did not validate Wabi's private service behavior or run an apples-to-apples capability benchmark.

## Scenario findings

| Scenario | Tokens | Surface exercised | Comparison and remaining gap |
| --- | ---: | --- | --- |
| Health check-in | 19 | Tabs, numeric slider, activity fields, metrics, trend, history | Matches the outline of Wabi's observed Today/Progress screen. No clinician plan, health-data save, or medical validation. |
| Trip planner | 17 | Budget/progress, search, itinerary, bookings, invite/export actions | Wabi publicly describes trip planning and booking. No maps, live inventory, booking execution, or traveler sharing. |
| Meeting notes | 17 | Meeting fields, notes, follow-up list, checkbox, save/share actions | A Wabi Explore template was observed, but its generated flow was not inspected. No transcript or collaborative editing. |
| CRM review | 15 | Search, tabs, metrics, chart/table pairing, add-record action | Shows a generic business shell; no directly comparable Wabi task or CRM service was tested. |
| Shared task + conversation | 18 | Side-by-side plan and message panels, reply field, share/send actions | At phone width the panes stack; at desktop they sit together. No member identity, access checks, invites, message persistence, presence, or live updates. |
| Project board | 23 | Three work stages, task lists, progress, create action | A project-shaped UI that adapts from a phone stack to three desktop columns. No project store, assignment service, or multiuser state. |
| Email inbox | 17 | Search, tabs, message list and selected-message pane, reply action | Tests a familiar inbox/detail composition. No mailbox connector, thread state, send operation, or shared conversation. |
| Order operations | 14 | Status, totals, line-item table, fulfillment progress, ship/refund actions | Exercises an order detail. No inventory, payment, shipping, or refund service is connected. |

## Comparison with Wabi

Wabi's inspected health task presented Today, Progress and PT plan tabs, a check-in form, history/progress context, and a task app beside its conversation. Space Mango can now draw a similar class of compact task surface, including an accessible numeric slider, and can keep two panels readable across the tested widths. The SDK still does **not** reproduce Wabi's hosted app lifecycle, conversation history, task sharing, data behavior, domain safeguards, connector integrations, or service operations.

Wabi's public site positions group chat, trip planning, and booking as use cases. Its signed-in interface exposed People, invites, and call entry points, but we did not exercise successful sends, bookings, invites, or calls. The local collaboration fixture only tests UI composition and event emission. There is evidence for a more flexible task UI prototype, not feature parity or equivalent social scalability. The [Wabi inspection record](WABI_PRODUCT_INSPECTION.md) contains the observed details and evidence limits.

## Product and grammar implications

1. **Keep the core grammar general.** Forms, collections, tabs, charts, a numeric range, and adaptable rows cover several app families without adding social-specific primitives to every screen.
2. **Let layout adapt predictably.** `row` chooses a vertical stack if the available width cannot give each child 220px plus the gaps. This fixes the cramped two-pane phone case without asking a model to guess pixel breakpoints. It is a runtime layout rule, not new per-screen syntax.
3. **Keep host scope authoritative.** The SDK range control requires a numeric field. The current commitment workspace exposes string fields only, so its generated catalog marks `range` unavailable there; adding the grammar does not create a host field or widen permissions.
4. **Finish the operation lifecycle.** An emitted action is only a request. Connected tasks need pending, success, and failure states driven by a host receipt, especially for writes, invites, and bookings.
5. **Treat app-specific behavior as host work.** Health validation, bookings, CRM access, membership authorization, persistence, and collaborative messaging belong in authorized host operations and domain policies.

Do not use these 16 renders to claim production readiness, mobile usability, Wabi parity, or live-agent quality. The geometry checks catch records outside the canvas and cards under the chosen width floor; they do not detect text overlap, interaction hierarchy, visual polish, or real-browser accessibility. The gallery still needs a browser screenshot review before visual claims are made.
