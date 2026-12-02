import { lazy, Suspense, useEffect, useState } from "react"
import { OfflineIndicator } from "@/pwa/OfflineIndicator"

const SettingsPage = lazy(() => import("@/features/settings/SettingsPage").then((module) => ({ default: module.SettingsPage })))
const SpaceDesk = lazy(() => import("@/features/v3-desk/SpaceDesk").then((module) => ({ default: module.SpaceDesk })))
const PopoutCardPage = lazy(() => import("@/features/v3-desk/PopoutCardPage").then((module) => ({ default: module.PopoutCardPage })))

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

export function App({ onSignOut }: { onSignOut?: () => Promise<void> }) {
  const [popoutRoute, setPopoutRoute] = useState<PopoutRouteParams | null>(() =>
    typeof window !== "undefined" ? parsePopoutRoute(window.location.pathname) : null,
  )
  const [initialSpaceId, setInitialSpaceId] = useState<string | undefined>(() => {
    if (typeof window === "undefined") return undefined
    return new URLSearchParams(window.location.search).get("space") || undefined
  })
  const [settingsOpen, setSettingsOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return false
    return new URLSearchParams(window.location.search).get("settings") === "1"
  })

  useEffect(() => {
    const handlePopState = () => {
      setPopoutRoute(parsePopoutRoute(window.location.pathname))
      const params = new URLSearchParams(window.location.search)
      setInitialSpaceId(params.get("space") || undefined)
      setSettingsOpen(params.get("settings") === "1")
    }
    window.addEventListener("popstate", handlePopState)
    return () => window.removeEventListener("popstate", handlePopState)
  }, [])

  function closeSettings() {
    const url = new URL(window.location.href)
    url.searchParams.delete("settings")
    url.searchParams.delete("settingsReturn")
    window.history.replaceState(null, "", url.pathname + url.search + url.hash)
    setSettingsOpen(false)
  }

  if (popoutRoute) {
    return (
      <Suspense fallback={<DeskRouteSkeleton label="Opening Card…" />}>
        <PopoutCardPage
          spaceId={popoutRoute.spaceId}
          cardId={popoutRoute.cardId}
          onBackToSpace={() => {
            const target = popoutRoute.spaceId
              ? `/app?space=${encodeURIComponent(popoutRoute.spaceId)}`
              : "/app"
            window.history.pushState(null, "", target)
            setInitialSpaceId(popoutRoute.spaceId || undefined)
            setPopoutRoute(null)
          }}
        />
      </Suspense>
    )
  }

  if (settingsOpen) {
    return (
      <div className="mango-app dark">
        <div className="settings-overlay">
          <Suspense fallback={<DeskRouteSkeleton label="Opening settings…" />}>
            <SettingsPage onBack={closeSettings} onSignOut={onSignOut} />
          </Suspense>
        </div>
      </div>
    )
  }

  return (
    <>
      <Suspense fallback={<DeskRouteSkeleton label="Opening Space Mango…" />}>
        <SpaceDesk initialSpaceId={initialSpaceId} onSignOut={onSignOut} />
      </Suspense>
      <OfflineIndicator />
    </>
  )
}

export default App
