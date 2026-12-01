# Repository contribution instructions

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
