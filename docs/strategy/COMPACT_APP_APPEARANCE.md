# Compact app appearance

The 9 November 2026 Wabi screenshots supplied with the request show three useful differences: a book library with warm ink, a music app with a rounded plum action, and a health log with neutral controls. Their shared strengths are whitespace, clear headings, restrained surfaces, and a recognizable subject icon.

## Implementation tickets

| Ticket | Owner | Deliverable | Acceptance |
| --- | --- | --- | --- |
| T1 | Luna: theme profiles | `linen`, `studio`, `mono`; one app-level preset resolves layout and painting | Different spacing, typography, shape and color; existing presets remain valid |
| T2 | Luna: icon grammar | Named, bundled vector icons; canonical grammar and accessible semantics | Unknown names rejected; no remote assets or agent-supplied SVG; real Canvas rendering |
| T3 | Luna: app selection | Concise generation guidance, subject-based fallback, first-party host integration | Explicit choices win; omitted refinement preserves appearance; save/reopen/restore retains revisions and records |
| T4 | Supervisor | Integration, public examples, package consumer and visual checks | Report actual checks and limits, including absence of live model-generation evidence |

## Contract

Use one app metadata field, for example `"theme": "linen"`. This is a short preset identifier, not a promise about a particular model tokenizer's token count. The existing SurfaceProposal/TaskSpec/blueprint schema carries it once; screen intents contain content and actions. Every screen inherits the profile. Changing a preset changes trusted design tokens rather than asking the model to emit CSS.

Profiles give the agent a small vocabulary rather than an expensive design prompt. Layout composition still comes from the screen grammar: a theme alone cannot make identical component trees into different information architectures. Explicit user appearance requests take priority over subject-based defaults. Existing revision recovery and business authorization remain the host's responsibility.

## Integration evidence

The three Luna tickets were dispatched as requested. Their runs hit an account usage limit after partial edits; the supervisor finished the vector implementation, fixed pixel line-height and responsive preview issues, and completed integration.

Verified locally: runtime 54/54; host 108 passed, 18 backend-dependent skips; package consumer/bundle smoke; React production build and lint; whitespace diff check. Theme recovery tests cover Paper/Forest, Linen/Studio and Studio/Mono with save/reopen/restoration and unchanged records. Chromium fixtures were inspected at 390, 768 and 1440px, with no horizontal page overflow; profile switching and a Canvas add action were exercised. Screenshots are under `output/playwright/appearance-{390,768,1440}.png`.

These fixtures do not establish live model selection quality, tokenizer savings, cross-browser behavior or production acceptance. The automated design inspector could not run on the installed Node 20 runtime because it requires Node 22; browser screenshots and direct DOM measurements were used instead.
