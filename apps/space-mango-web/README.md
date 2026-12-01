# Space Mango web shell

The supplied brand icon library is in `design-libraries/space-mango-exact-icons/`; its 20 standalone icons use descriptive filenames and SVG titles (for example, `ringed-planet.svg` and `spiral-galaxy.svg`). The mango planet with orbital ring is also background-removed and centered as `public/brand/space-mango-orbit.png`, used in the shared shell, home, authentication surfaces and favicon. The 100 app-purpose icons are in `design-libraries/space-mango-100-icons/`; both icon sets use centered transparent square canvases. The active catalog under `apps/fluid-workspace/public/assets/app-icons/` uses the same treatment and keeps its manifest IDs unchanged.

This React/shadcn client owns the prompt-first home, task conversation, app generation and refinement, saved-app lifecycle, and task workspace layout. It calls the host's model and persistence APIs, then renders validated Flow V2 surfaces with the SDK Canvas runtime. App definitions, revisions, saved-app lists, private task messages, and app-build checkpoints use the local SQLite host; generated entity schemas, records, CRUD, reports, and write receipts use the PostgreSQL ResourceStore. The host imports legacy SQLite records on first registration and preserves the SQLite source. Schema changes are pinned, additive fields are compatible, and data-removing changes require confirmation. This is an intermediate split-store lifecycle; task definitions and conversations are not yet durable in PostgreSQL. The generated-surface renderer has not yet moved to a React component catalog. When Graphiti is configured, the host automatically retrieves matching private project principles and uses the LangChain curator to learn durable product guidance from requests. Users can inspect or remove learned principles in the Context panel; they do not need to tag messages for the agent to learn.

## Run locally

Use Node 20.12 or newer. Start the host in one terminal:

```sh
npm run workspace
```

Install the separate web package once:

```sh
npm --prefix apps/space-mango-web ci
```

Start the React client in a second terminal:

```sh
npm run workspace:web
```

Open <http://127.0.0.1:5173>. Vite proxies `/api` to the host at `http://127.0.0.1:8766`. Set `FLUID_WORKSPACE_ORIGIN` to change that origin. The shell build runs the root SDK build first so its Flow V2 runtime and component kits are available.

The host reads `apps/fluid-workspace/.env.local` on startup. Copy `.env.example` to `.env.local`, set `FLUID_OPENROUTER_API_KEY`, and optionally set `FLUID_AGENT_MODEL`. The host selects the model and key; the React interface receives only whether the provider is configured. Users do not choose a model or enter credentials. Restart the host after changing the file.

