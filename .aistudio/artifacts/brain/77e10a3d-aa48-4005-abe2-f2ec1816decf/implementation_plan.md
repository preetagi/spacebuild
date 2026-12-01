# Space Mango — Google Services Migration Plan

A clean cutover migrating Space Mango off Supabase and Vercel onto Google's native cloud stack: **Cloud SQL for PostgreSQL** (via Drizzle ORM) for durable relational Spaces and records, **Firebase Authentication** for Google Sign-In and Email/Password accounts, **Cloud Firestore** for real-time presence and collaborative sync, and **Google Cloud Run** for container-native deployment. The existing OpenRouter AI orchestration and Google Workspace connector architecture remain intact.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> **Confirmed Migration Choices**
> - **Scope**: Replace Supabase (Database, Auth, Realtime) and Vercel (Deployment) with Google services. Keep the existing OpenRouter LLM pipeline and current connector framework unchanged.
> - **Hybrid Data Architecture**: Use **Cloud SQL for PostgreSQL** for all relational Spaces, Cards, records, revisions, docs, polls, and billing/rate-limit counters, paired with **Cloud Firestore** strictly for real-time presence, live change notifications, and "View Together" viewport sync.
> - **Authentication**: **Firebase Authentication** supporting Google Sign-In (via popup for iframe compatibility) and Email/Password sign-in, password reset, and sign-up.
> - **Rollout Strategy**: **Clean cutover**—remove Supabase SDKs, Supabase auth/realtime clients, and Vercel deployment adapters rather than maintaining dual legacy stacks.

> [!NOTE]
> **Provisioning & Console Prerequisites During Execution**
> 1. **Two Interactive Provisioning Gates**: Upon plan approval, execution will sequentially trigger the AI Studio **Cloud SQL setup** confirmation card and the **Firebase setup** confirmation card so your Cloud SQL PostgreSQL instance, Firebase Auth, and Firestore database are provisioned with your explicit consent.
> 2. **Enabling Email/Password Sign-In**: Automated Firebase provisioning enables **Google Sign-In** immediately. To activate Email/Password login and account creation, you will toggle on the **Email/Password** provider once inside the Firebase Console under *Authentication → Sign-in method*.
> 3. **AI Studio Local Preview Continuity**: When running before credentials are attached, the server gracefully degrades to local preview mode; once Cloud SQL and Firebase are provisioned, authentication and persistence enforce live Google Cloud credentials end to end.

---

## 1. Overview & Core Concept

- **What It Does**: Replaces Space Mango's entire data, identity, real-time collaboration, and hosting backbone with unified Google Cloud and Firebase services—removing third-party vendor fragmentation while keeping every existing Space Desk, Card, Living Doc, Nebula chat, sharing, and remix capability working seamlessly.
- **Target Audience / Persona**: Everyday Space Mango builders, collaborators sharing Spaces/Cards in real time, and operators deploying Space Mango on Google Cloud without serverless timeout limits.
- **Key Value**:
  - **Relational Integrity + Instant Live Sync**: Keeps PostgreSQL's strict multi-tenant schemas, JSONB queries, and transactional safety in Cloud SQL while offloading ephemeral presence and live viewport broadcasting to Firestore's push listeners.
  - **Frictionless Google Identity**: Native one-click Google Sign-In alongside familiar Email/Password sign-in, backed by cryptographic Firebase ID token verification on every API route.
  - **No Serverless Ceilings**: Moving from Vercel serverless functions to a single container on **Google Cloud Run** eliminates cold-start connection pool exhaustion, `waitUntil` workarounds, and short function duration limits during multi-step Nebula builds.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Landing & Authentication Flow**
   - Visitors continue to see the existing warm editorial Space Mango landing page and Manifesto.
   - Clicking **Create your space** or **Sign in** opens the upgraded **Firebase Auth Gate**, which preserves Space Mango's centered warm-cream card aesthetic.
   - Users can click **Continue with Google** (launches a popup OAuth window safe inside embedded previews) or sign in / register / reset passwords with **Email & Password**.
   - On first sign-in, the backend verifies the Firebase ID token and automatically upserts the user's profile record into Cloud SQL, provisioning their personal tenant without extra onboarding friction.
   - Public shared Space links (`/s/:token`) remain accessible without forcing sign-in when `requiresAuth` is false, showing the clean read-only / remixable Space Desk view.

