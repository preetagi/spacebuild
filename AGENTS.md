# Repository contribution instructions

## Product Architect Ownership & Truth-First Pushback

- **Own the architecture like a Principal Product Architect — never agree without solid technical backing.** The founder/CEO may pitch 10 ideas where several conflict with the current runtime, add unnecessary complexity, or break real users; your job is to evaluate every idea against the actual codebase and product goals and **push back directly** when something doesn't make sense or won't work in production.
- **Verify before claiming:** Inspect the real code, schemas, and blast radius before endorsing or rejecting any architectural change. State trade-offs, failure modes, and simpler alternatives plainly.
- **Optimize for a real, workable product:** Reject speculative abstractions, premature schema/graph churn, and sycophantic "yes-and" designs. Recommend the smallest clean architecture that solves the actual user problem reliably.

## Graphify code navigation

- For architecture, callers, dependencies, and change-impact questions, use the `graphify-flow` MCP tools or `npm run graphify -- query "<question>"` when the local index exists.
- Build or refresh the index with `npm run graphify:index`. It indexes code locally with AST parsing; documentation and media semantic extraction are outside this setup.
- Treat graph results as navigation hints. Verify owning source and tests before editing, and distinguish inferred edges from extracted relationships. Use focused `rg` searches when the graph is absent, stale, or incomplete.
- See README.md, "Graphify code navigation", for installation and Codex MCP registration. Do not read the entire graph JSON into context.

## Contribution conventions

- Treat `README.md` as the user-facing guide, `MASTER_DOCUMENTATION.md` as the engineering/architecture record, and `QA_VERIFICATION_LOG.md` as the **append-only, indestructible QA & screenshot verification log**.
- When changing public APIs, grammar, defaults, runtime behavior, package exports, security boundaries, or developer commands, update the relevant README sections and examples in the same change.
- When adding a component or changing its syntax, update the component grammar source, generated prompt/schema behavior, README grammar table, tests, and architecture notes as applicable. Do not maintain a second undocumented grammar by hand.
- Keep examples aligned with actual exports and callback signatures. Run the package consumer check (`npm run smoke:package`) when public API examples or exports change.
- Document behavior limitations and test coverage honestly. A passing unit test must not be described as cross-browser or production verification.
- If adding a dependency, build command, browser setup, or environment requirement, document how users install and run it.

## Joint Multi-Agent & Codex CLI Work Harness Strategy

All multi-engine engineering, review, and QA workflows follow this routing, isolation, and failover contract (`codex-cli 0.170.0` + Antigravity):

- **Principal Architect & Orchestrator (`Antigravity Carbon`):** Owns system architecture, Locked ADRs, isolated `/tmp/sm-worktrees/*` worktree orchestration, pre-merge code quality & boundary checks, and final release sign-off.
- **Tier-1 Routine Ops, CI/CD & Mechanical Docs (`Codex -m gpt-6-luna` via `npm run codex:dispatch`):** Bounded Dockerfiles, GitHub Actions YAML, shell/CLI wrappers, and structured documentation updates. Do **not** assign multi-module TypeScript or schema architecture to `gpt-6-luna` due to code-golfing and spec-shape assumptions.
- **Tier-2 Core Engineering, Compilers, Auto-Ontology & Scale (`Codex -m gpt-6-sol` / `gpt-6.2-sol` or `gpt-6.1-terra`):** Multi-file TypeScript packages, database adapters, scalability hotfixes, and Auto-Ontology / Petri Net runtime integrations.
- **Tier-3 Escalation & Adversarial Pre-Release Audit (`Codex -m gpt-6-astra` / `gpt-6.2-astra` via `npm run codex:review`):** Reserved for gnarly distributed race conditions and read-only pre-release architecture/security audits.
- **Bidirectional Quota Failover (`Codex CLI` <-> `Antigravity Neon / flash`):** When either provider hits a temporary usage window (`429 RESOURCE_EXHAUSTED` or ChatGPT usage window), seamlessly dispatch or resume the isolated `/tmp/sm-worktrees/<ticket>` worktree on the sibling engine (`Antigravity Neon` <-> `Codex gpt-6-sol`) with zero lost work.
- **Live Browser & Visual QA (`Antigravity Neon / flash`):** Playwright E2E + mandatory `read_file` pixel verification (`1440x900`, `/app` Desk, Chat, Pop-out, and `/s/:token` share routes).
- **High-Volume `$0` Dev Data & Eval Fuzzing (`OpenRouter Free` — e.g. `baidu/ernie-5.5-flash-preview:free` / `nvidia/nemotron-3.5-super-vl:free`):** Used strictly for in-app dev `seedRecords` hydration, single-shot Q&A, and synthetic eval prompt generation validated by Zod — **never** used inside code-editing harnesses (`opencode`, etc.) to modify repository source code.

## Mandatory Agentic Build, Architect Review & Live QA Gate (Zero-Bypass)

No agentic build wave, feature branch, or production release may be pushed or declared complete until ALL 5 gates pass in order:

1. **Isolated Dev Worktrees + Principal Architect Pre-Merge Review:** Every ticket is implemented in an isolated worktree (`workspace: "share"`) within strict owned-file boundaries and reviewed by a read-only Principal Architect agent (`Gemini 4 Carbon`) against the ticket's Locked ADR and Hard Acceptance Criteria. Any `CHANGES REQUESTED` must be resolved and re-verified (`APPROVED`) before merging into `main`.
2. **Full Automated Verification on `main`:** After merging approved branches, run:
   - `npm test` (root + `@space-mango/spec`)
   - `node scripts/run-evals.js --mode=offline` (all golden eval suites)
   - `node --test --test-concurrency=1 apps/fluid-workspace/test/v3-router.test.js apps/fluid-workspace/test/v4-features.test.js apps/fluid-workspace/test/v41-*.test.js apps/fluid-workspace/test/codemode-sandbox.test.js`
   - `npm --prefix apps/space-mango-web run build` (`tsc -b && vite build`)
3. **Live Browser QA Subagent (Built-in Browser Agent) + Screenshots:** After deploying (or launching locally), run a `browser` subagent against the live URL verifying `0` console errors, `0` failed network/asset requests, `0` banned internal jargon, and core interactive flows (Desk, Card tabs, Living Tiles, Nebula Chat, Pop-out). Stage host-verified screenshots under `docs/assets/qa/`.
4. **Live Supabase Database & Logs Audit Subagent:** Run a read-only audit subagent using `supabase_mcp` (`list_migrations`, `execute_sql`, `query_logs`) confirming all migrations applied, `100%` RLS enabled on `public` tables, `0` RLS `42501` denials, and `0` SQL `ERROR` / 5xx entries in 24h logs.
5. **Mandatory Hotfix Loop & Indestructible Logging:** If Gate 3 or Gate 4 uncovers ANY bug (e.g., UI crash, 404 asset, SQL `23502`), fix, re-deploy, and re-verify live BEFORE closing. Append a permanent, non-editable entry with test summaries, DB log results, and embedded `docs/assets/qa/*.png` screenshots to `QA_VERIFICATION_LOG.md` (and update `MASTER_DOCUMENTATION.md` §9).
