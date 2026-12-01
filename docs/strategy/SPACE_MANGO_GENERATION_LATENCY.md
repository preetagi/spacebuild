# Wabi build timing and Space Mango latency diagnosis — 19 November 2026

## What we know about Wabi

The 8 November Book Lending experiment recorded Wabi showing a **Building** header and later **Ready in a couple minutes**. The note says these were approximate UI timestamps, not measured provider latency. It does not retain a start/end stopwatch measurement, prompt/response payload, app complexity breakdown, or repeated trials. Native accessibility inspection was unavailable during that session, and the generated app's data-entry flow was not verified. This is one anecdotal end-to-end observation, not a measured sub-three-minute benchmark or evidence of Wabi's internal architecture.

The separate Wabi static inspection identifies code-split UI bundles, but does not reveal the planner, model selection, prompting, orchestration, retry policy, or server latency. It cannot explain why a build completed in that time.

## Space Mango's current critical path

The current React build is a host-managed background LangGraph flow. For a new build it:

1. Runs `appBuildMemory` before starting the builder. If Graphiti is healthy and the request contains a preference signal, it awaits a separate model-backed principle-curation call (up to 8 seconds), even though the result is optional. New builds enable this; resume skips learning.
2. Makes a blueprint model call and validates the full blueprint.
3. Builds ordinary screens deterministically from inherited templates. Only custom or failed inherited screens need model calls; those run in batches of up to three.
4. Checks every screen, checks routes and compiles the full proposal. Invalid contracts can trigger serial repair calls and another validation cycle, up to five repair rounds.
5. Persists checkpoints and streams stage events to the client. On completion, the browser registers/saves the app before reporting it ready.

The default provider deadline is three minutes **per model call**, not a three-minute end-to-end target. Thus a build with several serial calls can exceed three minutes; errors may also pause a recoverable build. Checkpoint writes and synchronous progress publication add host/database work around model calls.

## Evidence-backed comparison

| Area | Wabi evidence | Space Mango evidence |
| --- | --- | --- |
| Observed wall time | Approximate “couple minutes” for one Book Lending request | No comparable live end-to-end sample recorded in the Wabi inspection |
| Generation architecture | Unknown; REA's package analysis does not expose backend behavior | Blueprint call, deterministic standard screens, up to 3 concurrent custom screen calls, validation and repair graph |
| Extra model work | Unknown | Optional Graphiti curation runs before generation for eligible new prompts; custom screens and repairs add calls |
| Per-call budget | Unknown | 180 seconds by default per provider call; not a whole-build SLA |
| Reliability evidence | One visible Ready state; resulting app data-entry was not verified | Stage-call duration/token telemetry exists; synthetic harnesses do not establish live speed or natural-language quality |

## Likely causes to test, not established causes

1. **Serial model work.** Graphiti curation can precede the blueprint. Blueprint repairs are sequential. A multi-batch custom-screen build then waits for each batch before the next.
2. **Model/provider latency and output size.** Space Mango sends structured schemas and screen-specific contracts to the configured OpenRouter model. There is no matched prompt/model/provider experiment against Wabi, whose model and provider are unknown.
3. **Prompt complexity and custom-screen classification.** Routine CRUD screens are inherited, but if the blueprint labels screens custom or inherited validation fails, additional calls are required. A richer/more detailed app may cost more than Wabi's observed Book Lending example.
4. **Persistence and event overhead.** Each build progress publication checkpoints durable state before sending its progress event. The impact has not been measured against provider time.
5. **Repair rate.** Repairs can substantially extend the critical path, but no representative live distribution is recorded here.

These are code-derived hypotheses. The available evidence does not justify claiming Wabi is faster because it uses a particular model, architecture, prompt, or template system.

## Local build telemetry sample — 19 November 2026

Read-only inspection of the local SQLite build checkpoint table found three ready builds with stage metrics; two other recent eligible records had no metrics and are excluded. This is a tiny, selected local sample, not a benchmark or representative latency distribution. The row timestamps are stored checkpoint creation/update times, not guaranteed exact submit-to-browser-ready measurements.

| Sample | Checkpoint elapsed | Provider calls | Sum of provider-call durations | Stage details |
| --- | ---: | ---: | ---: | --- |
| A | 58.0 s | 1 | 56.9 s | Blueprint: 1,795 prompt tokens, 7,339 completion tokens, 7,499 reasoning tokens |
| B | 283.8 s | 3 | 282.8 s | Blueprint: 1,803 prompt / 14,241 completion / 14,265 reasoning tokens; two contract repairs: 2,914 and 2,928 prompt tokens, 13,318 and 11,956 completion tokens |
| C | 5,879.4 s | 1 | 122.7 s | Blueprint: 1,813 prompt tokens, 20,153 completion tokens, 20,762 reasoning tokens; checkpoint elapsed includes a large non-provider gap and cannot be read as generation time |

Across the five measured provider calls, average blueprint time was 98.3 s (3 calls) and average contract-repair time was 83.8 s (2 calls). Total was 11,253 prompt tokens, 67,007 completion tokens, and 67,827 reasoning tokens (provider-reported categories may overlap; do not sum them as disjoint work). All five calls had the same 5,149-character serialized blueprint schema; blueprint prompt text was about 7,233 characters on average and repair prompt text about 11,999. App A had two inherited screens, B four, and C four; B and C had no model-generated screen calls. This local evidence points more strongly to high output/reasoning volume and repair calls than to repeated screen-grammar prompts.

The current `stage_metrics` records prompt/schema **characters**, provider duration, and usage when supplied. The three-build sample's provider prompt token counts were ~1.8k for blueprint and ~2.9k for repair. The full layout prompt constant is 4,635 characters, but it is used for custom screen calls, which do not appear in these five calls. The compact screen response schema is 281 characters. These code/schema sizes do not by themselves establish that the grammar is too heavy.

The sample makes one concrete optimization hypothesis testable: cap expected output complexity, ask the blueprint to return only essentials, and avoid duplicate repair attempts by improving the contract or narrowing repair output. First inspect each repair's validation issue and response shape in a controlled benchmark; do not remove host validation. Also investigate the 5,879-second checkpoint gap separately as likely abandoned/stalled time, not provider latency.

## Next measurement

Run at least 10 matched Book Lending prompts against Wabi and Space Mango, using the same explicit requirements and recording send-to-Ready wall time with a stopwatch. For Space Mango, retain build ID, model/provider, prompt class, per-stage duration, token usage, concurrency, repair count, Graphiti state/curation eligibility, validation outcome, and browser save/render completion. Repeat on a second prompt that requests one genuinely custom screen. Report median and p90 separately, plus successful validated builds; do not compare Wabi's visible Ready timestamp with Space Mango provider-only time.

The first low-risk experiment is to compare eligible versus ineligible prompts with Graphiti disabled/enabled, while holding model and prompt constant. If optional curation time is material, decouple it from the critical path and keep only previously stored principles in the generation context. Then compare one-stage versus current blueprint/screen orchestration only if telemetry shows model-call count or repair rate dominates; keep full host validation in either case.