2. **Durable Space & Record Workflow (Cloud SQL)**
   - Every Space creation, Card edit, record mutation, Living Doc save, poll vote, and Home Pin persists immediately to Cloud SQL PostgreSQL through Drizzle ORM.
   - Optimistic version checks (`record_version`), share-link permissions, and role-based Card filtering (`owner`, `editor`, `member`, `viewer`) behave identically to before, with zero database status clutter exposed in the UI.

3. **Real-Time Collaboration & "View Together" Flow (Cloud Firestore)**
   - Opening a Space automatically joins that Space's Firestore collaboration room once Firebase Auth is ready.
   - Active collaborators appear live as avatar chips in the Space header via Firestore `onSnapshot` presence documents with automatic heartbeat freshness and disconnect cleanup.
   - When one user adds/edits a record, updates a Living Doc, or toggles a Card, a lightweight change signal triggers connected collaborators' Desks to refresh smoothly without polling storms.
   - In "View Together" mode, switching active Cards or view tabs broadcasts viewport state via Firestore so teammates follow along in real time.

### Visual Identity & Theme

- **Aesthetic Direction**: Strictly preserves Space Mango's calm, warm-paper editorial workspace—no redesign or theme drift.
- **Color Palette & Mood**: Warm cream canvas (`--background: #faf7f0`), crisp ivory surfaces (`--panel: #fffdfa`), deep ink typography (`--foreground: #0f1d3a`), warm hairline dividers (`--border: #e4ded2`), and signature Space Mango amber (`--primary: #ff8a00`) for primary calls to action and active focus rings.
- **Typography & Hierarchy**: Continues using **Geist Variable** across headings (`-0.06em` tight display tracking), body copy (`15px–16px`), and compact utility labels.
- **Component Styling & Layout**: Reuses existing Tailwind CSS v4 tokens and UI primitives. The Auth Gate replaces the legacy multi-social button grid with a clean primary **Continue with Google** button, a subtle divider, and the Email/Password form with inline validation and calm error/notice banners.

### Interactive Feedback & Motion

- **Auth States**: Inline loading state during popup handshakes, clear human-readable error mapping (e.g., popup closed, invalid credentials, email provider not yet enabled), and instant account-scope cleanup on sign-out (canceling in-flight fetches and detaching Firestore listeners).
- **Realtime Resilience**: If Firestore loses network connectivity or hits a permission boundary, the Space Desk remains 100% functional via Cloud SQL APIs, silently degrading live presence without crashing or blocking edits.
- **Error Boundaries**: All Firestore listeners and Cloud SQL API routes are wrapped in two-layer error handling so backend failures translate into localized, calm UI notices instead of blank screens.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1: Hybrid Cloud SQL (PostgreSQL) + Cloud Firestore**
  - *Chosen Approach*: Store all authoritative domain data (Tenants, Spaces, Revisions, Entities, Records, Docs, Polls, Nebula Threads, Rate Limits, Telemetry) in **Cloud SQL for PostgreSQL**, and store ephemeral collaboration state (Presence, Change Signals, Viewports) in **Cloud Firestore**.
  - *Why*: Space Mango already has a mature relational data model with foreign keys, JSONB record queries, optimistic versioning, and transactional rate limiting—mapping naturally to Cloud SQL. Meanwhile, Cloud SQL has no built-in browser push channel, whereas Firestore provides native browser `onSnapshot` subscriptions with zero custom WebSocket scaling infrastructure.
  - *Alternatives Considered*: Pure Firestore (would require rewriting complex relational queries, JSONB filtering, and transactional constraints into NoSQL) or self-hosted WebSockets on Cloud Run (requires Redis pub/sub to scale past one container instance).

- **Decision 2: Drizzle ORM Over Raw Supabase SQL & Custom RPCs**
  - *Chosen Approach*: Define the complete Space Mango relational schema in Drizzle ORM (`drizzle-orm/pg-core`), connect via the `pg` Pool Object Method over the Cloud SQL Auth Proxy Unix socket (`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`), and replace Supabase `service_role` / `auth.uid()` RLS policies and SQL RPCs with server-enforced Drizzle transactions and role checks.
  - *Why*: Aligns natively with AI Studio's Cloud SQL schema management (`UpdateSchema`), eliminates Supabase-specific SQL roles (`anon`, `authenticated`, `service_role`) and `auth.uid()` dependencies, and brings compile-time type safety to database queries.
  - *Alternatives Considered*: Keeping raw Supabase SQL migrations (incompatible with Cloud SQL roles and Drizzle schema sync).

