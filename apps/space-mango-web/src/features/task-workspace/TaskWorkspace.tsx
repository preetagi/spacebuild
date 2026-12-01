import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { ArrowUp, ArrowUpRight, BookOpen, Copy, LoaderCircle, Plus, Save, Share2, Trash2, UserMinus, X } from "lucide-react"
import { ActionCapabilityRegistry, FlowRuntime, type InterfaceEvent } from "zero-dom-virtual-layout"
import { Button } from "@/components/ui/button"
import {
  bindingsFor,
  ACTIVE_APP_KEY,
  createTaskMessage,
  entitiesFor,
  hostRequest,
  generatedAppData,
  initialProposalState,
  isDestructiveSchemaChange,
  normalizeGeneratedFieldValues,
  proposalState,
  revisionFor,
  startAndWatchAppBuild,
  PENDING_APP_BUILD_KEY,
  HostApiError,
} from "./api"
import type { AppBuildEvent } from "./api"
import { FlowSurface } from "./FlowSurface"
import type { ActiveTaskApp, ActionBinding, AgentSuggestion, StoredAppState, SurfaceProposal, TaskMessage } from "./types"
import "./task-workspace.css"

type Props = {
  initialPrompt: string
  initialAppId?: string
  onHome: () => void
}

type AppResponse = { applet: StoredAppState }
type AppBuildSnapshot = {
  buildId: string
  prompt: string
  status: "building" | "repairing" | "needs_input" | "paused" | "ready"
  blueprint: BuildBlueprint | null
  completedScreenIds: string[]
  screenIndex: number
  proposal: SurfaceProposal | null
  error?: string | null
  plan?: string[]
  clarifyingQuestions?: string[]
  suggestedPrompts?: AgentSuggestion[]
  nebulaReply?: string | null
}
type ViewModelResponse = { viewModel?: Record<string, unknown> }
type MessagesResponse = { messages?: TaskMessage[] }
type CollaborationResponse = { role: "owner" | "view" | "contribute"; members: { id: string; name: string; email?: string; role: string }[]; invites?: { id: string; email?: string; role: string; expiresAt?: string }[] }
type ConfiguredProposalResponse = { proposal?: SurfaceProposal; error?: string; issues?: string[]; memoryState?: string; learnedPrinciples?: { statement: string }[]; handoff?: { status: string; acknowledgment?: string; reason?: string } }
type ContextGatewayStatus = { ready?: boolean }
type ContextEpisode = { episode_id: string; content: string; kind?: "project_principle" | "user_context"; created_at?: string | null }
type ContextEpisodeList = { episodes?: ContextEpisode[] }
type BuildBlueprint = { name: string; summary: string; appIcon?: string; screens: { id: string; title: string; purpose: string }[] }
type BuildWorkMetrics = { modelCalls: number; repairs: number; modelMs: number; tokens: number }
const EMPTY_BUILD_WORK: BuildWorkMetrics = { modelCalls: 0, repairs: 0, modelMs: 0, tokens: 0 }
function countBuildWork(current: BuildWorkMetrics, event: AppBuildEvent): BuildWorkMetrics {
  if (event.type === "repair_started") return { ...current, repairs: current.repairs + 1 }
  if (event.type !== "stage_metrics") return current
  const usage = isRecord(event.usage) ? event.usage : {}
  const promptTokens = typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : 0
  const completionTokens = typeof usage.completion_tokens === "number" ? usage.completion_tokens : 0
  const tokens = typeof usage.total_tokens === "number" ? usage.total_tokens : promptTokens + completionTokens
  return {
    ...current,
    modelCalls: current.modelCalls + 1,
    modelMs: current.modelMs + (typeof event.durationMs === "number" && Number.isFinite(event.durationMs) ? event.durationMs : 0),
    tokens: current.tokens + tokens,
  }
}
const RESOURCE_OPERATIONS = new Set(["list", "get", "create", "update", "archive", "report", "export"])

async function generatedAppViewModel(appId: string, state: StoredAppState, kind: ActiveTaskApp["kind"], options: { signal?: AbortSignal; confirmDestructive?: boolean; preferRegistered?: boolean } = {}): Promise<Record<string, unknown>> {
  const revisionId = revisionFor(state)
  const viewModel = await generatedAppData(appId, state, options)
  const externalEntities = new Set(bindingsFor(state, revisionId).filter((binding) => binding.operation.startsWith("google_") && binding.entity).map((binding) => binding.entity as string))
  if (externalEntities.size) {
    const endpoint = kind === "applet" ? "applets" : "sessions"
    const legacy = await hostRequest<ViewModelResponse>(`/${endpoint}/${encodeURIComponent(appId)}/data?revisionId=${encodeURIComponent(revisionId)}`, { signal: options.signal })
    for (const entity of externalEntities) if (Array.isArray(legacy.viewModel?.[entity])) viewModel[entity] = legacy.viewModel[entity]
  }
  return viewModel
}