To enable automatic project-principle learning and the Context panel, start the optional Graphiti and Neo4j sidecar using the [host Graphiti guide](../fluid-workspace/README.md#optional-graphiti-context). It requires separate service/HMAC secrets and reuses the host's OpenRouter key. The browser never receives those credentials or a Graphiti group ID.

## Progressive app building

The host uses a LangGraph workflow:

1. Generate a semantic blueprint with screens, per-screen action/entity allowlists, entity schemas, routes, and action contracts.
2. Validate the complete blueprint before spending any screen calls. Repair schema, capability, route and reachability defects here.
3. Inherit standard collection search/tables, typed form inputs, report tables, navigation, and empty states from those contracts. `layout` defaults to `inherited`; `custom` asks a screen agent for distinct composition.
4. Validate every screen immediately and stream only completed valid screens into the preview. A failed custom screen gets its previous intent and exact errors, and is repaired before the next screen.
5. Activate only after full canonical surface and reachability validation. Contract repairs retain compatible screens.

The host saves checkpoints in owner-scoped SQLite for seven days. **Continue building** resumes after stop/reload. With no browser recovery key, the client discovers the owner’s latest unfinished draft at `GET /api/agent/builds/latest`; a new prompt already being entered takes precedence. Older drafts without per-screen assignments enter contract repair. Previews remain noninteractive until activation. No explicit OpenRouter completion-token cap is sent; the grammar, 8,192-character screen bound, 2 MiB provider transport limit and stage deadlines remain. Five repair rounds bound an invocation; retry can resume it. Stage metrics record model calls, character counts (not token estimates), provider usage when supplied, and source (`inherited`/`agent`) per newly built screen.

While a build runs, the conversation stays visible on narrow screens and shows a compact card with the app’s selected icon, current status, and screen progress. **View** opens the partial preview on demand; incoming screens no longer switch away from the conversation. Once the complete app is ready and saved, the workspace opens it automatically.

Inherited screens share TaskSpec's field-to-widget policy and compile into the existing V2 grammar. They do not implement new business logic, joins, scheduling, arbitrary code or providers. A typed report/filter or registered operation must implement a requested derived behavior. Standard composition and custom composition are two paths into the same validated surface contract.

## My apps gallery and recovery links

The header's **My apps** opens `/?view=apps`. The gallery combines saved app metadata with paged recent-build metadata, removes duplicates when a build has been saved, supports search, and opens each card through its existing host contract. Cards use each app's selected catalog icon and active theme accent. The React build copies the shared icon library into its static output; Vite development serves those assets from the host. Saved apps use `/?app=<applet-id>`; ready or unfinished builds use `/?draft=<build-id>`. IDs do not grant access: the host still derives and checks owner scope. Ready apps reopen without a model call.

Unfinished build checkpoints expire after seven days; completed apps are saved durably before data entry and use their saved app link. The legacy **Save** action only promotes older temporary sessions; browser reload must not rerun the original creation prompt. StrictMode setup is deferred until cleanup settles, and an already activated app is preserved across development refresh. Gallery requests load metadata, not business records or provider credentials. Saved-app metadata currently comes from the existing unpaged applet list; recent builds use 50-item pages and **Show more recent apps**.

## Desk Cards

Cards use the available Desk width. Opening Chat can stack Cards while keeping them accessible in the Desk. On phones, the Card switcher shows one open Card at a time.

## shadcn/ui

The project uses shadcn/ui's editable component source. The CLI is a development tool; generated components live in `src/components/ui`. The first screen uses the generated Button component and semantic native textarea rather than recreating a component library.

## Runtime boundary

The host remains authoritative for proposal validation, data schemas, app revisions, operation permissions, persistence, idempotency, and receipts. The React client forwards only validated Flow V2 events to the host's generated-app action endpoint; the host dispatches local CRUD/report actions to the PostgreSQL ResourceStore and keeps external provider operations on their existing registered routes. The current Canvas component is an adapter over the existing SDK while the compatibility spike decides whether Flow V2 or A2UI becomes the app renderer. The Context Gateway derives Graphiti groups from the authenticated actor and tenant. Graphiti facts are advisory context and cannot authorize operations.
## Accounts and app appearance

New apps are durable automatically. The ready build creates a saved definition/conversation under its existing app ID, then registers the data store before showing writable controls. Reload/reopen uses that identity. Failed registration or a superseded request does not delete the data store. Refinements retain dormant field values rather than treating field removal as record deletion; compatible fields can recover them when restored. The old Save action remains only for legacy temporary sessions. Semantic renames require an explicit mapping; there is no silent guess or conversion.

Supabase sign-in configuration comes from the host's public `/api/auth/config`. Configure the project URL and publishable key in the host environment, never in a React `VITE_` secret. Email/password sign-in and signup use the official Auth SDK. The central API adapter attaches the user's access token to same-origin host requests and streaming builds. The host verifies identity and owns authorization. Sign-out/account changes abort account fetches and remount the app; recovery references from another account are cleared. Model/key settings remain outside the interface. See the [host setup](../fluid-workspace/README.md#supabase-sign-in) for hosted confirmation URLs and the separate local Supabase Docker environment. The sign-in/signup screens discover enabled social providers from public Supabase Auth settings (Google, Apple, GitHub, Facebook, Microsoft, Discord, LinkedIn and X). Forgot password sends a reset email; the recovery screen validates matching passwords before updating the account. PKCE recovery links must open in the same browser that requested them. Recovery mode survives reload and missing/expired sessions offer a new link.

Generated apps inherit a single `mango`, `paper`, `forest` or `midnight` preset from canonical SDK metadata. A request such as “make this calm green” can change `theme` in a keyed patch without repeating screen grammar. React merges the proposal into a new revision of the existing document and retains earlier appearance/contracts. `themesByRevision` survives saved-app reopen and revision restore. Theme metadata cannot change data or permissions. Canvas token/contrast checks and host save/reopen/recovery tests pass; this slice has not completed browser visual or hosted sign-in acceptance.
