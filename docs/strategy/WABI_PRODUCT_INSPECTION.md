# Wabi product inspection — 6 November 2026

## Purpose

This note records the product and interface learnings from inspecting Wabi for Space Mango. The user identified the signed-in account as a dummy account; that status was not independently verified. This is comparative research, not a claim about Wabi's private architecture, product quality, or measured usability. Direct observations, Wabi's own public positioning, recommendations, and incomplete static-analysis results are labeled separately below.

## Summary for Space Mango

Wabi demonstrates a clear task-first conversational entry: a user starts in a chat, receives a focused suggestion, and is told that each thread is a place to work on one thing. In an existing signed-in thread, a generated task app opened in a right-hand pane while chat remained visible. Its interface also exposes a broad navigation shell and an 84-item Explore catalog. The task-first pattern and embedded app are relevant to Space Mango's central-bar direction; the full navigation and catalog are evidence of capabilities Wabi chooses to expose, not a reason to add those choices to our default screen.

For Space Mango, keep the central prompt as the primary entry and make the resulting task surface the main workspace. Offer only a small number of context-relevant next steps, keep task history and reusable modules discoverable when needed, and make approvals and confirmed external outcomes visible in the active task. Treat Explore, widgets, people, calls, notifications, and settings as progressive or optional destinations rather than competing primary controls.

## What was observed

### Public positioning

