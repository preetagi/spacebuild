---
target: generated app visual quality diagnosis
total_score: 22
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:/Users/harpreetkohli/Documents/ChatGPT/big turd/examples/grammar-app-scenarios.mjs"
target_fingerprint: "sha256:3d537ed085dfac29e96a0d5c63e1e1afc0fa9a51cdc193fbe9e6580b0899de74"
target_path: /Users/harpreetkohli/Documents/ChatGPT/big turd/examples/grammar-app-scenarios.mjs
timestamp: 2026-11-21T00-05-29Z
slug: examples-grammar-app-scenarios-mjs
---
# Generated app visual quality diagnosis

Method: dual-agent (A: /root/grammar_quality_audit · B: /root/visual_output_audit)

## Verdict
The grammar is not failing to parse or fit content; it gives the generator too little vocabulary for visual hierarchy and composition. That makes a valid screen easy to produce, but a clean, purpose-built screen harder. This is a source-and-fixture diagnosis, not a visual inspection of a freshly generated app.

## Evidence
- `npm run experiment:grammar-apps` passed 16/16 fixture renders across 360px and 760px widths, with zero horizontal overflow and no card below 220px. The experiment uses a fake canvas and checks geometry, not actual typography, spacing, clipping, contrast, or visual hierarchy.
- Unrelated fixture app types often become a heading plus mixed controls, metrics, lists, charts, and actions inside one card. Nested cards can add surface layers without clarifying importance.
- The custom-surface prompt requires valid bindings/actions, phone readability, and relevant empty states/navigation/filters/reports. It does not ask the model to establish a primary task, prioritize supporting content, or control density.
- The deterministic TaskSpec compiler intentionally generates standard list/create/detail/report flows. This is useful for CRUD, but generic for tasks that need a tailored interface.
- Runtime layout and spacing are mostly preset-driven. Rows stack below a fixed child-width threshold, and the generator has few direct controls for alignment, region emphasis, or screen density.
- The browser acceptance script captures a mobile screenshot but does not score visual quality. The available live deployment view was only the public home page; inspecting a generated app would require opening a user workspace, which was not done.

## Provisional heuristics (source and fixture based)
| # | Heuristic | Score | Main issue |
|---|---|---:|---|
| 1 | Visibility of system status | 2/4 | Pending, success, and failure states are not consistently modeled. |
| 2 | Match with the real world | 3/4 | Scenario labels and sample data are concrete and domain-specific. |
| 3 | User control and freedom | 2/4 | Fixtures do not establish cancel, undo, or recovery behavior. |
| 4 | Consistency and standards | 2/4 | Shared widgets are consistent, but card-and-row composition repeats across unrelated apps. |
| 5 | Error prevention | 2/4 | Consequential actions may appear as peers without confirmation or context. |
| 6 | Recognition rather than recall | 3/4 | Visible labels, metrics, lists, and tables preserve context. |
| 7 | Flexibility and efficiency | 2/4 | Few controls for density, alignment, or responsive grouping. |
| 8 | Aesthetic and minimalist design | 2/4 | Mixed-purpose content can accumulate without hierarchy or density budget. |
| 9 | Error recovery | 2/4 | Generation validation exists; user-facing action/data recovery is not demonstrated. |
| 10 | Help and documentation | 2/4 | Contextual guidance is not required for unfamiliar workflows. |
| **Total** |  | **22/40** | Provisional; appearance scores lack rendered app evidence. |

## Priority causes
1. Hierarchy is implicit: grammar describes components and bindings, not primary task, supporting context, or secondary analysis.
2. There is no density budget or page-splitting guidance; multiple workflows can be placed on one screen.
3. TaskSpec prioritizes predictable CRUD over visual specificity.
4. Responsive row stacking may change grouping; tests check bounds, not mobile information order.
5. Visual acceptance is missing: fixtures can pass despite weak hierarchy, clipping, poor contrast, or unclear states.

## Detector and browser evidence
The detector found three low-contrast advisory findings (about 3.9–4.4:1) in the grammar-lab page, not generated screens. The rendered detector/browser launch failed, and local server startup was blocked, so no reliable overlay or generated-app screenshot is available. The in-app browser displayed only the public home page.

## Recommended direction
Add a small semantic composition layer rather than arbitrary CSS: identify the primary task, group supporting content, constrain what appears above the fold, and choose from a few responsive patterns. Add browser-based visual acceptance for representative generated apps at phone and desktop sizes, checking text clipping, vertical overflow, hierarchy, and state feedback. Keep TaskSpec for workflows where compiled CRUD fits.

## Questions
- Which app should lead visually: a focused task form, dashboard summary, or multi-step workflow?
- What should stay visible before scrolling on a phone?
- Which existing generated app best captures the unclean look?