- **Decision 3: Firebase Authentication (Google + Email/Password) with String UIDs**
  - *Chosen Approach*: Use the client-side Firebase Web SDK (`signInWithPopup` + email/password methods) and verify `Authorization: Bearer <idToken>` on the Node.js server using `firebase-admin/auth` (`verifyIdToken`), storing a `users` table keyed by Firebase `uid` and mapping actor references cleanly without requiring external Auth database tables.
  - *Why*: `verifyIdToken` verifies cryptographic JWT signatures locally via Google public keys (requires no extra IAM roles and works on every tier), keeps tokens strictly in memory (never in `localStorage`), and natively unifies Auth across both the Node.js Cloud SQL API and Firestore security rules.
  - *Alternatives Considered*: Keeping OIDC or custom JWT auth (adds unnecessary operational burden and breaks native Firestore security rule integration).

- **Decision 4: Google Cloud Run Clean Cutover (Replacing Vercel)**
  - *Chosen Approach*: Remove Vercel serverless routing and adapters, introduce a production multi-stage Node 22 container image and Cloud Run service specification with Cloud SQL Unix socket mounting, Secret Manager env bindings, and graceful `SIGTERM` shutdown.
  - *Why*: Space Mango's Node.js server serves both the compiled Vite SPA and long-running SSE Nebula/Builder streams. Cloud Run supports long-lived HTTP/SSE connections natively, scales cleanly to zero, and connects directly to Cloud SQL over private Unix sockets with zero proxy overhead.
  - *Alternatives Considered*: Firebase App Hosting or keeping Vercel alongside GCP (splits networking across clouds and adds cross-region latency to Cloud SQL).

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### System Architecture Diagram

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                           Browser Client (React SPA)                       │
│                                                                            │
│  ┌──────────────────────┐   ┌──────────────────────┐   ┌────────────────┐  │
│  │  Firebase Auth Gate  │   │   Space Desk & Cards │   │ Realtime Sync  │  │
│  │  Google Popup +      │   │   Living Docs, Chat, │   │ Presence, Live │  │
│  │  Email / Password    │   │   Polls, Share/Remix │   │ Signals, View  │  │
│  └──────────┬───────────┘   └──────────┬───────────┘   └───────┬────────┘  │
└─────────────┼──────────────────────────┼───────────────────────┼───────────┘
              │ Firebase ID Token        │ HTTPS + Bearer Token  │ onSnapshot
              │ (In-Memory Only)         │ (Same-Origin API)     │ (Auth-Gated)
              ▼                          ▼                       ▼
┌───────────────────────────┐  ┌─────────────────────────┐  ┌────────────────┐
│   Firebase Authentication │  │  Google Cloud Run Host  │  │ Cloud Firestore│
│   • Google OAuth Provider │◄─┤  Node.js 22 HTTP Server │  │ (Realtime Bus) │
│   • Email/Password Auth   │  │  • Serves Vite SPA      │  │ • spaceRooms/  │
│   • Public Key JWKS       │  │  • Admin verifyIdToken  │  │   - presence   │
└───────────────────────────┘  │  • Role & Card ACLs     │  │   - viewports  │
                               │  • Drizzle Store Layer  │  │   - events     │
                               │  • Nebula / OpenRouter  │  │ • Hardened     │
                               └────────────┬────────────┘  │   Rules + Spec │
                                            │               └────────────────┘
                                            │ Cloud SQL Auth Proxy
                                            │ (Unix Socket via SQL_HOST)
                                            ▼
                               ┌─────────────────────────┐
                               │ Cloud SQL (PostgreSQL)  │
                               │ • users & tenants       │
                               │ • spaces & revisions    │
                               │ • space_members & ACLs  │
                               │ • space_entities/records│
                               │ • space_docs & polls    │
                               │ • nebula threads/msgs   │
                               │ • jobs, pins & memory   │
                               │ • rate_limits & spend   │
                               └─────────────────────────┘
