import { ActionCapabilityRegistry, FlowRuntime, type AppThemePreset } from "zero-dom-virtual-layout"
import type { ActionBinding, AgentSuggestion, EntityDefinition, StoredAppState, SurfaceProposal, TaskMessage } from "./types"
import { authenticatedFetch } from "@/auth/client"

export const PENDING_APP_BUILD_KEY = "space-mango:pending-app-build"
export const ACTIVE_APP_KEY = "space-mango:active-app"

export class HostApiError extends Error {
  status: number
  payload: Record<string, unknown>

  constructor(message: string, status: number, payload: Record<string, unknown>) {
    super(message)
    this.name = "HostApiError"
    this.status = status
    this.payload = payload
  }
}

export async function hostRequest<T>(path: string, options: {
  method?: "GET" | "POST" | "PUT" | "DELETE"
  body?: unknown
  signal?: AbortSignal
} = {}): Promise<T> {
  const response = await authenticatedFetch(`/api${path}`, {
    method: options.method || "GET",
    headers: options.body === undefined ? undefined : { "content-type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
    credentials: "same-origin",
  })
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) {
    const detail = [payload.error, ...(Array.isArray(payload.issues) ? payload.issues : [])]
      .filter((value): value is string => typeof value === "string")
      .join(" ")
    throw new HostApiError(detail || "The workspace could not complete that request.", response.status, payload)
  }
  return payload as T
}

export type GalleryApp = { id: string; name: string; summary: string; kind: "saved" | "draft"; status?: string; screenCount?: number; updatedAt?: string; appIcon?: string; theme?: AppThemePreset }
export type DraftPage = { drafts: Omit<GalleryApp, "kind">[]; hasMore: boolean; nextOffset: number }

export async function loadAppGallery(callbacks: {
  signal: AbortSignal
  saved: (apps: Omit<GalleryApp, "kind">[]) => void
  drafts: (page: DraftPage) => void
  error: (error: unknown) => void
}, request: typeof hostRequest = hostRequest): Promise<void> {
  const active = <T,>(callback: (value: T) => void) => (value: T) => {
    if (!callbacks.signal.aborted) callback(value)
  }
  await Promise.all([
    request<{ applets: Omit<GalleryApp, "kind">[] }>("/applets", { signal: callbacks.signal })
      .then(active((result) => callbacks.saved(result.applets || []))).catch(active(callbacks.error)),
    request<DraftPage>("/agent/builds?limit=50", { signal: callbacks.signal })
      .then(active(callbacks.drafts)).catch(active(callbacks.error)),
  ])
}

export async function generatedAppData(appId: string, state: StoredAppState, options: {
  signal?: AbortSignal
  confirmDestructive?: boolean
  preferRegistered?: boolean
} = {}, request: typeof hostRequest = hostRequest): Promise<Record<string, unknown>> {
  const read = async () => {
    const result = await request<{ viewModel?: Record<string, unknown> }>(`/assistant/generated-apps/${encodeURIComponent(appId)}/data?revision_id=${encodeURIComponent(revisionFor(state))}`, { signal: options.signal })
    return result.viewModel || {}
  }
  if (options.preferRegistered) {
    try { return await read() } catch (error) {
      const needsRegistration = error instanceof HostApiError && (
        error.status === 404 && error.payload.code === "NOT_AVAILABLE"
        || error.status === 409 && error.payload.code === "VERSION_CONFLICT"
      )
      if (!needsRegistration) throw error
    }
  }
  await request("/assistant/generated-apps/register", {
    method: "POST", body: { app_id: appId, state, confirm_destructive: options.confirmDestructive === true }, signal: options.signal,
  })
  return read()
}

export function initialProposalState(proposal: SurfaceProposal): StoredAppState {
  const revisionId = proposal.document.branches[proposal.document.defaultBranch]
  if (!revisionId) throw new Error("The proposed app has no active revision.")
  return {
    name: proposal.name, summary: proposal.summary, document: proposal.document,
    appIcon: proposal.appIcon,
    bindingsByRevision: { [revisionId]: structuredClone(proposal.actionBindings) },
    entitiesByRevision: { [revisionId]: structuredClone(proposal.entities) },
    themesByRevision: { [revisionId]: proposal.theme ?? "midnight" },
  }
}

