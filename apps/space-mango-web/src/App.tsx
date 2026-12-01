import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { ArrowUp, Grid2X2, Plus, Settings2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { GalleryApp } from "@/features/task-workspace/AppGallery"
import { authenticatedFetch } from "@/auth/client"
import { OfflineIndicator } from "@/pwa/OfflineIndicator"

const PENDING_APP_BUILD_KEY = "space-mango:pending-app-build"
const ACTIVE_APP_KEY = "space-mango:active-app"

const ENABLE_LEGACY_V2_BUNDLE = import.meta.env.VITE_ENABLE_LEGACY_V2_BUNDLE === "true"

const TaskWorkspace = lazy(() => import("@/features/task-workspace/TaskWorkspace").then((module) => ({ default: module.TaskWorkspace })))
const AppGallery = lazy(() => import("@/features/task-workspace/AppGallery").then((module) => ({ default: module.AppGallery })))
const NebulaAssistant = lazy(() => import("@/features/task-workspace/NebulaAssistant").then((module) => ({ default: module.NebulaAssistant })))
const SettingsPage = lazy(() => import("@/features/settings/SettingsPage").then((module) => ({ default: module.SettingsPage })))
const SpaceDesk = lazy(() => import("@/features/v3-desk/SpaceDesk").then((module) => ({ default: module.SpaceDesk })))
const PopoutCardPage = lazy(() => import("@/features/v3-desk/PopoutCardPage").then((module) => ({ default: module.PopoutCardPage })))

function isLegacyV2Enabled(params: URLSearchParams): boolean {
  return ENABLE_LEGACY_V2_BUNDLE || params.get("v2") === "1"
}

function DeskRouteSkeleton({ label = "Opening Space Mango…" }: { label?: string }) {
  return (
    <main className="workspace-loading" role="status" aria-live="polite">
      <div className="desk-skeleton-shell">
        <div className="desk-skeleton-bar" />
        <p className="desk-skeleton-label">{label}</p>
      </div>
    </main>
  )
}

type PopoutRouteParams = {
  spaceId: string
  cardId: string
}

function parsePopoutRoute(pathname: string): PopoutRouteParams | null {
  const match = /^\/popout\/([^/]+)\/([^/]+)\/?$/.exec(pathname)
  if (!match) return null
  try {
    return {
      spaceId: decodeURIComponent(match[1]),
      cardId: decodeURIComponent(match[2]),
    }
  } catch {
    return null
  }
}

type View = "home" | "workspace" | "gallery" | "settings" | "v3"

function routeView(params: URLSearchParams): View {
  if (!isLegacyV2Enabled(params)) {
    return "v3"
  }
  if (params.get("v2") === "1") {
    if (params.get("view") === "apps") return "gallery"
    if (/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(params.get("app") || "")) return "workspace"
    const linkedDraft = params.get("draft")
    if (linkedDraft && /^build_[a-f0-9]{32}$/.test(linkedDraft)) return "workspace"
    return localStorage.getItem(ACTIVE_APP_KEY) || localStorage.getItem(PENDING_APP_BUILD_KEY) ? "workspace" : "home"
  }
  if (params.get("view") === "apps") return "gallery"
  if (/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(params.get("app") || "")) return "workspace"
  const linkedDraft = params.get("draft")
  if (linkedDraft && /^build_[a-f0-9]{32}$/.test(linkedDraft)) return "workspace"
  return "v3"
}

type AgentConfig = {
  providerConfigured: boolean
}

export function App({ onSignOut }: { onSignOut?: () => Promise<void> }) {
  const [popoutRoute, setPopoutRoute] = useState<PopoutRouteParams | null>(() =>
    typeof window !== "undefined" ? parsePopoutRoute(window.location.pathname) : null,
  )
  const [initialSpaceId, setInitialSpaceId] = useState<string | undefined>(() => {
    if (typeof window === "undefined") return undefined
    return new URLSearchParams(window.location.search).get("space") || undefined
  })
  const [view, setView] = useState<View>(() => {
    if (typeof window === "undefined") return "home"
    const params = new URLSearchParams(window.location.search)
    if (params.get("settings") === "1") return "settings"
    const linkedDraft = params.get("draft")
    if (linkedDraft && /^build_[a-f0-9]{32}$/.test(linkedDraft)) localStorage.setItem(PENDING_APP_BUILD_KEY, linkedDraft)
    return routeView(params)
  })
  const [prompt, setPrompt] = useState("")
  const [initialPrompt, setInitialPrompt] = useState("")
  const [initialAppId, setInitialAppId] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    const id = params.get("app") || ""
    const explicitDraft = params.get("draft") || ""
    const linked = id || (/^build_[a-f0-9]{32}$/.test(explicitDraft) ? "" : localStorage.getItem(ACTIVE_APP_KEY) || "")
    return /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(linked) ? linked : ""
  })
  const [status, setStatus] = useState("")
  const [config, setConfig] = useState<AgentConfig | null>(null)
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const startedTaskRef = useRef(false)
  const [returnView, setReturnView] = useState<View>(() => {
    const params = new URLSearchParams(window.location.search)
    const stored = params.get("settingsReturn")
    if (stored === "home" || stored === "workspace" || stored === "gallery") return stored
    return routeView(params)
  })
  const settingsOpenRef = useRef(view === "settings")
  const contentView = view === "settings" ? returnView : view

  useEffect(() => {
    const handlePopState = () => {
      setPopoutRoute(parsePopoutRoute(window.location.pathname))
      setInitialSpaceId(new URLSearchParams(window.location.search).get("space") || undefined)
    }
    window.addEventListener("popstate", handlePopState)
    return () => window.removeEventListener("popstate", handlePopState)
  }, [])

  useEffect(() => {
    if (popoutRoute || view === "v3" || new URLSearchParams(window.location.search).get("settings") === "1" || localStorage.getItem(PENDING_APP_BUILD_KEY) || new URLSearchParams(window.location.search).has("app") || new URLSearchParams(window.location.search).get("view") === "apps") return
    let disposed = false
    void authenticatedFetch("/api/agent/builds/latest")
      .then(async (response) => response.ok ? await response.json() as { buildId?: string | null } : null)
      .then((draft) => {
        if (disposed || settingsOpenRef.current || startedTaskRef.current || promptRef.current?.value.trim() || !draft?.buildId || !/^build_[a-f0-9]{32}$/.test(draft.buildId)) return
        localStorage.setItem(PENDING_APP_BUILD_KEY, draft.buildId)
        setView("workspace")
      })
      .catch(() => {})
    return () => { disposed = true }
  }, [view, popoutRoute])

  useEffect(() => {
    let disposed = false
    void authenticatedFetch("/api/agent/config")
      .then(async (response) => {
        if (!response.ok) throw new Error("Workspace service is unavailable.")
        return await response.json() as AgentConfig
      })
      .then((value) => { if (!disposed) setConfig(value) })
      .catch(() => { if (!disposed) setConfig({ providerConfigured: false }) })
    return () => { disposed = true }
  }, [])

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = prompt.trim()
    if (!value || !config) return
    if (!config.providerConfigured) {
      setStatus("Space Mango isn’t available yet. Try again later.")
      return
    }
    setInitialPrompt(value)
    setInitialAppId("")
    startedTaskRef.current = true
    setPrompt("")
    setStatus("")
    setView("workspace")
  }

  function handlePromptKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }

  function returnHome() {
    const url = new URL(window.location.href)
    url.searchParams.delete("draft")
    url.searchParams.delete("app")
    url.searchParams.delete("view")
    window.history.replaceState(null, "", url.pathname + url.search + url.hash)
    setView("home")
    setInitialPrompt("")
    setInitialAppId("")
    setStatus("")
  }

  function openGallery() {
    startedTaskRef.current = true
    const url = new URL(window.location.href)
    url.searchParams.delete("draft")
    url.searchParams.delete("app")
    url.searchParams.set("view", "apps")
    window.history.replaceState(null, "", url.pathname + url.search + url.hash)
    setView("gallery")
  }

  function openGalleryApp(app: GalleryApp) {
    startedTaskRef.current = true
    setInitialPrompt("")
    setInitialAppId(app.kind === "saved" ? app.id : "")
    if (app.kind === "draft") localStorage.setItem(PENDING_APP_BUILD_KEY, app.id)
    const url = new URL(window.location.href)
    url.searchParams.delete("view")
    url.searchParams.delete("draft")
    url.searchParams.delete("app")
    url.searchParams.set(app.kind === "saved" ? "app" : "draft", app.id)
    window.history.replaceState(null, "", url.pathname + url.search + url.hash)
    setView("workspace")
  }

  function openSettings() {
    if (view !== "settings") setReturnView(view)
    settingsOpenRef.current = true
    const url = new URL(window.location.href)
    url.searchParams.set("settings", "1")
    url.searchParams.set("settingsReturn", view === "settings" ? returnView : view)
    window.history.replaceState(null, "", url.pathname + url.search + url.hash)
    setView("settings")
  }

  function closeSettings() {
    const nextView = returnView
    settingsOpenRef.current = false
    const url = new URL(window.location.href)
    url.searchParams.delete("settings")
    url.searchParams.delete("settingsReturn")
    window.history.replaceState(null, "", url.pathname + url.search + url.hash)
    setView(nextView)
  }

  function openV3Desk() {
    const url = new URL(window.location.href)
    url.searchParams.set("v3", "1")
    url.searchParams.delete("app")
    url.searchParams.delete("view")
    window.history.replaceState(null, "", url.pathname + url.search + url.hash)
    setView("v3")
  }

  if (popoutRoute) {
    return (
      <Suspense fallback={<DeskRouteSkeleton label="Opening Card…" />}>
        <PopoutCardPage
          spaceId={popoutRoute.spaceId}
          cardId={popoutRoute.cardId}
          onBackToSpace={() => {
            const target = popoutRoute.spaceId
              ? `/?space=${encodeURIComponent(popoutRoute.spaceId)}`
              : "/"
            window.history.pushState(null, "", target)
            setInitialSpaceId(popoutRoute.spaceId || undefined)
            setPopoutRoute(null)
            setView("v3")
          }}
        />
      </Suspense>
    )
  }

  const legacyV2Allowed = typeof window !== "undefined" && isLegacyV2Enabled(new URLSearchParams(window.location.search))

  return contentView === "v3" && view !== "settings" ? (
    <>
      <Suspense fallback={<DeskRouteSkeleton label="Opening Space Mango…" />}>
        <SpaceDesk initialSpaceId={initialSpaceId} onSignOut={onSignOut} />
      </Suspense>
      <OfflineIndicator />
    </>
  ) : (
    <div className="mango-app dark">
      <div className="mango-content" style={view === "settings" ? { display: "none" } : undefined} aria-hidden={view === "settings"} inert={view === "settings"}>
        <>
        <header className="mango-header">
          <button className="mango-brand" onClick={returnHome} aria-label="Space Mango home">
            <img className="mango-mark" src="/brand/space-mango-orbit.png" alt="" aria-hidden="true" />
            <span>Space Mango</span>
          </button>
          <div className="header-actions">
            <Button className="header-action" variant="ghost" onClick={openV3Desk}>Spaces</Button>
            {legacyV2Allowed && (
              <Suspense fallback={null}>
                <NebulaAssistant />
              </Suspense>
            )}
            {contentView === "gallery" ? <Button className="header-action" variant="ghost" onClick={returnHome}><Plus aria-hidden="true" />Create app</Button>
              : <Button className="header-action" variant="ghost" onClick={openGallery}><Grid2X2 aria-hidden="true" />My apps</Button>}
            <Button className="header-action" variant="ghost" onClick={openSettings} aria-label="Settings"><Settings2 aria-hidden="true" /><span>Settings</span></Button>
          </div>
        </header>

        {contentView === "home" ? (
          <main className="home-screen">
            <div className="home-intro">
              <img className="origin-mark" src="/brand/space-mango-orbit.png" alt="" aria-hidden="true" />
              <h1>Start with what you want.</h1>
              <p>Describe the outcome. Space Mango shapes a workspace around it.</p>
              <p className="home-principle">An app is something you use. A space is something you make your own.</p>
            </div>
            <div className="composer-dock">
              <form className="composer" onSubmit={handleSubmit}>
                <label className="sr-only" htmlFor="mango-prompt">Describe what you need</label>
                <textarea
                  ref={promptRef}
                  id="mango-prompt"
                  name="prompt"
                  rows={1}
                  maxLength={2000}
                  placeholder="What do you need help with?"
                  value={prompt}
                  onChange={(event) => {
                    setPrompt(event.target.value)
                    event.currentTarget.style.height = "auto"
                    event.currentTarget.style.height = `${Math.min(event.currentTarget.scrollHeight, 148)}px`
                  }}
                  onKeyDown={handlePromptKeyDown}
                  autoComplete="off"
                  aria-describedby="mango-status"
                />
                <Button className="send-button" size="icon-lg" type="submit" disabled={!prompt.trim() || config === null} aria-label="Send request">
                  <ArrowUp aria-hidden="true" />
                </Button>
              </form>
              <p id="mango-status" className="status-line" role="status" aria-live="polite">
                {status || (config === null ? "Connecting to your workspace…" : config.providerConfigured ? "" : "Space Mango isn’t available yet. Try again later.")}
              </p>
            </div>
          </main>
        ) : contentView === "gallery" && legacyV2Allowed ? (
          <Suspense fallback={<DeskRouteSkeleton label="Opening your apps…" />}>
            <AppGallery onOpen={openGalleryApp} onCreate={returnHome} />
          </Suspense>
        ) : legacyV2Allowed ? (
          <main className="workspace-screen" aria-label="Task workspace">
            <Suspense fallback={<DeskRouteSkeleton label="Opening your workspace…" />}>
              <TaskWorkspace initialPrompt={initialPrompt} initialAppId={initialAppId} onHome={returnHome} />
            </Suspense>
          </main>
        ) : (
          <DeskRouteSkeleton label="Opening Space Mango…" />
        )}
        </>
      </div>
      {view === "settings" && <div className="settings-overlay">
        <Suspense fallback={<DeskRouteSkeleton label="Opening settings…" />}>
          <SettingsPage onBack={closeSettings} onSignOut={onSignOut} />
        </Suspense>
      </div>}
    </div>
  )
}

export default App
