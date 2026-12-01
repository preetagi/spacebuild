# Investor presentation outline: Fluid Workspace

Prepared 30 October 2026. This is a presentation content plan, not a finished slide deck. Use [the architecture plan](NORTH_STAR_AND_ARCHITECTURE.md) for technical detail and [the gap register](POC_GAP_REGISTER.md) for the diligence appendix. Mark prototype, proposed target, and demonstrated capability consistently.

**Opening statement:** “We are building a personal workspace that remembers your goals, brings up the interface you need, and carries out authorized work across your apps. Our target is a useful, actionable interface within ten seconds for supported everyday tasks.”

| Slide | Main point | Visual and evidence |
| --- | --- | --- |
| 1 · Product | One workspace adapts to the user's next task and retains continuity | Three concrete states: request → interactive plan → confirmed action receipt. Label the live connected example as a future milestone until verified. |
| 2 · User problem | Repeated coordination across tasks, calendars and reports creates work | Observe a real weekly-planning workflow; record steps, application switches, elapsed time and corrections. Use actual research, not invented time-saved statistics. |
| 3 · Three pillars | Fluid interface; fast actions; memory and enforceable contracts | Each pillar paired with one user behavior and one success measure. “Fast” distinguishes immediate feedback from externally confirmed completion. |
| 4 · First customer and use case | Start with personal task/calendar coordination for professionals and small teams | Weekly-plan journey and a clearly bounded two-connector capability list. Identify the customer/recruitment and willingness-to-pay hypotheses. |
| 5 · Product proof | The existing prototype can render generated flows, handle local routes, and save applets | Short prototype recording with generation, Canvas controls, revision history and pin/reopen. Show mocks as mocks. Disclose the initial live proposal failures and binding issue. |
| 6 · Architecture | An independent interface SDK sits inside a host that owns memory, tools and permissions | Simplified architecture from the plan. Emphasize host-owned contracts, typed results, source receipts, and system-of-record boundaries. |
| 7 · Speed strategy | Most routine work should reuse known capabilities and surfaces | Compare reuse/direct-action path with new-proposal path. Show the proposed ten-second budget next to the observed ~32.8-second accepted live request. Do not use later 2–5 ms redraw labels as application latency. |
| 8 · Continuity and trust | The next session resumes goals, source state and approved preferences | Show memory provenance/edit/forget, pending work, permission revocation and a successful action receipt. Most of this is planned; distinguish it from the current flow graph. |
| 9 · Competitive position | Compete on repeatable task completion and reusable surfaces | Perplexity Computer and Meta Muse already execute tasks and use context; CopilotKit/A2UI supplies agent/UI infrastructure. Present our differentiation as a hypothesis pending comparable evaluation. |
| 10 · Enterprise expansion | The same contracts can support team reporting with organizational boundaries | A delivery-status brief using the initial task/calendar sources. Add identity, role/resource access, audit, retention and concurrency as explicit pilot gates. |
| 11 · Validation and economics | Investment decisions follow customer outcomes and successful-task cost | Weekly verified tasks/user, repeat use, native-task time comparison, first-useful-interface p95, task success, repair rate, model/tool cost and support burden. Show placeholders until measured. |
| 12 · Funding milestones | Capital buys specific reductions in product and execution risk | Reliable local contracts → fast supported tasks → two live connectors and next-day memory → retained personal use → controlled team pilot. Set funding amount and dates only after staffing and cost estimates. |

Use an honest comparison: Perplexity describes connected, multi-step and recurring work; Meta describes a personal agent with memory and application access. These sources establish overlap, not a performance ranking. CopilotKit documents both agent communication and declarative UI. [Perplexity](https://www.perplexity.ai/hub/academy/what-is-perplexity-computer), [Meta](https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/), [CopilotKit](https://docs.copilotkit.ai/concepts/generative-ui-overview)

The strongest proposed live demo follows one user across time:

1. Ask for a weekly work plan using connected task/calendar test accounts. First useful surface includes sourced task data and an editable plan, not an empty loading shell.
2. Adjust one priority or schedule slot. Demonstrate immediate local feedback and zero unnecessary model requests.
3. Review and authorize a write. Show pending execution, the provider-confirmed receipt, and read-back from the source app.
4. Ask the interface to adapt while preserving relevant state. Commit a validated revision with a visible history entry.
5. Pin and reopen the session. Demonstrate refreshed source data and an approved preference from the prior session.
6. Induce a bad binding or a connector failure. Show rejection or recovery with no false success and no duplicate write.

If a dependency is unavailable during a demonstration, show the actual unavailable/pending state and an explicitly labeled recorded run. A deterministic mock remains useful for explaining mechanics but cannot establish live connector reliability or model performance.

| Claim suitable now | Evidence required before strengthening it |
| --- | --- |
| “We have a browser rendering and flow prototype, plus a separate local workspace.” | Current source, passing targeted checks, reproducible prototype recording |
| “The interface is described declaratively and validated before activation.” | Current strict SDK checks, with host validator and semantic binding gaps disclosed |
| “We are targeting a useful interface within ten seconds for supported tasks.” | A benchmark with a stated task set, failures/retries included, real latency distribution and correctness |
| “We plan to connect real apps through typed, permission-checked contracts.” | Working connector authentication, source read/write/read-back, receipts, denied actions and failure recovery |
| “The workspace will remember approved goals and preferences.” | User-visible memory, provenance, next-day retrieval, editing/deletion, freshness and scope tests |
| “The SDK aims to stay lightweight and modular.” | Actual bundled size including dependencies and truly optional kit implementations |

Avoid claims that the product already replaces every app, is faster than CopilotKit/Perplexity/Muse, completes all external tasks in ten seconds, or is enterprise-ready. The first successful model request followed manual structural guidance and does not establish autonomous generation quality. The typed-record list mismatch also means that particular live test did not establish complete CRUD correctness.

Before setting the investment ask, resolve the team and cost assumptions: available engineering capacity; two selected connector providers; target devices and deployment region; candidate model endpoints; the required recurring evaluation spend; and access to personal users and team design partners. Estimate runway against these deliverables. No unsupported TAM, revenue, conversion, customer logos or gross margin belongs in the deck.
