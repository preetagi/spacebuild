import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowUpRight, FolderOpen, Search } from "lucide-react"
import { APP_THEME_PRESETS } from "zero-dom-virtual-layout"
import { Button } from "@/components/ui/button"
import { hostRequest, loadAppGallery, type GalleryApp, type DraftPage } from "./api"
import "./app-gallery.css"

export type { GalleryApp } from "./api"
const displayName = (name: string) => name.includes("_") ? name.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()) : name
const themeFor = (theme: GalleryApp["theme"]) => theme && Object.hasOwn(APP_THEME_PRESETS, theme) ? theme : "midnight"

export function AppGallery({ onOpen, onCreate }: { onOpen: (app: GalleryApp) => void; onCreate: () => void }) {
  const [saved, setSaved] = useState<GalleryApp[]>([])
  const [drafts, setDrafts] = useState<GalleryApp[]>([])
  const [query, setQuery] = useState("")
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState("")
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    heading.current?.focus()
    void loadAppGallery({
      signal: controller.signal,
      saved: (apps) => setSaved(apps.map((app) => ({ ...app, kind: "saved" }))),
      drafts: (page) => {
        setDrafts(page.drafts.map((app) => ({ ...app, kind: "draft" })))
        setNextOffset(page.hasMore ? page.nextOffset : null)
      },
      error: (failure) => setError(failure instanceof Error ? failure.message : "Your apps could not be loaded."),
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [])

  const apps = useMemo(() => {
    const savedIds = new Set(saved.map((app) => app.id))
    return [...saved, ...drafts.filter((app) => !savedIds.has(app.id.replace(/^build_/, "session_")))]
  }, [saved, drafts])
  const filtered = apps.filter((app) => `${app.name} ${app.summary}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))

  async function loadMore() {
    if (nextOffset === null) return
    setLoadingMore(true)
    try {
      const page = await hostRequest<DraftPage>("/agent/builds?limit=50&offset=" + nextOffset)
      setDrafts((current) => [...current, ...page.drafts.filter((app) => !current.some((existing) => existing.id === app.id)).map((app) => ({ ...app, kind: "draft" as const }))])
      setNextOffset(page.hasMore ? page.nextOffset : null)
    } catch (failure) { setError(failure instanceof Error ? failure.message : "More apps could not be loaded.") }
    finally { setLoadingMore(false) }
  }

  return (
    <main className="app-gallery" aria-label="My apps">
      <header className="gallery-heading">
        <div><h1 ref={heading} tabIndex={-1}>My apps</h1><p>Your spaces, each with its own purpose.</p></div>
        <label className="gallery-search"><Search size={17} aria-hidden="true" /><span className="sr-only">Find an app</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find an app" /></label>
      </header>
      {loading && !apps.length ? <p role="status" className="gallery-notice">Gathering your apps…</p>
        : error && !apps.length ? <div className="gallery-notice" role="alert"><p>{error}</p><Button variant="secondary" onClick={onCreate}>Back to start</Button></div>
        : !apps.length ? <div className="gallery-empty"><FolderOpen size={32} aria-hidden="true" /><h2>A home for what you create.</h2><p>Your apps and work in progress will appear here.</p><Button onClick={onCreate}>Create your first app</Button></div>
        : <>
          <ul className="gallery-grid">{filtered.map((app) => <li key={app.kind + app.id}>
            <button className="gallery-card" data-app-theme={themeFor(app.theme)} onClick={() => onOpen(app)} aria-label={(app.kind === "draft" && app.status !== "ready" ? "Continue " : "Open ") + displayName(app.name)}>
              <div className="gallery-card-top"><span className="gallery-app-mark" aria-hidden="true"><img src={`/assets/app-icons/${encodeURIComponent(app.appIcon || "dashboard")}.svg`} alt="" /></span><ArrowUpRight size={18} aria-hidden="true" /></div>
              <h2>{displayName(app.name)}</h2><p>{app.summary || "Your next idea is taking shape."}</p>
              <footer><span className={"gallery-status " + (app.kind === "draft" && app.status !== "ready" ? "is-building" : "")}>{app.kind === "saved" ? "Saved" : app.status === "ready" ? "Ready to open" : "Continue building"}</span>{app.screenCount ? <span>{app.screenCount} screens</span> : null}</footer>
            </button>
          </li>)}</ul>
          {!filtered.length && <p className="gallery-notice">No apps match “{query}”.</p>}
          {nextOffset !== null && <Button className="gallery-more" variant="secondary" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Show more recent apps"}</Button>}
          {error && <p role="alert" className="gallery-notice">{error}</p>}
          <p className="gallery-retention">Recent builds stay here for 7 days. Save an app to keep it on this device.</p>
        </>}
    </main>
  )
}