The [Wabi homepage](https://wabi.ai/) describes Wabi as an assistant people use together and illustrates group-chat tasks such as planning trips, booking, and making games alongside everyday personal tasks. The site also promotes continuity across computer and phone, phone widgets, task-specific interfaces, and persistent context. The [manifesto](https://wabi.ai/manifesto/) frames the product direction as personal software shaped by a person's taste, habits, and context. These are Wabi's public product claims, not independently verified capabilities or implementation details.

The public site showed separate phone and Mac paths: a phone download dialog with a QR code and App Store/Google Play links, plus a Mac download link labeled for ARM64. This describes the captured site flow at inspection time; it is not a current compatibility or store-availability check.

### Signed-in Mac interface

The installed Wabi app was running as `ai.wabi.desktop`. After sign-in, the welcome thread addressed the user by name and explained that threads focus on one thing. It offered an email-related invitation card, suggested exploring the email app or building an email routine, and asked what else it could help with. The message composer included add, emoji, text, and voice-input controls.

The persistent sidebar exposed collapse, widgets, Explore, People, New call, New chat, search, a pending invite, a thread list, Settings, and Invite. A banner asked to enable reply notifications. These controls were visible during this session; their full behavior was not explored.

The Widgets page showed the empty state “Widgets from your chats show up here.” Explore displayed 84 selectable template cards across areas including travel, work, money, home, health, relationships, family, school, planning, and hobbies. Examples included Trip Planner, Meeting Notes, Meal Planner, Inbox Assistant, Second Brain, and Friends Planner. This was a broad catalog, not a task flow we validated.

### Generated task app surface

An existing health-related thread contained a Wabi-generated app card. Opening its app view kept the conversation visible and added a separate right-hand pane. The app had Today, Progress, and PT plan tabs; the visible Today view contained a 0–10 check-in, an activity/time field, a free-text note, and a Save check-in button. It also displayed guidance and escalation language. This records the visible interaction design only; no form values were entered or saved, and the health content was not assessed for accuracy. The thread's unread marker was no longer shown after opening the app, so opening the task surface may also mark the conversation read.

The Progress view showed an empty state indicating that the first check-in is needed before a trend can be shown. The PT plan view said the user can share their clinician's sheet to add exact exercises, sets, repetitions, and holds; it also described the app as a rehab companion rather than a physical therapist and left workout choice to the clinician. It offered selectable questions about likely causes, exercise dosage, stop/change criteria, and safely returning to activity. Those controls were observed but not selected.

The app's **More actions** menu offered **Unpin from thread**, **Pin to Home**, **Copy link**, **Show on desktop**, and **Expand panel**. Expanding the panel enlarged the task app to occupy the main workspace while retaining the Wabi sidebar; closing it returned to the conversation with the app card still present. The menu confirms separate pinning and launch surfaces, but no pin, link-copy, or desktop action was exercised.

The accessibility tree exposed the app as a separate hosted HTML frame on `app.getwabi.ai`, with distinct JavaScript/CSS artifact URLs, an API base path, and a Yjs WebSocket URL. This is direct evidence of the frame URL shown in this session; it does not establish what data was transmitted, how persistence works, or the broader service architecture. Per-user app and artifact identifiers are intentionally omitted here.

The app tabs' accessibility selected values did not consistently match the visible tab/content state during inspection, and a later macOS ScreenCaptureKit request failed. The empty Progress and clinician-plan content were readable through accessibility state, but this did not amount to a reliable visual verification of every tab. The check-in was not submitted; no external connection or notification permission was set; and no pin, link-copy, or desktop action was completed. Opening the app appeared to clear the thread's unread marker.

### Settings, connectors, and composer tools

The Settings menu grouped Profile, Vault, Connectors, and Settings. The settings page exposed General, Privacy & Security, Connectors, Notifications, Shortcuts, Appearance, Calls, Archived chats, and Sign out. General included launch-at-login, menu-bar presence, message/call sound, and map-app preferences. Privacy & Security exposed passkeys, last-seen/online visibility, a **Connectors — What Wabi can read** entry, and a **Delete user** control labeled irreversible. Notification settings separated the OS permission state from in-app controls for message notifications, pauses, banners, sound, message text, Dock badge, and personalized email suggestions. I only read these screens; I did not change a setting, open Vault, sign out, or use the irreversible deletion control.

The connector browser grouped available service connectors behind category filters for Email, Messaging, Files & notes, Calendar & reminders, Banking, Music, Other apps, and Device access. The visible catalog included mail, calendar, cloud files, tasks, messaging, finance, and productivity providers, plus MCP servers (T3 Code and Custom MCP), local Mac capabilities (Screen, Files, Reminders, Notes, Messages, Contacts), and phone capabilities (Health, Photos, Screen Time). Every connector action was presented with a separate Connect control. Filtering Email showed Gmail, iCloud Mail, and Outlook; filtering Calendar & reminders showed Calendar, Google Tasks, and local Reminders. I did not connect a provider or grant device access.

The chat composer’s **Add** menu exposed photo access, All Photos, Create image, Create widget, Create video, Attach file, and Connectors. The photo-access entry was visible alongside media creation and attachment options, but I did not request permission, open a picker, create media, or attach a file. The Settings page also linked Terms and Privacy.

### Interaction boundaries

Inspection continued from Explore into one existing task, its generated app, and the Settings, General, Connectors, Privacy & Security, and Notifications pages. We read the app's Progress and PT plan views, expanded and closed its panel, opened the More actions menu, and filtered the connector list. No template was selected; no email invitation was accepted; no new message or check-in was sent or saved; no connector or device permission was enabled; and no setting, pin, share link, desktop launch, or account action was changed. The post-selection workflow for catalog templates, external integration behavior, reminder setup, and persistence after a write remain unobserved. The app was left on Settings → Connectors.

## Product and design learnings

These are recommendations for Space Mango based on the observations and the user's stated preference for a simple central bar:

1. **Keep one obvious starting action.** The prompt should remain the visual center and work for everyday tasks without requiring a user to choose a module or mode first.
2. **Give each active goal a focused place.** Wabi's explanation of threads makes the task boundary legible. Space Mango can preserve that benefit while keeping thread management quiet until a user needs to resume or switch tasks.
3. **Use suggestions only when context earns them.** The blank home stays focused on one prompt; once a task exists, a small relevant follow-up can make the next step easy. A large static catalog should not be the first thing a user has to scan; discover modules from the request, current task, or repeated use.
4. **Put the useful interface in the task.** The active task surface can contain its data, edits, and next action. A separate Widgets destination is only valuable once users have reusable widgets to return to.
5. **Let the task app appear in context.** The embedded pane keeps the conversation and task-specific controls together, and can expand when the task needs more room. Space Mango can preserve that relationship while deciding whether a panel, overlay, or expanded surface best fits its simpler central-bar shell.
6. **Keep group coordination optional.** Wabi's shared-assistant positioning is a useful product direction to study, but Space Mango should not put people, calls, or invitations in the primary path until group work is a validated core use case.
7. **Make consequential actions inspectable.** Show the user what will happen before an external write, then show a receipt or confirmed result after it. A conversational promise or completed animation alone is not proof of success.
8. **Review high-stakes domain content separately.** A polished form and escalation copy do not prove medical correctness. If Space Mango supports health or similarly consequential tasks, use appropriate domain-specific safeguards and validation.
9. **Make access legible at the point of choice.** Wabi has separate connector, local-device, phone, MCP, and media-permission surfaces. Space Mango should explain the specific access a connector needs before the user grants it and keep optional connectors out of the main task flow.
10. **Treat attention as a budget.** Persistent banners, side navigation, composer utilities, and catalog choices all compete with the goal. Keep secondary controls available without letting them outrank the active task.

These are design hypotheses, not usability-study results. Validate them with task completion, time to first useful surface, resumption success, suggestion acceptance/dismissal, and abandonment on representative tasks.

## Architecture implications

The observations support a product model with a request, a focused task/session, a task-specific interface, authorized operations, and inspectable outcomes. The app frame and hosted asset URLs are evidence that this particular surface loads separately inside Wabi's desktop UI; they do not establish its service boundaries, persistence design, or the architecture of the rest of Wabi. The connector settings visibly distinguish hosted service integrations, MCP servers, local Mac access, and phone-only capabilities. This is a useful product boundary map, not proof of Wabi's internal execution or authorization model. Space Mango should keep its current modular SDK and host boundaries and use the research to guide screen hierarchy, not to infer a backend design.

For the current product, the practical interface sequence is:

1. Start with the central prompt alone; offer a relevant next step only after a task provides context.
2. Create or resume one focused task surface after the user's request.
3. Keep refinements in the same command bar and task context.
4. Show review, approval, execution state, and confirmed results in that context.
5. Let users save or revisit a useful task when the need appears, without requiring an up-front catalog choice.

This fits the existing Space Mango host treatment described in the [master architecture record](../../MASTER_DOCUMENTATION.md#space-mango-workspace-appearance--5-november-2026). It does not require a new runtime agent or service.

## Space Mango parity snapshot — 6 November 2026

This table separates implemented behavior from prototypes and research. “Partial” means the product has a working slice with an explicit boundary; it is not feature parity with Wabi.

| Capability | Space Mango status | Current evidence and remaining gap |
| --- | --- | --- |
| Prompt-first task entry | **Implemented** | `/assistant` keeps one central prompt and routes app-building intent into the task workspace. |
| Conversation beside a generated app | **Implemented, private** | The task thread and Canvas app share one workspace; mobile switches between panels. The conversation can be saved and resumed with the app. |
| App generation grammar | **Implemented, bounded** | The central app builder receives the canonical V2 component grammar and emits a validated `SurfaceProposal`. The model can compose screens, data fields, routes, and actions; the host still limits execution to registered operations. |
| Local task data and reports | **Implemented** | Generic typed CRUD, validation, report queries, receipts, record migrations, and local persistence are exercised by host and browser tests. This does not prove arbitrary business logic. |
| Save, reopen, and delete a task app | **Implemented** | Save moves the flow, records, task context, and private messages into the local applet store; reopen restores the thread and app. |
| Personal memory and task context | **Partial** | Memory is explicitly selected for requests and task checkpoints are scoped to a flow. There is no verified cross-task learning loop or broad adaptive memory. |
| Connected services | **Partial** | The host has bounded Google Calendar and Tasks operations. Wabi displayed a broader connector catalog, but its successful external operations were not verified in the inspection. |
| Collection sharing | **Partial, broad scope** | Resource grants support reader/writer access to a commitment collection. This does not provide task-specific data sharing and is not the default app-sharing path. |
| Shared task membership and invitations | **In implementation** | Collaboration controls now live in the React task workspace; check the collaboration API implementation and verification before treating hosted membership as production-ready. |
| Human conversation and attributed activity | **Private task thread only** | Saved messages currently belong to one actor's applet. There is no cross-user task conversation or shared activity feed. |
| Calls, presence, and realtime notifications | **Not implemented** | Wabi exposed these entry points; Space Mango has no corresponding media, presence, or delivery service. |
| Live model quality and latency | **Unverified broadly** | Synthetic tests verify grammar exposure and app lifecycle. One recorded live generation is not a success-rate, p95-latency, or general natural-language quality result. |
| Responsive and accessible UI quality | **Partially verified** | Chromium acceptance covers Worker and main-thread paths. The grammar gallery tests eight app-shaped fixtures with synthetic measurements; it is not cross-browser or usability validation. |

The strongest completed path is **prompt → generated app → local action → saved app and private conversation**. The largest product gap against Wabi is **task-scoped collaboration**, followed by a broader authorized operation and connector ecosystem. The local collaboration prototype and the eight-surface grammar experiment are not counted as shipped social or service behavior.

## Static-analysis evidence and limits

REA identified `/Applications/Wabi.app` and treated `Contents/Resources/app.asar` as an inferred Electron application package based on the bundle convention. The initial bundle inspection scanned 195 entries and probed 19 files (1,444 bytes); it reported no probe issues and two suggested follow-up probes. This is package identification, not proof of runtime internals.

The ASAR analyzed had SHA-256 `ae1c62578237f18699341fb15359e86b9fec8884de8bfdbfe3484e7a8580fda3`. The static analysis indexed 143 relevant files (141 static sources) and read 18,181,024 text bytes. It parsed 68 JavaScript files, skipped or could not analyze 73, and reported zero parse failures among parsed files. It found four Electron window candidates, seven explicit `webPreferences`, one IPC operation with a dynamic channel and one main handler, but no literal channel or paired renderer transmission in the retained result.

The analysis timed out at 300 seconds and its semantic graph was truncated by result limits. Its route inventory reported zero route patterns, but route coverage is **unknown** because the analysis was incomplete. These counts cannot establish that routes, IPC calls, or features are absent. Source filenames suggested areas such as email, focus, idea library, live apps, participants, session UI, shortcuts, conversation, messages, group calls, and invitations; filenames are only clues and were not treated as verified behavior. No app code was executed or modified.

REA evidence references for the static inspection:

- Desktop bundle inspection: `ev_68dd7c9af91b02ecac33d96369224cca75b3f6785fe0cb8f37b29602ac9eb11b`
- Partial ASAR analysis: `ev_c444261e2df0031e5dc1dba1b9a05beda7aafdeb8e704fcd8b6f010b386f3cbc`
- Retained analysis summary: `ev_8fcdf0c2815e07af12144e97d23170ce1de3971af47f1c4a5be3d77223b37feb`

### Focused REA follow-up — 6 November 2026

A second REA pass reused the same verified ASAR hash and queried the complete container inventory, then statically analyzed six caller-selected renderer bundles: conversation-CE2BTjcU.js, thread-list-rSv9zPsp.js, invites-ui-B2A6ZAG-.js, chat-access-ui-BJB7IIVK.js, call-room-CzLtu6oo.js, and group-call-ui-sQECNY03.js. This confirms that Wabi packages separate code-split UI bundles for conversation/thread lists, invitations/chat access, and calls. It does not prove that each module is reachable in the current app session or that its actions succeed.

REA examined 758 of 758 records within the selected analysis view. The analysis still leaves 137 inventoried files outside the caller-selected scope; semantic coverage is partial and truncated, with dynamic call flows and ambiguous object flow left unknown. JavaScript was parsed as inert text and not executed. These source bundles support the visible module map only; they do not establish backend services, message persistence, authorization, invitation lifecycle, or call reliability.

Focused REA evidence references:

- Complete ASAR container inventory parent: ev_6f3294a1de918a8c1968c7c9c9f602e3a770a0ae01ea7778965cade4953e759f
- Focused six-bundle analysis parent: ev_12d4492503df6dbfd9258a8349913cf185bda3a0ee41ca6e0c1d9d52e06e066c
- Focused analysis summary view: ev_176b632b31c2c5c03b4b336ab76d72370bc9cebb259c22d6296b65231fe56d09

### Live interface and current-bundle recheck — 6 November 2026

A later passive accessibility-tree observation of the running Wabi desktop app found the active task conversation still present behind Appearance settings. Message rows exposed Reply and reaction controls, and a contextual calendar-connection card appeared in the thread. This confirms the conversation remains the task's surrounding workspace while secondary settings are open; no message, invitation, call, calendar connection, or setting was changed. The observed conversation text was not retained.

REA rechecked `/Applications/Wabi.app/Contents/Resources/app.asar` with SHA-256 `ae1c62578237f18699341fb15359e86b9fec8884de8bfdbfe3484e7a8580fda3`. The archive inventory covered 1,081 entries. Full JavaScript analysis reached the server's 300,000 ms per-source deadline and retained partial Evidence; a module page included entries for conversation, thread-list, chat-access, invite, and call UI bundles. Repeated paths represented multiple graph nodes, and the specific conversation-node observation did not resolve a call expression. The partial route view returned zero candidates with source coverage marked partial and application route coverage unknown. These facts establish packaged module candidates only; they do not establish route reachability, live execution, server behavior, or feature success.

Current REA evidence references:

- Desktop bundle inspection: `ev_b538711be2d2d44f7c2c5eb027ef5ce2fdf6f1bee1f67a5f85aaf4817ca41604`
- Complete ASAR inventory view: `ev_3354f1b2b905830e55387ecac257ce348e5433258bbe94ef552da90e4e3363eb`
- Partial JavaScript analysis after timeout: `ev_3ed6a6c02b59cfb0beece9855c3117244a99724f9ecc5d635146be9e82d2f2cc`
- Module page: `ev_e509db58a8e2eda4c0b7b2384777357288c723baac946c3335f30934cd54241a`
- Partial route view (zero candidates; route coverage unknown): `ev_b51d95cb7d6789753983aef2f86b6522e211ede8877969ac25c0ba81cf48db86`

## Evidence status

| Claim | Evidence type | Confidence / boundary |
| --- | --- | --- |
| Wabi publicly positions around shared assistance, everyday tasks, device continuity, widgets, and personal software | Public marketing pages | Directly observed claim; not independent capability verification |
| Signed-in interface uses a thread-centered welcome, persistent sidebar, Widgets, Explore, and contextual idea cards | Live app observation | Directly observed in one signed-in Mac session |
| Explore showed 84 template cards | Live app observation and visible accessibility controls | Counted in this captured screen; catalog contents may change |
| Wabi's internal services, route coverage, and full task behavior | Not established | Static analysis was partial; important app flows were not exercised |
| Space Mango should keep its primary path centered on one prompt and one active task | Product recommendation | Design hypothesis grounded in the user's direction and this inspection |

This document is a product-research record. It does not report Space Mango code changes, tests, or a Wabi usability benchmark.

## Live Book Lending experiment — 8 November 2026

The authorized dummy account was used for a separate Book Lending thread. The request asked for adding books, borrower names and due dates, marking returns and viewing overdue loans, with no sample records, invitations or external service connections. Clipboard entry populated the composer. Sending created the thread; Wabi showed a Building header and Ready in a couple minutes, then a Book Lending Build card at the observed 6:19 pm thread timestamp. These UI timestamps are approximate observation evidence, not measured provider latency.

The application panel was opened. Native accessibility observation through REA was unavailable because macOS Accessibility permission for the REA host was denied; the deadline was increased once after cleanup was confirmed, which exposed the permission error. The binary session was then closed. Computer Use provided visible UI evidence; it does not establish Wabi's server planner, generated code, internal component catalog or persistence implementation. Data-entry confirmation remains pending the foreground handoff at this checkpoint.

Product implications already applied to Space Mango: apps have a searchable gallery; a ready app reopens through a stable host identity; routine field controls and navigation can inherit trusted defaults; schema identifiers remain distinct from user-visible labels. The New Thread catalog is optional alongside a free-form prompt, which does not prove per-domain templates are required for generation.
## DMG identity check — 9 November 2026

REA inspected `/Users/harpreetkohli/Downloads/Wabi-mac-arm64.dmg` read-only. Its inventory retained 515 nodes/561 occurrences with no integrity contradictions. The bundled `Wabi.app/Contents/Resources/app.asar` is 46,139,818 bytes with SHA-256 `ae1c62578237f18699341fb15359e86b9fec8884de8bfdbfe3484e7a8580fda3`, identical to the installed ASAR already inspected. Repeating the earlier timed-out broad JavaScript analysis on these same bytes would not add evidence. The REA session was closed. See [retained identity evidence](evidence/2026-11-09-wabi-dmg.json).

This is shipped-package evidence only. It establishes neither server-side generation grammar nor data-entry behavior. The Book Lending panel was opened after observed generation; record entry/return/overdue behavior remains unverified. Browser automation subsequently hit an automatic approval usage limit, so no alternate browser, CDP or runtime path was used to complete the blocked UI outcome.