export type AppBuildEvent = Record<string, unknown> & { type: string }
export type AppBuildResult = {
  buildId: string
  proposal: SurfaceProposal
  memoryState?: string
  learnedPrinciples?: { statement: string }[]
  suggestedPrompts: AgentSuggestion[]
}

export async function startAndWatchAppBuild(prompt: string, onEvent: (event: AppBuildEvent) => void, options: {
  buildId?: string
  signal?: AbortSignal
} = {}): Promise<AppBuildResult> {
  const path = options.buildId
    ? "/api/agent/builds/" + encodeURIComponent(options.buildId) + "/resume"
    : "/api/agent/build"
  const response = await authenticatedFetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(options.buildId ? {} : { prompt }),
    signal: options.signal,
    credentials: "same-origin",
  })
  const started = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) throw new HostApiError(typeof started.error === "string" ? started.error : "The app builder could not start.", response.status, started)
  const buildId = typeof started.buildId === "string" ? started.buildId : options.buildId || ""
  if (!buildId) throw new HostApiError("The app builder did not return a build ID.", 502, started)
  onEvent({ type: "build", buildId, resumed: Boolean(options.buildId) })
  const completed = new Set<string>()
  let lastBlueprint = ""
  let lastSuggestions = ""
  while (!options.signal?.aborted) {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 1200))
    const snapshot = await hostRequest<{
      status: string; error?: string | null; memoryState?: string; learnedPrinciples?: { statement: string }[]
      blueprint: BuildBlueprint | null; completedScreenIds: string[]; proposal: SurfaceProposal | null
      plan?: string[]; clarifyingQuestions?: string[]; prompt?: string
      suggestedPrompts?: AgentSuggestion[]
    }>(`/agent/builds/${encodeURIComponent(buildId)}`, { signal: options.signal })
    if (snapshot.status === "needs_input") {
      const event = { type: "clarification_needed", buildId, plan: snapshot.plan || [], questions: snapshot.clarifyingQuestions || [], suggestions: snapshot.suggestedPrompts || [], prompt: snapshot.prompt, recoverable: true }
      onEvent(event)
      throw new HostApiError("I’ve drafted a plan and need one detail before I build the app.", 409, event)
    }
    const suggestionKey = JSON.stringify(snapshot.suggestedPrompts || [])
    if (suggestionKey !== lastSuggestions && snapshot.suggestedPrompts?.length) {
      lastSuggestions = suggestionKey
      onEvent({ type: "suggestions", suggestions: snapshot.suggestedPrompts })
    }
    const blueprintKey = JSON.stringify(snapshot.blueprint)
    if (snapshot.blueprint && blueprintKey !== lastBlueprint) {
      lastBlueprint = blueprintKey
      onEvent({ type: "contract_validated", blueprint: snapshot.blueprint, completedScreenIds: snapshot.completedScreenIds || [], proposal: snapshot.proposal })
    }
    for (const id of snapshot.completedScreenIds || []) {
      if (completed.has(id)) continue
      completed.add(id)
      const screen = snapshot.blueprint?.screens.find((item) => item.id === id)
      if (screen) onEvent({ type: "screen_ready", screen, completedScreenIds: [...completed], proposal: snapshot.proposal })
    }
    if (snapshot.status === "ready" && snapshot.proposal) {
      onEvent({ type: "ready", buildId, proposal: snapshot.proposal, memoryState: snapshot.memoryState, learnedPrinciples: snapshot.learnedPrinciples || [], suggestions: snapshot.suggestedPrompts || [] })
      return { buildId, proposal: snapshot.proposal, memoryState: snapshot.memoryState, learnedPrinciples: snapshot.learnedPrinciples || [], suggestedPrompts: snapshot.suggestedPrompts || [] }
    }
    if (snapshot.status === "paused") {
      const event = { type: "build_paused", buildId, error: snapshot.error || "The app build paused before it was ready.", recoverable: true }
      onEvent(event)
      throw new HostApiError(String(event.error), 422, event)
    }
    onEvent({ type: "build_stage", buildId, status: snapshot.status })
  }
  throw new DOMException("Build progress polling stopped.", "AbortError")
}