export function TaskWorkspace({ initialPrompt, initialAppId, onHome }: Props) {
  const [activeApp, setActiveAppState] = useState<ActiveTaskApp | null>(null)
  const [messages, setMessagesState] = useState<TaskMessage[]>([])
  const [screenId, setScreenId] = useState("")
  const [panel, setPanel] = useState<"conversation" | "app">("app")
  const [prompt, setPrompt] = useState("")
  const [status, setStatus] = useState("Opening your workspace…")
  const [activityNotice, setActivityNotice] = useState("")
  const [busy, setBusyState] = useState(false)
  const [graphitiReady, setGraphitiReady] = useState(false)
  const [memoryBusyId, setMemoryBusyId] = useState<string | null>(null)
  const [contextPanelOpen, setContextPanelOpen] = useState(false)
  const [contextEpisodes, setContextEpisodes] = useState<ContextEpisode[]>([])
  const [contextLoading, setContextLoading] = useState(false)
  const [buildBlueprint, setBuildBlueprint] = useState<BuildBlueprint | null>(null)
  const [builtScreenIds, setBuiltScreenIds] = useState<string[]>([])
  const [buildingScreenIds, setBuildingScreenIds] = useState<string[]>([])
  const [buildWork, setBuildWork] = useState<BuildWorkMetrics>(EMPTY_BUILD_WORK)
  const [buildId, setBuildId] = useState<string | null>(null)
  const [canResumeBuild, setCanResumeBuild] = useState(false)
  const [clarificationPending, setClarificationPending] = useState(false)
  const [clarifyingQuestions, setClarifyingQuestions] = useState<string[]>([])
  const [agentSuggestions, setAgentSuggestions] = useState<AgentSuggestion[]>([])
  const [collaborationFor, setCollaborationFor] = useState<{ appId: string; value: CollaborationResponse } | null>(null)
  const [collaborationErrorFor, setCollaborationErrorFor] = useState<string | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  const [inviteEmail, setInviteEmail] = useState("")
  const [inviteRole, setInviteRole] = useState<"view" | "contribute">("contribute")
  const [inviteLink, setInviteLink] = useState("")
  const [shareBusy, setShareBusy] = useState(false)
  const collaborationAppId = activeApp?.kind === "applet" ? activeApp.id : null
  const collaboration = collaborationFor?.appId === collaborationAppId ? collaborationFor.value : null
  const collaborationError = collaborationErrorFor === collaborationAppId
  const readOnlyMember = collaboration?.role === "view"
  const activeRef = useRef<ActiveTaskApp | null>(null)
  const messagesRef = useRef<TaskMessage[]>([])
  const busyRef = useRef(false)
  const requestRef = useRef<AbortController | null>(null)
  const buildRequestRef = useRef<AbortController | null>(null)
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const taskGenerationRef = useRef(0)
  const buildIdRef = useRef<string | null>(null)
  const nebulaBuildRepliesRef = useRef(new Set<string>())

  useEffect(() => {
    if (!collaborationAppId) return
    const appId = collaborationAppId
    const controller = new AbortController()
    const refresh = () => void hostRequest<CollaborationResponse>(`/applets/${encodeURIComponent(appId)}/collaboration`, { signal: controller.signal })
      .then((value) => { setCollaborationFor({ appId, value }); setCollaborationErrorFor(null) })
      .catch(() => { if (!controller.signal.aborted) setCollaborationErrorFor(appId) })
    refresh()
    const timer = window.setInterval(refresh, 5000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [collaborationAppId])

  const setActiveApp = useCallback((next: ActiveTaskApp | null) => {
    activeRef.current = next
    setActiveAppState(next)
  }, [])
  const setMessages = useCallback((next: TaskMessage[] | ((current: TaskMessage[]) => TaskMessage[])) => {
    const value = typeof next === "function" ? next(messagesRef.current) : next
    messagesRef.current = value
    setMessagesState(value)
  }, [])
  const setBusy = useCallback((value: boolean) => {
    busyRef.current = value
    setBusyState(value)
  }, [])

  useEffect(() => {
    if (!collaborationAppId || (collaboration?.members.length || 0) < 2) return
    const timer = window.setInterval(() => {
      void hostRequest<MessagesResponse>(`/applets/${encodeURIComponent(collaborationAppId)}/messages`)
        .then((thread) => {
          if (activeRef.current?.id !== collaborationAppId) return
          setMessages((current) => {
            const merged = new Map(current.map((message) => [message.message_id, message]))
            for (const message of thread.messages || []) merged.set(message.message_id, { ...merged.get(message.message_id), ...message })
            const result = [...merged.values()]
            const order = new Map((thread.messages || []).map((message, index) => [message.message_id, index]))
            return result.sort((left, right) => {
              const leftIndex = order.get(left.message_id), rightIndex = order.get(right.message_id)
              if (leftIndex !== undefined && rightIndex !== undefined) return leftIndex - rightIndex
              if (leftIndex !== undefined) return -1
              if (rightIndex !== undefined) return 1
              return 0
            })
          })
        })
        .catch(() => {})
    }, 5000)
    return () => window.clearInterval(timer)
  }, [collaborationAppId, collaboration?.members.length, setMessages])

  useEffect(() => {
    const controller = new AbortController()
    requestRef.current = controller
    void hostRequest<ContextGatewayStatus>("/assistant/context/memory/status")
      .then((result) => setGraphitiReady(result.ready === true))
      .catch(() => setGraphitiReady(false))
    // StrictMode's first setup is cleaned up before this microtask. Avoid duplicate builds,
    // and preserve an activated app when development refresh reruns this effect.
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted) return
      if (activeRef.current) return
      const pendingBuildId = localStorage.getItem(PENDING_APP_BUILD_KEY)
      if (initialAppId) {
        const inviteToken = new URL(window.location.href).searchParams.get("invite")
        if (inviteToken) {
          setBusy(true)
          setStatus("Checking your task invitation…")
          try {
            await hostRequest(`/collaboration/invites/${encodeURIComponent(inviteToken)}/accept`, { method: "POST", body: {} })
            const url = new URL(window.location.href)
            url.searchParams.delete("invite")
            window.history.replaceState(null, "", url.pathname + url.search + url.hash)
          } catch (error) {
            setStatus(errorMessage(error))
            setBusy(false)
            return
          }
        }
        await openSavedApp(initialAppId)
      }
      else if (initialPrompt) await createApp(initialPrompt, controller.signal)
      else if (pendingBuildId) await restoreAppBuild(pendingBuildId, controller.signal)
      else if (!activeRef.current) {
        setStatus("")
        setBusy(false)
      }
    }).finally(() => {
      if (requestRef.current === controller) requestRef.current = null
    })
    return () => {
      taskGenerationRef.current += 1
      controller.abort()
      requestRef.current?.abort()
    }
    // The initial prompt is consumed once when this workspace is created.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function loadProjectPrinciples() {
    setContextLoading(true)
    try {
      const result = await hostRequest<ContextEpisodeList>("/assistant/context/memory/episodes?limit=50&kind=all")
      setContextEpisodes(result.episodes || [])
    } catch (error) {
      setStatus(errorMessage(error))
    } finally {
      setContextLoading(false)
    }
  }

  async function openProjectPrinciples() {
    if (contextPanelOpen) {
      setContextPanelOpen(false)
      return
    }
    setContextPanelOpen(true)
    await loadProjectPrinciples()
  }

  async function forgetContextEpisode(episodeId: string) {
    setMemoryBusyId(episodeId)
    try {
      await hostRequest(`/assistant/context/memory/episodes/${encodeURIComponent(episodeId)}`, { method: "DELETE" })
      setContextEpisodes((current) => current.filter((episode) => episode.episode_id !== episodeId))
      setStatus("Removed from what the agent carries forward.")
    } catch (error) {
      setStatus(errorMessage(error))
    } finally {
      setMemoryBusyId(null)
    }
  }

  function createRuntimeApp(id: string, kind: ActiveTaskApp["kind"], state: StoredAppState, viewModel: Record<string, unknown> = {}): ActiveTaskApp {
    const revisionId = revisionFor(state)
    const bindings = bindingsFor(state, revisionId)
    const entities = entitiesFor(state, revisionId)
    const capabilities = new ActionCapabilityRegistry()
    for (const binding of Object.values(state.bindingsByRevision).flat()) capabilities.register(binding.event)
    const flow = new FlowRuntime(state.document, { validation: { actions: capabilities, requireRegisteredActions: true } })
    return {
      id,
      kind,
      name: state.name,
      summary: state.summary,
      state,
      flow,
      revisionId,
      bindings,
      entities,
      viewModel,
      viewModelVersion: 1,
      selectedItems: {},
      searchFilters: {},
      pendingActions: {},
    }
  }

  function updateBuildPreview(proposal: SurfaceProposal, preferredScreenId?: string) {
    const id = buildIdRef.current
    if (!id) return
    const revisionId = proposal.document.branches[proposal.document.defaultBranch]
    if (!revisionId) return
    const state = initialProposalState(proposal)
    const previewViewModel: Record<string, unknown> = Object.fromEntries(proposal.entities.map((entity) => [entity.name, []]))
    const reservedViewModel = new Set(["actionError", "reportInfo", "reports", "selectedItem", "selectedItems"])
    const revision = proposal.document.revisions.find((item) => item.id === revisionId)
    for (const screen of Object.values(revision?.screens || {})) {
      for (const match of screen.intent.matchAll(/\bviewModel\.([a-z][a-z0-9_]*)/g)) {
        if (!reservedViewModel.has(match[1]) && !previewViewModel[match[1]]) previewViewModel[match[1]] = []
      }
    }
    const app = createRuntimeApp(id, "session", state, previewViewModel)
    setActiveApp(app)
    const screenIds = Object.keys(app.flow.currentRevision().screens)
    setScreenId(preferredScreenId && screenIds.includes(preferredScreenId) ? preferredScreenId : screenIds[0] || "")
  }

  function handleBuildProgress(event: AppBuildEvent) {
    if (event.type === "build" && !event.resumed && typeof event.buildId === "string" && !nebulaBuildRepliesRef.current.has(event.buildId)) {
      nebulaBuildRepliesRef.current.add(event.buildId)
      const generation = taskGenerationRef.current
      void hostRequest<{ reply?: string }>("/nebula/chat", {
        method: "POST",
        body: { buildId: event.buildId, message: `The user asked to build this app: ${messagesRef.current.find((message) => message.role === "user")?.content || "a new app"}. Acknowledge the request, briefly explain how you will help, and ask only for an essential missing detail. The app builder is already working in parallel.`, history: [] },
      }).then((result) => {
        if (generation !== taskGenerationRef.current || !result.reply?.trim()) return
        setMessages((current) => [...current, createTaskMessage("assistant", `Nebula: ${result.reply!.trim()}`)])
      }).catch((error) => {
        if (generation !== taskGenerationRef.current) return
        const detail = errorMessage(error)
        setMessages((current) => [...current, createTaskMessage("assistant", `Nebula couldn’t reply just now, but your app build is continuing. ${detail}`)])
      })
    }
    if (event.type === "stage_metrics" || event.type === "repair_started") setBuildWork((current) => countBuildWork(current, event))
    if (event.type === "build" && typeof event.buildId === "string") {
      buildIdRef.current = event.buildId
      setBuildId(event.buildId)
      localStorage.setItem(PENDING_APP_BUILD_KEY, event.buildId)
      setCanResumeBuild(false)
      const prior = Array.isArray(event.metrics) ? event.metrics.filter(isRecord).reduce<BuildWorkMetrics>((metrics, measurement) => countBuildWork(metrics, { ...measurement, type: "stage_metrics" }), EMPTY_BUILD_WORK) : EMPTY_BUILD_WORK
      setBuildWork({ ...prior, repairs: typeof event.repairs === "number" && Number.isFinite(event.repairs) ? event.repairs : 0 })
      setStatus("Laying out your app…")
      setBusy(false)
      return
    }
    if (event.type === "clarification_needed") {
      const plan = Array.isArray(event.plan) ? event.plan.filter((item): item is string => typeof item === "string") : []
      const questions = Array.isArray(event.questions) ? event.questions.filter((item): item is string => typeof item === "string") : []
      setClarifyingQuestions(questions)
      setAgentSuggestions(readAgentSuggestions(event.suggestions))
      setClarificationPending(true)
      setCanResumeBuild(false)
      setStatus("Plan ready. Answer the question below and I’ll update it before building.")
      const content = `Here’s my plan:\n${plan.map((item, index) => `${index + 1}. ${item}`).join("\n")}\n\nBefore I build, I need to know: ${questions.join(" ")}`
      setMessages((current) => [...current, createTaskMessage("assistant", content)])
    }
    if (event.type === "suggestions") setAgentSuggestions(readAgentSuggestions(event.suggestions))
    if (event.type === "blueprint" && isRecord(event.blueprint)) {
      setBuildBlueprint(event.blueprint as unknown as BuildBlueprint)
      setBuiltScreenIds([])
      setBuildingScreenIds([])
      setStatus("The app outline is ready. Building its screens…")
    }
    if (event.type === "contract_repaired" && isRecord(event.blueprint)) {
      setBuildBlueprint(event.blueprint as unknown as BuildBlueprint)
      setStatus("The app structure is fixed. Checking the existing screens…")
    }
    if (event.type === "contract_validated" && isRecord(event.blueprint)) {
      setBuildBlueprint(event.blueprint as unknown as BuildBlueprint)
      setBuiltScreenIds(Array.isArray(event.completedScreenIds) ? event.completedScreenIds.filter((id): id is string => typeof id === "string") : [])
      setBuildingScreenIds([])
      if (isRecord(event.proposal)) updateBuildPreview(event.proposal as unknown as SurfaceProposal)
      else {
        setActiveApp(null)
        setScreenId("")
      }
      setStatus("Building the next part of your app…")
    }
    if (event.type === "screen_started" && isRecord(event.screen)) {
      const id = typeof event.screen.id === "string" ? event.screen.id : null
      if (id) setBuildingScreenIds((current) => current.includes(id) ? current : [...current, id])
      setStatus("Building " + String(event.screen.title || "the next screen") + "…")
    }
    if ((event.type === "screen_ready" || event.type === "screen_repaired") && isRecord(event.screen)) {
      const screenId = typeof event.screen.id === "string" ? event.screen.id : null
      if (screenId) {
        setBuildingScreenIds((current) => current.filter((id) => id !== screenId))
        setScreenId(screenId)
      }
      if (Array.isArray(event.completedScreenIds)) setBuiltScreenIds(event.completedScreenIds.filter((id): id is string => typeof id === "string"))
      else if (screenId) setBuiltScreenIds((current) => current.includes(screenId) ? current : [...current, screenId])
      if (typeof event.screen.title === "string") setStatus((event.type === "screen_repaired" ? "Repaired " : "Added ") + event.screen.title + ".")
    }
    if (event.type === "link_check") setStatus("Checking the links between screens…")
    if (event.type === "repair_started") setStatus(event.contract ? "Repairing the app structure…" : event.screenId ? "Repairing a screen connection…" : "Repairing app navigation…")
    if (event.type === "routes_repaired") setStatus("App navigation repaired. Checking every link…")
    if (event.type === "proposal_ready" || event.type === "ready") {
      setStatus(event.type === "ready" ? "The app is ready. Preparing your workspace…" : "All screens are ready. Checking the app…")
    }
    if (event.type === "build_paused" || event.type === "build_error") {
      setCanResumeBuild(true)
      setActivityNotice("The app draft is saved. The build paused and can be continued.")
      if (typeof event.error === "string" && event.error.trim()) setStatus(event.error)
      if (typeof event.buildId === "string") {
        buildIdRef.current = event.buildId
        setBuildId(event.buildId)
        localStorage.setItem(PENDING_APP_BUILD_KEY, event.buildId)
      }
    }
    if (isRecord(event.proposal) && "document" in event.proposal && "actionBindings" in event.proposal) {
      const preferred = isRecord(event.screen) && typeof event.screen.id === "string" ? event.screen.id : undefined
      updateBuildPreview(event.proposal as unknown as SurfaceProposal, preferred)
    }
  }

  async function restoreAppBuild(id: string, signal?: AbortSignal) {
    setBusy(true)
    setPanel("conversation")
    setStatus("Picking up your app draft…")
    try {
      const snapshot = await hostRequest<AppBuildSnapshot>("/agent/builds/" + encodeURIComponent(id), { signal })
      buildIdRef.current = snapshot.buildId
      setBuildId(snapshot.buildId)
      setBuildBlueprint(snapshot.blueprint)
      setClarifyingQuestions(snapshot.clarifyingQuestions || [])
      setAgentSuggestions(snapshot.suggestedPrompts || [])
      if (snapshot.status === "needs_input" && snapshot.clarifyingQuestions?.length) {
        setClarificationPending(true)
        setCanResumeBuild(false)
        const content = `Here’s my plan:\n${(snapshot.plan || []).map((item, index) => `${index + 1}. ${item}`).join("\n")}\n\nBefore I build, I need to know: ${(snapshot.clarifyingQuestions || []).join(" ")}`
        setMessages([createTaskMessage("user", snapshot.prompt), ...(snapshot.nebulaReply ? [createTaskMessage("assistant", `Nebula: ${snapshot.nebulaReply}`)] : []), createTaskMessage("assistant", content)])
        setBusy(false)
        setStatus("Plan ready. Answer the question below and I’ll update it before building.")
        return
      }
      setBuiltScreenIds(snapshot.completedScreenIds || [])
      setCanResumeBuild(false)
      localStorage.setItem(PENDING_APP_BUILD_KEY, snapshot.buildId)
      setMessages([createTaskMessage("user", snapshot.prompt), ...(snapshot.nebulaReply ? [createTaskMessage("assistant", `Nebula: ${snapshot.nebulaReply}`)] : [])])
      if (snapshot.proposal) updateBuildPreview(snapshot.proposal, snapshot.blueprint?.screens[snapshot.screenIndex]?.id)
      if (snapshot.status === "paused") {
        setCanResumeBuild(true)
        const detail = snapshot.error || "The app build paused before it was ready."
        setStatus(detail)
        setActivityNotice("The app draft is saved. Continue the build when you’re ready.")
        setBusy(false)
        return
      }
      await createApp(snapshot.prompt, signal, snapshot.buildId)
    } catch (error) {
      if (isAbortError(error)) return
      if (error instanceof HostApiError && error.status === 404) {
        localStorage.removeItem(PENDING_APP_BUILD_KEY)
        buildIdRef.current = null
        setBuildId(null)
      }
      setCanResumeBuild(!!buildIdRef.current)
      setStatus(errorMessage(error))
      setBusy(false)
    }
  }

  async function createApp(taskPrompt: string, signal?: AbortSignal, resumeBuildId?: string, acknowledgment?: string) {
    const text = taskPrompt.trim()
    if (!text) return
    const controller = signal ? null : new AbortController()
    const requestSignal = signal || controller?.signal
    if (controller) {
      requestRef.current = controller
      buildRequestRef.current = controller
    }
    const generation = ++taskGenerationRef.current
    setPanel("conversation")
    const userMessage = createTaskMessage("user", text)
    if (!resumeBuildId) setMessages([userMessage])
    setActivityNotice(acknowledgment || (resumeBuildId ? "Continuing your app draft…" : "Got it. I’m planning the app now."))
    if (!resumeBuildId) {
      buildIdRef.current = null
      setBuildId(null)
      setBuildBlueprint(null)
      setClarifyingQuestions([])
      setClarificationPending(false)
      setAgentSuggestions([])
      setBuiltScreenIds([])
      setBuildingScreenIds([])
      setBuildWork(EMPTY_BUILD_WORK)
      setCanResumeBuild(false)
      setActiveApp(null)
      setScreenId("")
    }
    setBusy(true)
    setStatus(resumeBuildId ? "Continuing your app draft…" : "Planning your app…")
    let durableCreated = false
    let durableMessages: TaskMessage[] = []
    try {
      const result = await startAndWatchAppBuild(text, handleBuildProgress, { buildId: resumeBuildId, signal: requestSignal })
      setGraphitiReady(result.memoryState === "ready")
      if (contextPanelOpen && result.learnedPrinciples?.length) await loadProjectPrinciples()
      if (generation !== taskGenerationRef.current) return
      if (!result.proposal) throw new Error("The app proposal could not be created.")
      const id = result.buildId.replace(/^build_/, "session_")
      const learned = result.learnedPrinciples?.[0]?.statement
      const learningNotice = learned ? ` I’ll carry this principle forward: ${learned}` : result.memoryState === "unavailable" ? " I couldn’t update your saved guidance just now, but I’ll still make the app." : ""
      const assistantMessage = createTaskMessage("assistant", `${result.proposal.name} is ready. ${result.proposal.summary}${learningNotice}`)
      const conversation = [...messagesRef.current, assistantMessage].slice(-10)
      const url = new URL(window.location.href)
      url.searchParams.set("app", id)
      window.history.replaceState(null, "", url.pathname + url.search + url.hash)
      localStorage.setItem(ACTIVE_APP_KEY, id)
      const created = await hostRequest<{ id: string; state: StoredAppState; reused?: boolean }>("/apps", {
        method: "POST",
        body: { id, proposal: result.proposal, messages: conversation, suggestedPrompts: result.suggestedPrompts },
        signal: requestSignal,
      })
      durableCreated = true
      const state = created.state
      setAgentSuggestions(state.suggestedPrompts || result.suggestedPrompts || [])
      localStorage.removeItem(PENDING_APP_BUILD_KEY)
      const thread = created.reused
        ? await hostRequest<MessagesResponse>(`/applets/${encodeURIComponent(id)}/messages`, { signal: requestSignal }).catch(() => ({ messages: [] }))
        : null
      const initialMessages = thread?.messages?.length ? thread.messages : conversation
      durableMessages = initialMessages
      const viewModel = await generatedAppViewModel(id, state, "applet", { signal: requestSignal })
      if (generation !== taskGenerationRef.current) return
      const app = createRuntimeApp(id, "applet", state, viewModel)
      // The durable create already wrote the initial exchange. Keep the same IDs and content locally.
      buildIdRef.current = null
      setBuildId(null)
      setBuildBlueprint(null)
      setBuiltScreenIds([])
      setBuildingScreenIds([])
      setBuildWork(EMPTY_BUILD_WORK)
      setCanResumeBuild(false)
      setMessages(initialMessages)
      setActiveApp(app)
      setScreenId(Object.keys(app.flow.currentRevision().screens)[0] || "")
      setPanel("app")
      setStatus("Your app is ready and saved. Use the command bar to change it.")
    } catch (error) {
      if (generation !== taskGenerationRef.current) return
      if (isAbortError(error)) {
        if (durableCreated) {
          setActiveApp(null)
          setMessages(durableMessages)
          setStatus("Your app and conversation are saved. Reopen this app to retry connecting its data.")
          return
        }
        setCanResumeBuild(!!buildIdRef.current)
        setStatus(buildIdRef.current ? "Your draft is saved. Continue building when you’re ready." : "The app build stopped.")
        return
      }
      const recoverable = error instanceof HostApiError && (error.payload.recoverable === true || typeof error.payload.buildId === "string")
      if (recoverable && typeof error.payload.buildId === "string") {
        buildIdRef.current = error.payload.buildId
        setBuildId(error.payload.buildId)
        localStorage.setItem(PENDING_APP_BUILD_KEY, error.payload.buildId)
      }
      setCanResumeBuild(recoverable || !!buildIdRef.current)
      if (durableCreated) {
        setActiveApp(null)
        setMessages(durableMessages)
        setStatus(`Your app and conversation are saved. Reopen this app to retry connecting its data. ${errorMessage(error)}`)
      } else setStatus(errorMessage(error))
    } finally {
      if (generation === taskGenerationRef.current) setBusy(false)
      if (controller && requestRef.current === controller) requestRef.current = null
      if (controller && buildRequestRef.current === controller) buildRequestRef.current = null
    }
  }

  async function chatDuringBuild(text: string) {
    const userMessage = createTaskMessage("user", text)
    const prior = messagesRef.current
    setMessages([...prior, userMessage])
    setActivityNotice("I’m still building your app. You can keep discussing what you need.")
    setBusy(true)
    setStatus("Replying while your app is being built…")
    try {
      const response = await hostRequest<{ reply: string }>("/agent/chat", {
        method: "POST",
        body: { appPrompt: prior.find((message) => message.role === "user")?.content || "", messages: prior.slice(-10), prompt: text },
      })
      setMessages((current) => [...current, createTaskMessage("assistant", response.reply)])
      setStatus("Your app is still building. You can keep chatting or review its progress.")
    } catch (error) {
      setStatus(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  async function continueAppBuild() {
    const id = buildIdRef.current
    if (!id) return
    try {
      const snapshot = await hostRequest<AppBuildSnapshot>("/agent/builds/" + encodeURIComponent(id))
      await createApp(snapshot.prompt, undefined, id)
    } catch (error) {
      setStatus(errorMessage(error))
      setCanResumeBuild(true)
    }
  }

  async function answerBuildClarification(text: string) {
    const id = buildIdRef.current
    if (!id) return
    const answer = createTaskMessage("user", text)
    setMessages((current) => [...current, answer])
    setClarificationPending(false)
    setBusy(true)
    setStatus("Updating the plan with your answer…")
    try {
      const updated = await hostRequest<{ prompt: string }>(`/agent/builds/${encodeURIComponent(id)}/answer`, { method: "POST", body: { answer: text } })
      setClarifyingQuestions([])
      await createApp(updated.prompt, undefined, id, "Thanks. I’ve added that to the plan and am building the app now.")
    } catch (error) {
      setClarificationPending(true)
      setBusy(false)
      setStatus(errorMessage(error))
    }
  }

  async function refineApp(taskPrompt: string) {
    const owner = activeRef.current
    if (!owner) return createApp(taskPrompt)
    const revision = owner.flow.currentRevision()
    const generation = ++taskGenerationRef.current
    const controller = new AbortController()
    requestRef.current = controller
    const userMessage = createTaskMessage("user", taskPrompt)
    setActivityNotice("Got it. I’m checking the request and updating your app.")
    setBusy(true)
    setStatus("Updating your app…")
    try {
      let postedToSharedChat = false
      if (owner.kind === "applet" && (collaborationFor?.appId === owner.id) && collaborationFor.value.members.length > 1) {
        try {
          const posted = await hostRequest<{ message?: TaskMessage }>(`/applets/${encodeURIComponent(owner.id)}/messages`, {
            method: "POST", signal: controller.signal,
            body: { message_id: userMessage.message_id, content: userMessage.content },
          })
          const chatMessage = posted.message || userMessage
          setMessages((current) => current.some((message) => message.message_id === chatMessage.message_id) ? current : [...current, chatMessage])
          postedToSharedChat = true
        } catch (chatError) {
          if (isAbortError(chatError)) throw chatError
          // The app update can still be saved; its ordinary message history is the fallback.
        }
      }
      const result = await hostRequest<ConfiguredProposalResponse>("/agent/propose", {
        method: "POST",
        signal: controller.signal,
        body: {
          generationFormat: "surface",
          prompt: taskPrompt,
          connector: "openrouter",
          recentUserMessages: messagesRef.current.filter((message) => message.role === "user").slice(-6).map((message) => message.content),
          current: {
            ownerId: owner.id,
            ownerKind: owner.kind,
            flowId: owner.state.document.id,
            baseRevisionId: revision.id,
            theme: owner.state.themesByRevision?.[revision.id] ?? 'midnight',
            activeScreenId: screenId,
          },
        },
      })
      setActivityNotice(result.handoff?.acknowledgment || "I’ve checked the request and am applying the change.")
      setGraphitiReady(result.memoryState === "ready")
      if (contextPanelOpen && result.learnedPrinciples?.length) await loadProjectPrinciples()
      if (owner !== activeRef.current || generation !== taskGenerationRef.current) return
      if (!result.proposal) throw new Error(result.error || result.issues?.join(" ") || "The app update could not be created.")
      const destructive = isDestructiveSchemaChange(owner.entities, result.proposal.entities)
      if (destructive && !window.confirm("This change removes or changes app data fields. A recovery snapshot will be saved before records change. Continue?")) {
        setStatus("Your app and records are unchanged.")
        return
      }
      const nextState = proposalState(owner.state, result.proposal)
      nextState.suggestedPrompts = []
      setAgentSuggestions([])
      const learned = result.learnedPrinciples?.[0]?.statement
      const learningNotice = learned ? ` I’ll carry this principle forward: ${learned}` : result.memoryState === "unavailable" ? " I couldn’t update your saved guidance just now, but your app is still updated." : ""
      const assistantMessage = createTaskMessage("assistant", `Updated ${result.proposal.name}. ${result.proposal.summary}${learningNotice}`)
      const path = owner.kind === "applet" ? `/applets/${encodeURIComponent(owner.id)}` : `/sessions/${encodeURIComponent(owner.id)}`
      await hostRequest(path, {
        method: "PUT",
        signal: controller.signal,
        body: { state: nextState, expectedBaseRevisionId: revision.id, confirmDestructive: destructive, ...(owner.kind === "applet" ? { messages: [userMessage, assistantMessage] } : {}) },
      })
      let viewModel: Record<string, unknown>
      try {
        viewModel = await generatedAppViewModel(owner.id, nextState, owner.kind, { signal: controller.signal, confirmDestructive: destructive })
      } catch (syncError) {
        const path = owner.kind === "applet" ? `/applets/${encodeURIComponent(owner.id)}` : `/sessions/${encodeURIComponent(owner.id)}`
        try {
          await hostRequest(path, { method: "PUT", body: { state: owner.state, expectedBaseRevisionId: revisionFor(nextState), confirmDestructive: true } })
          await generatedAppViewModel(owner.id, owner.state, owner.kind, { confirmDestructive: true }).catch(() => {})
        } catch {
          throw new Error(`The app data store did not accept this revision. Your previous app is still open; save the change again when storage is available. ${errorMessage(syncError)}`)
        }
        throw syncError
      }
      if (owner !== activeRef.current || generation !== taskGenerationRef.current) return
      const updated = createRuntimeApp(owner.id, owner.kind, nextState, viewModel)
      const nextMessages = [...messagesRef.current.filter((message) => message.message_id !== userMessage.message_id), ...(postedToSharedChat ? [] : [userMessage]), assistantMessage]
      setMessages(nextMessages)
      setActiveApp({ ...updated, selectedItems: owner.selectedItems, searchFilters: {}, pendingActions: owner.pendingActions })
      setScreenId(updated.flow.currentRevision().screens[screenId] ? screenId : Object.keys(updated.flow.currentRevision().screens)[0] || "")
      setStatus("App updated. Existing records were kept.")
    } catch (error) {
      if (generation !== taskGenerationRef.current || isAbortError(error)) return
      if (error instanceof HostApiError && error.payload.code === "APP_REVISION_CONFLICT" && owner.kind === "applet") {
        setActivityNotice("Another collaborator updated this app first. I’ve loaded the latest version; review it and resend your change.")
        await openSavedApp(owner.id)
        setStatus("The app changed while your request was running. Your change was not applied.")
        return
      }
      if (error instanceof HostApiError && error.payload.code === "INSTRUCTION_HANDOFF" && isRecord(error.payload.handoff)) {
        const handoff = error.payload.handoff
        const reason = typeof handoff.reason === "string" ? handoff.reason : errorMessage(error)
        if (handoff.status === "handoff") {
          const acknowledgment = typeof handoff.acknowledgment === "string" ? handoff.acknowledgment : "I’ll keep this app and start a separate app for your new request."
          setActivityNotice(acknowledgment)
          await createApp(taskPrompt, undefined, undefined, acknowledgment)
          return
        }
        setActivityNotice(reason)
        setStatus(reason)
        return
      }
      setStatus(errorMessage(error))
    } finally {
      if (generation === taskGenerationRef.current) setBusy(false)
      if (requestRef.current === controller) requestRef.current = null
    }
  }

  async function openSavedApp(id: string) {
    if (!id) return
    const current = activeRef.current
    if (current?.kind === "session") {
      const hasData = current.entities.some((entity) => Array.isArray(current.viewModel[entity.name]) && (current.viewModel[entity.name] as unknown[]).length > 0)
      if ((messagesRef.current.length || hasData) && !window.confirm("Leave this temporary app and conversation? Save the app first if you want to keep them.")) return
      await hostRequest(`/sessions/${encodeURIComponent(current.id)}`, { method: "DELETE" }).catch(() => {})
      clearReadyDraftRecovery()
    }
    setBusy(true)
    setStatus("Opening your saved app…")
    try {
      const result = await hostRequest<AppResponse>(`/applets/${encodeURIComponent(id)}`)
      const state = result.applet
      setAgentSuggestions(state.suggestedPrompts || [])
      const [viewModel, thread] = await Promise.all([
        generatedAppViewModel(id, state, "applet", { preferRegistered: true }),
        hostRequest<MessagesResponse>(`/applets/${encodeURIComponent(id)}/messages`).catch(() => ({ messages: [] })),
      ])
      const app = createRuntimeApp(id, "applet", state, viewModel)
      localStorage.setItem(ACTIVE_APP_KEY, id)
      setActiveApp(app)
      setScreenId(Object.keys(app.flow.currentRevision().screens)[0] || "")
      setMessages(thread.messages || [])
      setPanel("app")
      setStatus("Saved app opened.")
    } catch (error) {
      setStatus(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  async function saveCurrentApp() {
    const owner = activeRef.current
    if (!owner || owner.kind !== "session") return
    setBusy(true)
    setStatus("Saving your app on this device…")
    try {
      const result = await hostRequest<AppResponse>(`/sessions/${encodeURIComponent(owner.id)}/pin`, {
        method: "POST",
        body: { messages: messagesRef.current },
      })
      await generatedAppViewModel(owner.id, result.applet, "applet")
      const saved = createRuntimeApp(owner.id, "applet", result.applet, owner.viewModel)
      setActiveApp({ ...saved, selectedItems: owner.selectedItems, searchFilters: owner.searchFilters, pendingActions: owner.pendingActions })
      setStatus("Saved on this device.")
      clearReadyDraftRecovery()
    } catch (error) {
      setStatus(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  async function deleteSavedApp() {
    const owner = activeRef.current
    if (!owner || owner.kind !== "applet") return
    if (!window.confirm(`Delete ${owner.name}, its records, and its task conversation from this device? This cannot be undone.`)) return
    setBusy(true)
    try {
      await hostRequest(`/assistant/generated-apps/${encodeURIComponent(owner.id)}`, { method: "DELETE" })
      await hostRequest(`/applets/${encodeURIComponent(owner.id)}`, { method: "DELETE" })
      if (localStorage.getItem(ACTIVE_APP_KEY) === owner.id) localStorage.removeItem(ACTIVE_APP_KEY)
      const url = new URL(window.location.href)
      if (url.searchParams.get("app") === owner.id) {
        url.searchParams.delete("app")
        window.history.replaceState(null, "", url.pathname + url.search + url.hash)
      }
      setActiveApp(null)
      setMessages([])
      setScreenId("")
      setStatus("Saved app, records, and conversation deleted from this device.")
      onHome()
    } catch (error) {
      setStatus(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  async function inviteCollaborator(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const owner = activeRef.current
    if (!owner || owner.kind !== "applet" || !inviteEmail.trim()) return
    setShareBusy(true)
    try {
      const result = await hostRequest<{ invite: { inviteLink: string } }>(`/applets/${encodeURIComponent(owner.id)}/invites`, {
        method: "POST", body: { email: inviteEmail.trim(), role: inviteRole },
      })
      const link = new URL(result.invite.inviteLink, window.location.origin).toString()
      setInviteLink(link)
      await navigator.clipboard.writeText(link).catch(() => {})
      setInviteEmail("")
      setStatus("Invite link copied. No email was sent.")
      const latest = await hostRequest<CollaborationResponse>(`/applets/${encodeURIComponent(owner.id)}/collaboration`)
      setCollaborationFor({ appId: owner.id, value: latest })
    } catch (error) { setStatus(errorMessage(error)) }
    finally { setShareBusy(false) }
  }

  async function copyAppConfiguration() {
    const owner = activeRef.current
    if (!owner || owner.kind !== "applet") return
    setShareBusy(true)
    try {
      const result = await hostRequest<{ appletId: string; name: string }>(`/applets/${encodeURIComponent(owner.id)}/copy`, { method: "POST", body: {} })
      await openSavedApp(result.appletId)
      setStatus(`Copied “${result.name}” as a new app. Configuration only; no records, messages, or shared access were copied.`)
    } catch (error) { setStatus(errorMessage(error)) }
    finally { setShareBusy(false) }
  }

  async function removeCollaborator(kind: "invites" | "members", itemId: string) {
    const owner = activeRef.current
    if (!owner || owner.kind !== "applet" || collaboration?.role !== "owner") return
    setShareBusy(true)
    try {
      await hostRequest(`/applets/${encodeURIComponent(owner.id)}/${kind}/${encodeURIComponent(itemId)}`, { method: "DELETE" })
      const value = await hostRequest<CollaborationResponse>(`/applets/${encodeURIComponent(owner.id)}/collaboration`)
      setCollaborationFor({ appId: owner.id, value })
      setStatus(kind === "invites" ? "Invite link revoked." : "Member removed from this task.")
    } catch (error) { setStatus(errorMessage(error)) }
    finally { setShareBusy(false) }
  }

  async function startNewTask() {
    const owner = activeRef.current
    if (buildIdRef.current) {
      if (!window.confirm("Discard this unfinished app draft?")) return
      requestRef.current?.abort()
      await hostRequest("/agent/builds/" + encodeURIComponent(buildIdRef.current), { method: "DELETE" }).catch(() => {})
      localStorage.removeItem(PENDING_APP_BUILD_KEY)
      buildIdRef.current = null
      setBuildId(null)
      setBuildBlueprint(null)
      setBuiltScreenIds([])
      setBuildingScreenIds([])
      setBuildWork(EMPTY_BUILD_WORK)
      setCanResumeBuild(false)
      taskGenerationRef.current += 1
      setActiveApp(null)
      setMessages([])
      setScreenId("")
      onHome()
      return
    }
    if (owner?.kind === "session") {
      const hasData = owner.entities.some((entity) => Array.isArray(owner.viewModel[entity.name]) && (owner.viewModel[entity.name] as unknown[]).length > 0)
      if ((messagesRef.current.length || hasData) && !window.confirm("Leave this temporary app and conversation? Save the app first if you want to keep them.")) return
      try {
        await hostRequest(`/assistant/generated-apps/${encodeURIComponent(owner.id)}`, { method: "DELETE" }).catch((error) => {
          if (!(error instanceof HostApiError) || error.status !== 404) throw error
        })
      } catch (error) { setStatus(errorMessage(error)); return }
      await hostRequest(`/sessions/${encodeURIComponent(owner.id)}`, { method: "DELETE" }).catch(() => {})
      clearReadyDraftRecovery()
    }
    if (owner?.kind === "applet" && localStorage.getItem(ACTIVE_APP_KEY) === owner.id) localStorage.removeItem(ACTIVE_APP_KEY)
    const activeUrl = new URL(window.location.href)
    if (owner?.kind === "applet" && activeUrl.searchParams.get("app") === owner.id) {
      activeUrl.searchParams.delete("app")
      window.history.replaceState(null, "", activeUrl.pathname + activeUrl.search + activeUrl.hash)
    }
    requestRef.current?.abort()
    taskGenerationRef.current += 1
    setActiveApp(null)
    setMessages([])
    setScreenId("")
    onHome()
  }

  async function handleAppEvent(event: InterfaceEvent) {
    const owner = activeRef.current
    if (!owner) return
    if (buildIdRef.current && busyRef.current) {
      setStatus("This screen is still being built.")
      return
    }
    if (event.kind === "selection") {
      const collection = String(event.payload?.collectionKey || "").replace(/^viewModel\./, "")
      if (!owner.entities.some((entity) => entity.name === collection)) return
      const selected = isRecord(event.value) ? event.value : null
      setActiveApp({ ...owner, selectedItems: { ...owner.selectedItems, [collection]: selected }, viewModelVersion: owner.viewModelVersion + 1 })
      return
    }
    if (event.kind === "input") {
      const collection = String(event.payload?.dataKey || "").replace(/^viewModel\./, "").split(".")[0]
      if (event.fieldKey !== "_query" || !owner.entities.some((entity) => entity.name === collection)) return
      const key = `${event.screenId}:${collection}`
      setActiveApp({
        ...owner,
        searchFilters: {
          ...owner.searchFilters,
          [key]: { screenId: event.screenId, collection, query: String(event.value ?? ""), fields: Array.isArray(event.payload?.filterFields) ? event.payload.filterFields.map(String) : [] },
        },
        viewModelVersion: owner.viewModelVersion + 1,
      })
      return
    }
    if (event.kind !== "action" && event.kind !== "submit") return
    const binding = owner.bindings.find((candidate) => candidate.event === event.name)
    if (!binding) {
      setStatus("This app action is not in its saved contract.")
      return
    }
    if ((event.revisionId || owner.flow.currentRevision().id) !== owner.flow.currentRevision().id) {
      setStatus("This action came from an older app screen and was ignored.")
      return
    }
    if (binding.operation === "none") {
      const route = owner.flow.resolve({ name: event.name, screenId: event.screenId, componentId: event.componentId })
      if (route.status === "routed") setScreenId(route.screen.id)
      return
    }
    if (busyRef.current) return
    const values = actionValues(binding, event.values || {}, owner)
    const selected = binding.entity ? owner.selectedItems[binding.entity] : null
    if (["get", "update", "archive", "google_tasks.complete"].includes(binding.operation)) {
      const idField = binding.idField || "id"
      const selectedId = selected?.[idField] ?? selected?.id
      if (!values[idField] && selectedId) values[idField] = selectedId
      if (selected && ["update", "archive"].includes(binding.operation) && selected[idField] === values[idField] && Number.isSafeInteger(selected.version)) values.expectedVersion = selected.version
    }
    const requestKey = `${owner.revisionId}:${event.screenId}:${event.componentId || ""}:${event.name}`
    const fingerprint = JSON.stringify(values)
    const pending = owner.pendingActions[requestKey]
    if (pending && pending.fingerprint !== fingerprint) {
      setStatus("The last save outcome is uncertain. Retry the same action and values before starting another write.")
      return
    }
    const invocationId = pending?.invocationId || `invoke_${crypto.randomUUID().replaceAll("-", "")}`
    const pendingActions = { ...owner.pendingActions, [requestKey]: { invocationId, fingerprint } }
    const currentWithPending = { ...owner, pendingActions }
    setActiveApp(currentWithPending)
    setBusy(true)
    setStatus("Saving your change…")
    try {
      const response = await hostRequest<{
        result?: unknown
        viewModel?: Record<string, unknown>
        replayed?: boolean
      }>(RESOURCE_OPERATIONS.has(binding.operation)
        ? `/assistant/generated-apps/${encodeURIComponent(owner.id)}/action`
        : `/${owner.kind === "applet" ? "applets" : "sessions"}/${encodeURIComponent(owner.id)}/action`, {
        method: "POST",
        body: {
          event: event.name,
          values,
          ...(RESOURCE_OPERATIONS.has(binding.operation)
            ? { revision_id: owner.revisionId, invocation_id: invocationId }
            : { revisionId: owner.revisionId, screenId: event.screenId, componentId: event.componentId || "", invocationId }),
        },
      })
      if (activeRef.current?.id !== owner.id) return
      const nextPending = { ...pendingActions }
      delete nextPending[requestKey]
      let nextViewModel = response.viewModel || owner.viewModel
      if (["list", "google_calendar.list", "google_tasks.list"].includes(binding.operation) && Array.isArray(response.result) && binding.entity) {
        nextViewModel = { ...nextViewModel, [binding.entity]: response.result }
      }
      let selectedItems = owner.selectedItems
      if (["get", "create", "update", "google_calendar.create", "google_tasks.get", "google_tasks.complete"].includes(binding.operation)
        && isRecord(response.result) && binding.entity) {
        selectedItems = { ...selectedItems, [binding.entity]: response.result }
      }
      if (binding.operation === "archive" && binding.entity) selectedItems = { ...selectedItems, [binding.entity]: null }
      const nextApp = { ...owner, viewModel: nextViewModel, selectedItems, pendingActions: nextPending, viewModelVersion: owner.viewModelVersion + 1 }
      setActiveApp(nextApp)
      const route = owner.flow.resolve({ name: `${event.name}.succeeded`, screenId: event.screenId, componentId: event.componentId })
      if (route.status === "routed") setScreenId(route.screen.id)
      setStatus(response.replayed ? "The saved action was confirmed without a duplicate write." : `${binding.operation} completed.`)
      if (binding.operation === "export" && isRecord(response.result) && typeof response.result.csv === "string") downloadCsv(response.result.csv, typeof response.result.filename === "string" ? response.result.filename : `${binding.entity || "records"}.csv`)
    } catch (error) {
      const safeToClear = error instanceof HostApiError && error.status < 500 && !error.payload.outcomeUnknown
      const receipt = error instanceof HostApiError && isRecord(error.payload.receipt) ? error.payload.receipt : null
      if (safeToClear || receipt?.status === "failed") {
        const nextPending = { ...pendingActions }
        delete nextPending[requestKey]
        setActiveApp({ ...owner, pendingActions: nextPending, viewModelVersion: owner.viewModelVersion + 1 })
      } else {
        setActiveApp({ ...owner, viewModel: { ...owner.viewModel, actionError: errorMessage(error) }, viewModelVersion: owner.viewModelVersion + 1 })
      }
      setStatus(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  async function submitPrompt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = prompt.trim()
    if (!value || busyRef.current) return
    setPrompt("")
    if (promptRef.current) promptRef.current.style.height = "auto"
    if (buildIdRef.current && clarificationPending && !activeRef.current) await answerBuildClarification(value)
    else if (buildIdRef.current && !activeRef.current) await chatDuringBuild(value)
    else if (activeRef.current) await refineApp(value)
    else await createApp(value)
  }

  function chooseSuggestion(suggestion: AgentSuggestion) {
    setAgentSuggestions([])
    setPrompt("")
    if (promptRef.current) promptRef.current.style.height = "auto"
    void refineApp(suggestion.prompt)
  }

  function handlePromptKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }

  return (
    <div className="task-workspace">
      <header className="task-toolbar">
        <div className="task-brand">
          {activeApp?.state.appIcon && <img className="task-app-icon" src={`/assets/app-icons/${encodeURIComponent(activeApp.state.appIcon)}.svg`} alt="" aria-hidden="true" />}
          <div className="task-heading">
            <h1>{activeApp?.name ? activeApp.name.includes("_") ? activeApp.name.replace(/_/g, " ").replace(/\b\w/g, (character) => character.toUpperCase()) : activeApp.name : "Your task"}</h1>
            {activeApp?.summary && <p>{activeApp.summary}</p>}
          </div>
        </div>
        <div className="task-toolbar-actions">
          {activeApp?.kind === "applet" && (
            <>
              <Button variant="ghost" className="task-toolbar-button" onClick={() => setShareOpen((open) => !open)} disabled={busy || shareBusy} aria-expanded={shareOpen}>
                <Share2 aria-hidden="true" /><span>Share</span>
              </Button>
              <Button variant="ghost" className="task-toolbar-button" onClick={() => void copyAppConfiguration()} disabled={busy || shareBusy} title="Copy app configuration only">
                <Copy aria-hidden="true" /><span>Copy app</span>
              </Button>
            </>
          )}
          {graphitiReady && (
            <Button variant="ghost" className="task-toolbar-button" onClick={() => void openProjectPrinciples()} disabled={busy} aria-expanded={contextPanelOpen}>
              <BookOpen aria-hidden="true" /><span>Project principles</span>
            </Button>
          )}
          {activeApp?.kind === "session" && !buildId && (
            <Button variant="ghost" className="task-toolbar-button" onClick={() => void saveCurrentApp()} disabled={busy}>
              <Save aria-hidden="true" /><span>Save</span>
            </Button>
          )}
          {activeApp?.kind === "applet" && (
            <Button variant="ghost" className="task-icon-button" onClick={() => void deleteSavedApp()} disabled={busy} aria-label="Delete saved app" title="Delete saved app">
              <Trash2 aria-hidden="true" />
            </Button>
          )}
          {shareOpen && activeApp?.kind === "applet" && (
            <section className="share-panel" role="dialog" aria-label="Share this task">
              <header><div><h2>Share this task</h2><p>Members can see this task’s conversation and app.</p></div><Button variant="ghost" size="icon" aria-label="Close sharing panel" onClick={() => setShareOpen(false)}><X aria-hidden="true" /></Button></header>
              <ul className="share-members" aria-label="Task members">
                {(collaboration?.members || []).map((member) => <li key={member.id}>
                  <span className="share-member-name">{member.name || member.email || "Member"}<small>{member.role === "owner" ? "Owner" : member.role === "view" ? "Can view" : "Can contribute"}</small></span>
                  {collaboration?.role === "owner" && member.role !== "owner" && <Button type="button" variant="ghost" size="icon" disabled={shareBusy} aria-label={`Remove ${member.name || member.email || "member"}`} title="Remove member" onClick={() => void removeCollaborator("members", member.id)}><UserMinus aria-hidden="true" /></Button>}
                </li>)}
                {!collaboration && <li className="share-loading">{collaborationError ? "Sharing is unavailable for this app." : "Loading members…"}</li>}
              </ul>
              {collaboration?.role === "owner" && !!collaboration.invites?.length && <section className="share-pending-invites" aria-label="Pending invitations">
                <h3>Pending invites</h3>
                <ul>{collaboration.invites.map((invite) => <li key={invite.id}>
                  <span>{invite.email || "Invite link"}<small>{invite.role === "view" ? "Can view" : "Can contribute"}{invite.expiresAt ? ` · Expires ${new Date(invite.expiresAt).toLocaleDateString()}` : ""}</small></span>
                  <Button type="button" variant="ghost" size="icon" disabled={shareBusy} aria-label={`Revoke invite for ${invite.email || "invite link"}`} title="Revoke invite" onClick={() => void removeCollaborator("invites", invite.id)}><X aria-hidden="true" /></Button>
                </li>)}</ul>
              </section>}
              <form onSubmit={(event) => void inviteCollaborator(event)}>
                <label htmlFor="collaborator-email">Invite by email</label>
                <input id="collaborator-email" type="email" autoComplete="email" required placeholder="name@example.com" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} />
                <div className="share-form-row">
                  <select aria-label="Permission" value={inviteRole} onChange={(event) => setInviteRole(event.target.value as "view" | "contribute")}><option value="contribute">Can contribute</option><option value="view">Can view</option></select>
                  <Button type="submit" disabled={shareBusy || !inviteEmail.trim() || collaborationError || collaboration?.role !== "owner"}>{shareBusy ? "Working…" : "Copy invite link"}</Button>
                </div>
                {inviteLink && <label className="share-link-label" htmlFor="invite-link-result">Invite link<input id="invite-link-result" readOnly value={inviteLink} onFocus={(event) => event.currentTarget.select()} /></label>}
                <p>Creates a link for the invited address. The link is copied; no email is sent.</p>
              </form>
              <p className="share-copy-note">Copy app duplicates the app configuration only. Records, messages, and members stay with this task.</p>
            </section>
          )}
          <Button variant="ghost" className="task-toolbar-button" onClick={() => void startNewTask()} disabled={busy}>
            <Plus aria-hidden="true" /><span>New task</span>
          </Button>
          {contextPanelOpen && graphitiReady && (
            <section className="project-principles-panel" role="dialog" aria-label="Project principles">
              <header>
                <div><h2>Project principles</h2><p>The agent learns durable preferences from your requests and corrections.</p></div>
                <Button variant="ghost" size="icon" aria-label="Close project principles" onClick={() => setContextPanelOpen(false)}><X aria-hidden="true" /></Button>
              </header>
              {contextLoading ? <p className="project-principles-empty">Loading…</p>
                : contextEpisodes.length === 0 ? <p className="project-principles-empty">No principles learned yet. Keep working naturally; the agent will carry durable guidance forward.</p>
                  : <ul>{contextEpisodes.map((episode) => (
                    <li key={episode.episode_id}>
                      <div className="project-principle-copy">
                        <span>{episode.kind === "project_principle" ? "Project principle" : "Saved note"}</span>
                        <p>{episode.content}</p>
                      </div>
                      <button type="button" disabled={memoryBusyId === episode.episode_id} onClick={() => void forgetContextEpisode(episode.episode_id)}>
                        {memoryBusyId === episode.episode_id ? "Removing…" : "Remove"}
                      </button>
                    </li>
                  ))}</ul>}
            </section>
          )}
        </div>
      </header>

      <div className="task-panel-switch" role="tablist" aria-label="Task view">
        <button type="button" role="tab" aria-selected={panel === "conversation"} onClick={() => setPanel("conversation")}>Conversation</button>
        <button type="button" role="tab" aria-selected={panel === "app"} onClick={() => setPanel("app")}>App</button>
      </div>

      <div className="task-panels" data-active-panel={panel}>
        <section className="conversation-panel" aria-label="Task conversation" aria-hidden={panel !== "conversation" && window.matchMedia("(max-width: 700px)").matches}>
          <div className="conversation-heading">
            <div>
              <h2>Task conversation</h2>
              <p>Changes and app data stay together.</p>
            </div>
            <span className="private-indicator"><span aria-hidden="true">●</span>{collaboration ? `${collaboration.members.length} members` : "Private task"}</span>
          </div>
          <div className="conversation-scroll" role="log" aria-live="polite" aria-relevant="additions text" aria-label="Task messages">
            {activityNotice && <div className="task-activity-notice" role="status">{activityNotice}</div>}
            {messages.map((message) => <Message key={message.message_id} message={message} />)}
            {buildId && (
              <article className="task-build-card" aria-label="App build progress" aria-busy={!canResumeBuild}>
                <div className="task-build-card-icon">
                  {buildBlueprint?.appIcon
                    ? <img src={`/assets/app-icons/${encodeURIComponent(buildBlueprint.appIcon)}.svg`} alt="" aria-hidden="true" />
                    : canResumeBuild ? <span aria-hidden="true">!</span> : <LoaderCircle aria-hidden="true" className="spin" />}
                </div>
                <div className="task-build-card-copy">
                  <strong>{buildBlueprint?.name || "Your app"}</strong>
                  <span>{status || "Building your app…"}</span>
                  {buildBlueprint && <small>{builtScreenIds.length} of {buildBlueprint.screens.length} screens ready</small>}
                </div>
                {canResumeBuild
                  ? <button type="button" onClick={() => void continueAppBuild()}>Continue</button>
                  : <button type="button" onClick={() => setPanel("app")}>View</button>}
              </article>
            )}
            {(busy || (buildId && !activeApp && !canResumeBuild)) && <div className="assistant-thinking"><LoaderCircle aria-hidden="true" /><span>{status}</span></div>}
          </div>
        </section>

        <section className="app-panel" aria-label="Generated app" aria-hidden={panel !== "app" && window.matchMedia("(max-width: 700px)").matches}>
          {buildBlueprint && (
            <section className="build-progress" aria-label="App blueprint" aria-live="polite" aria-busy={!!buildId && !canResumeBuild}>
              <header>
                <div>
                  <h2>{buildBlueprint.name}</h2>
                  <p>{buildBlueprint.summary}</p>
                </div>
                <span>{builtScreenIds.length} of {buildBlueprint.screens.length} screens</span>
              </header>
              <p className="build-work-metrics" aria-label="Build workload">
                {buildWork.modelCalls} model calls · {buildWork.repairs} repairs · {Math.round(buildWork.modelMs / 1000)}s model time{buildWork.tokens ? ` · ${buildWork.tokens.toLocaleString()} tokens` : ""}
              </p>
              <ol aria-label="Screens">
                {buildBlueprint.screens.map((screen) => {
                  const ready = builtScreenIds.includes(screen.id)
                  const building = buildingScreenIds.includes(screen.id)
                  const selected = screenId === screen.id
                  return (
                    <li key={screen.id}>
                      <button
                        type="button"
                        disabled={!ready && !building}
                        aria-current={selected ? "page" : undefined}
                        onClick={() => setScreenId(screen.id)}
                      >
                        <span className="build-screen-state" aria-hidden="true">{ready ? "✓" : building ? "·" : "○"}</span>
                        <span>{screen.title}</span>
                        <small>{ready ? "Ready" : building ? "Building" : "Next"}</small>
                      </button>
                    </li>
                  )
                })}
              </ol>
              {canResumeBuild && buildId && (
                <Button className="build-resume-button" variant="secondary" onClick={() => void continueAppBuild()}>
                  Continue building
                </Button>
              )}
            </section>
          )}
          <div className={buildId && !canResumeBuild ? "app-preview is-building" : "app-preview"} aria-busy={!!buildId && !canResumeBuild} inert={!!buildId && !canResumeBuild || readOnlyMember}>
            <FlowSurface app={activeApp} screenId={screenId} paused={!!buildId && canResumeBuild} onResume={() => void continueAppBuild()} onEvent={(event) => void handleAppEvent(event)} />
          </div>
        </section>
      </div>

      <div className="task-composer-dock">
        {activeApp?.kind === "applet" && !buildId && !busy && agentSuggestions.length > 0 && (
          <div className="task-suggestion-rail" role="group" aria-label="Suggested next steps">
            {agentSuggestions.map((suggestion) => (
              <button className="task-suggestion-chip" key={suggestion.prompt} type="button" title={suggestion.description} aria-label={`${suggestion.label}: ${suggestion.description}`} onClick={() => chooseSuggestion(suggestion)}>
                <span>{suggestion.label}</span><ArrowUpRight aria-hidden="true" />
              </button>
            ))}
            <button className="task-suggestion-dismiss" type="button" aria-label="Dismiss suggestions" title="Dismiss suggestions" onClick={() => setAgentSuggestions([])}><X aria-hidden="true" /></button>
          </div>
        )}
        <form className="task-composer" onSubmit={(event) => void submitPrompt(event)}>
          <label className="sr-only" htmlFor="task-refine-prompt">Message or change this app</label>
          <textarea
            ref={promptRef}
            id="task-refine-prompt"
            rows={1}
            maxLength={2000}
            placeholder={readOnlyMember ? "You can view this task" : clarificationPending && clarifyingQuestions.length ? "Answer the question above…" : activeApp ? "Message or change this app…" : "Describe the app you need…"}
            value={prompt}
            disabled={readOnlyMember}
            onChange={(event) => {
              setPrompt(event.target.value)
              event.currentTarget.style.height = "auto"
              event.currentTarget.style.height = `${Math.min(event.currentTarget.scrollHeight, 144)}px`
            }}
            onKeyDown={handlePromptKeyDown}
            autoComplete="off"
            aria-describedby="task-workspace-status"
          />
          <Button className="task-send-button" type="submit" size="icon-lg" disabled={!prompt.trim() || busy || readOnlyMember} aria-label="Send request">
            {busy ? <LoaderCircle className="spin" aria-hidden="true" /> : <ArrowUp aria-hidden="true" />}
          </Button>
          {(busy || (buildId && !canResumeBuild)) && (
            <Button className="task-stop-button" variant="ghost" type="button" onClick={() => {
              if (buildIdRef.current) {
                const id = buildIdRef.current
                buildRequestRef.current?.abort()
                void hostRequest(`/agent/builds/${encodeURIComponent(id)}`, { method: "DELETE" }).finally(() => {
                  buildIdRef.current = null
                  setBuildId(null)
                  setCanResumeBuild(false)
                  setStatus("App generation stopped.")
                })
              } else requestRef.current?.abort()
            }}>
              {buildId ? "Stop building" : "Stop"}
            </Button>
          )}
        </form>
        <p id="task-workspace-status" className="task-status" role="status" aria-live="polite">{status}</p>
      </div>
    </div>
  )
}

function readAgentSuggestions(value: unknown): AgentSuggestion[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is AgentSuggestion => isRecord(item)
    && typeof item.label === "string" && item.label.length >= 2 && item.label.length <= 48
    && typeof item.prompt === "string" && item.prompt.length >= 4 && item.prompt.length <= 240
    && typeof item.description === "string" && item.description.length >= 4 && item.description.length <= 120).slice(0, 3)
}

function Message({ message }: {
  message: TaskMessage
}) {
  const role = message.role === "user" ? "user" : "assistant"
  const time = message.created_at ? new Date(message.created_at) : null
  return (
    <article className="conversation-message" data-role={role}>
      <span className="message-author">
        {role === "user" ? message.author_name || "You" : <><img className="message-brand-mark" src="/brand/space-mango-orbit.png" alt="" aria-hidden="true" />Space Mango</>}
      </span>
      <p>{message.content}</p>
      {time && Number.isFinite(time.valueOf()) && <time dateTime={message.created_at}>{new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(time)}</time>}
    </article>
  )
}

function actionValues(binding: ActionBinding, raw: Record<string, unknown>, app: ActiveTaskApp): Record<string, unknown> {
  const fieldDefinitions = app.entities.find((entity) => entity.name === binding.entity)?.fields || []
  const fields = fieldDefinitions.map((field) => field.name)
  const idField = binding.idField || "id"
  let allowed: Set<string>
  switch (binding.operation) {
    case "list":
    case "google_calendar.list":
    case "google_tasks.list":
      allowed = new Set()
      break
    case "get":
    case "google_tasks.get":
    case "google_tasks.complete":
      allowed = new Set([idField])
      break
    case "create":
    case "google_calendar.create":
      allowed = new Set(fields)
      break
    case "update":
      allowed = new Set([...fields, idField, "expectedVersion"])
      break
    case "archive":
      allowed = new Set([idField, "expectedVersion"])
      break
    case "report":
    case "export":
      allowed = new Set([...(binding.filterFields?.length ? binding.filterFields : fields), "_query", ...(binding.query ? ["_reportOffset"] : [])])
      break
    default:
      allowed = new Set()
  }
  return normalizeGeneratedFieldValues(Object.fromEntries(Object.entries(raw).filter(([key]) => allowed.has(key))), fieldDefinitions)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError"
}

function clearReadyDraftRecovery() {
  localStorage.removeItem(PENDING_APP_BUILD_KEY)
  const url = new URL(window.location.href)
  url.searchParams.delete("draft")
  window.history.replaceState(null, "", url.pathname + url.search + url.hash)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The workspace request failed. Try again."
}

function downloadCsv(csv: string, filename: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }))
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