```

### Data Model & State Strategy

1. **Cloud SQL (PostgreSQL via Drizzle ORM — Authoritative Store)**
   - **Identity & Tenancy**: `users` (keyed by Firebase `uid`, storing `email`, `display_name`, `avatar_url`, `created_at`, `updated_at`) and `tenants` (personal or org workspace containers owned by a user `uid`).
   - **Spaces & Versioning**: `spaces`, `space_revisions` (immutable published/draft AppSpec JSONB snapshots), `space_members` (`owner`, `editor`, `member`, `viewer`), `card_permissions` (per-card role access matrix), `share_links` (SHA-256 hashed tokens with expiry/revocation/max-use limits), and `user_desk_state` (open/minimized cards and active views per user).
   - **Structured App Data**: `space_entities` (typed field schemas), `space_records` (JSONB `values_json` + `retained_values` + optimistic `record_version` + `archived` flag + briefing columns), `card_reactions`, `space_docs` (TipTap Living Doc JSON + optimistic revision), `space_polls`, `space_poll_votes`, and `home_pins`.
   - **Nebula, Jobs & Platform Telemetry**: `nebula_threads`, `nebula_messages` (structured chat blocks), `v3_subagent_jobs` (async build/evolution jobs), `tasks`, `memory_episodes`, `memory_edges`, `rate_limits` (transactional token bucket), `user_daily_ai_spend` (O(1) daily microcent counter), `ai_usage_ledger`, `product_events`, `audit_logs`, and `connector_credentials`.
   - **Connection Discipline**: Lazy `pg.Pool` initialized strictly via the Object Method (`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`) with idle error listeners, zero eager startup probes, and zero retry loops.

2. **Cloud Firestore (Real-Time Collaboration Plane)**
   - Modeled in a canonical blueprint specification and protected by ESLint-verified Firestore Security Rules:
     - `spaceRooms/{spaceId}`: Room registry tracking `ownerUid`, `memberUids` map, and `updatedAt`.
     - `spaceRooms/{spaceId}/presence/{uid}`: Active user indicator (`uid`, `name`, `avatarInitials`, `lastSeenAt`), writable exclusively by the matching authenticated user (`request.auth.uid == uid`).
     - `spaceRooms/{spaceId}/viewports/{uid}`: Current focused Card and active view map for "View Together" sync, writable exclusively by `uid`.
     - `spaceRooms/{spaceId}/signals/{signalId}`: Lightweight change-notification pulses (`reason`, `actorUid`, `createdAt`) prompting peer clients to re-fetch fresh authoritative data from Cloud SQL.
   - **Startup Verification**: Runs a lightweight connectivity check on initialization and routes all listener errors through a structured error handler.

### Interactive Component & State Mapping

- **Auth Gate & Session Context**: Subscribes to Firebase `onAuthStateChanged`. On login, retrieves fresh ID tokens via `user.getIdToken()` in memory for every `/api/*` request, triggers `changeAccountScope()` to abort stale fetches on account switch, and cleans up all active Firestore subscriptions on sign-out.
- **Backend Auth & User Sync Middleware**: Parses `Authorization: Bearer <token>`, verifies it via `firebase-admin/auth`, rejects malformed/expired tokens with `401`, and upserts the verified user into Cloud SQL's `users` table using `onConflictDoUpdate` before entering request-scoped `AsyncLocalStorage` context.
- **V3 Space Store Cutover**: Replaces direct Supabase SQL/RPC calls in the Postgres store and ephemeral rate-limit store with Drizzle-backed queries and transactions while preserving the exact store interface consumed by the V3 router, Nebula tools, and in-memory fallback.
- **Realtime Space Hook**: Swaps Supabase channel subscriptions for Firestore `onSnapshot` listeners (attached only after auth is ready), throttling viewport broadcasts, maintaining presence heartbeats, and removing the user's presence document on unmount/tab close.
- **Cloud Run Deployment Pipeline**: Replaces Vercel config and serverless handler with a multi-stage container build, `.dockerignore`, and Cloud Run service manifest binding port `3000` (overridable via `PORT`), Cloud SQL Unix socket mount, and `/api/health` liveness/readiness probes.

### Security Safeguards

- **Server-Enforced Authorization**: Every protected `/api/*` route validates a cryptographic Firebase ID token server-side and checks Space/Card membership and roles against Cloud SQL before reading or mutating any record.
- **Parameterized Queries & Least-Privilege Credentials**: All database queries use Drizzle ORM parameterized statements via the app-level `SQL_USER`, while schema migrations run strictly with `SQL_ADMIN_USER` through Drizzle Kit.
- **Hardened Firestore Rules & Schema Boundaries**: Firestore rules enforce authenticated-only access, self-only writes for presence/viewport docs, strict payload size/field validation matching the blueprint schema, and zero cross-user PII exposure—verified with `@firebase/eslint-plugin-security-rules` before deployment.
- **Secrets Isolation**: Database passwords, OpenRouter API keys, and OAuth client secrets remain exclusively in server-side environment variables / Secret Manager and are never exposed to browser bundles.