type BuildBlueprint = { name: string; summary: string; appIcon?: string; screens: { id: string; title: string; purpose: string }[] }

export function revisionFor(state: StoredAppState): string {
  const revisionId = state.document.branches[state.document.defaultBranch]
  if (!revisionId) throw new Error("The app has no active revision.")
  return revisionId
}

export function bindingsFor(state: StoredAppState, revisionId = revisionFor(state)): ActionBinding[] {
  return state.bindingsByRevision[revisionId] || []
}

export function entitiesFor(state: StoredAppState, revisionId = revisionFor(state)): EntityDefinition[] {
  return state.entitiesByRevision[revisionId] || []
}

export function createTaskMessage(role: TaskMessage["role"], content: string): TaskMessage {
  return { message_id: `msg_${crypto.randomUUID().replaceAll("-", "")}`, role, content }
}

export function isDestructiveSchemaChange(before: EntityDefinition[], after: EntityDefinition[]): boolean {
  return before.some((entity) => {
    const next = after.find((candidate) => candidate.name === entity.name)
    if (!next) return true
    const changedExisting = entity.fields.some((field) => {
      const candidate = next.fields.find((item) => item.name === field.name)
      return !candidate || ["type", "required", "options", "minimum", "maximum", "step"].some((key) =>
        JSON.stringify(field[key as keyof typeof field] ?? null) !== JSON.stringify(candidate[key as keyof typeof candidate] ?? null),
      )
    })
    const addedRequired = next.fields.some((field) => field.required && !entity.fields.some((candidate) => candidate.name === field.name))
    return changedExisting || addedRequired
  })
}

export function proposalState(state: StoredAppState, proposal: SurfaceProposal): StoredAppState {
  const proposedRevisionId = proposal.document.branches[proposal.document.defaultBranch]
  const proposed = proposal.document.revisions.find((revision) => revision.id === proposedRevisionId)
  if (!proposed) throw new Error("The proposed app has no active revision.")
  const capabilities = new ActionCapabilityRegistry()
  for (const binding of [...Object.values(state.bindingsByRevision).flat(), ...proposal.actionBindings]) capabilities.register(binding.event)
  const flow = new FlowRuntime(state.document, { validation: { actions: capabilities, requireRegisteredActions: true }, canExtend: () => true })
  const previousId = flow.currentRevision().id
  const revision = flow.applyPatch({
    summary: proposal.summary,
    upsertScreens: Object.values(proposed.screens),
    removeScreens: Object.keys(flow.currentRevision().screens).filter((id) => !proposed.screens[id]),
    routes: structuredClone(proposed.routes),
  })
  return {
    ...state,
    name: proposal.name,
    summary: proposal.summary,
    document: flow.snapshot(),
    bindingsByRevision: { ...state.bindingsByRevision, [revision.id]: structuredClone(proposal.actionBindings) },
    entitiesByRevision: { ...state.entitiesByRevision, [revision.id]: structuredClone(proposal.entities) },
    themesByRevision: { ...state.themesByRevision, [revision.id]: proposal.theme ?? state.themesByRevision?.[previousId] ?? 'midnight' },
  }
}

/** Convert browser form strings according to the declared app field type. */
export function normalizeGeneratedFieldValues(values: Record<string, unknown>, fields: Pick<EntityDefinition["fields"][number], "name" | "type">[]): Record<string, unknown> {
  const definitions = new Map(fields.map((field) => [field.name, field]))
  return Object.fromEntries(Object.entries(values).flatMap(([name, value]) => {
    const field = definitions.get(name)
    if (field?.type === "number" && typeof value === "string") {
      const text = value.trim()
      if (!text) return []
      const number = Number(text)
      return [[name, Number.isFinite(number) ? number : value]]
    }
    if (field?.type === "boolean" && value === "true") return [[name, true]]
    if (field?.type === "boolean" && value === "false") return [[name, false]]
    if (field?.type === "boolean" && typeof value === "string" && !value.trim()) return []
    return [[name, value]]
  }))
}
