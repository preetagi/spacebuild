import { useEffect, useMemo, useState } from "react"
import {
  ArrowLeft, Check, ChevronRight, CircleHelp, ExternalLink, LoaderCircle,
  LogOut, PlugZap, RotateCcw, Settings2, ShieldCheck, UserRound, X,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { hostRequest, HostApiError } from "@/auth/client"
import "./settings.css"

type Page = "general" | "connectors" | "privacy"
type Connector = {
  id: string
  name: string
  description: string
  category: string
  state: "adapter_required" | "setup_required" | "ready" | "connected" | string
  configured: boolean
  connected: boolean
  connectable: boolean
  capabilities: string[]
  authorizationScope: string
  credentialsShared: boolean
  statusMessage?: string
}
type AuthStatus = { authenticated?: boolean; identity?: { name?: string | null; email?: string | null } }
type ConnectorResult = { connectors: Connector[] }
type ConnectorActionResult = { url?: string }

const pages: { id: Page; label: string; icon: LucideIcon }[] = [
  { id: "general", label: "General", icon: Settings2 },
  { id: "connectors", label: "Connectors", icon: PlugZap },
  { id: "privacy", label: "Privacy & Security", icon: ShieldCheck },
]

const pretty = (value: string) => value.replace(/[._-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase())

function connectorError(error: unknown) {
  if (error instanceof HostApiError && error.status === 401) return "Sign in again to manage your connectors"
  return error instanceof Error ? error.message : "Connectors could not be loaded. Try again."
}

const ALLOWED_OAUTH_HOSTS = new Set([
  "accounts.google.com",
  "slack.com",
  "api.notion.com",
  "github.com",
  "login.microsoftonline.com",
  "www.dropbox.com",
  "linear.app",
  "trello.com",
  "auth.atlassian.com",
  "airtable.com",
  "app.hubspot.com",
  "zoom.us",
])

export function safeAuthUrl(value: string) {
  const baseOrigin = typeof window !== "undefined" ? window.location.origin : "https://app.spacemango.local"
  const url = new URL(value, baseOrigin)
  const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  if (!ALLOWED_OAUTH_HOSTS.has(url.hostname) || (url.protocol !== "https:" && !localHttp)) {
    throw new Error("This connector returned an invalid sign-in address")
  }
  return url.toString()
}

function readInitialOAuthState(): { page: Page; notice: string; errorText: string } {
  if (typeof window === "undefined") return { page: "general", notice: "", errorText: "" }
  const params = new URLSearchParams(window.location.search)
  const connectorId = params.get("connector") || "google"
  const oauthResult = params.get("oauth") || params.get("google")
  if (!oauthResult) return { page: "general", notice: "", errorText: "" }
  const connectorName = ({ google: "Google Workspace", "google-drive": "Google Drive", "microsoft-365": "Microsoft 365", github: "GitHub", dropbox: "Dropbox", trello: "Trello", slack: "Slack", notion: "Notion", linear: "Linear", airtable: "Airtable", hubspot: "HubSpot", zoom: "Zoom", jira: "Jira" } as Record<string, string>)[connectorId] || "Connector"
  if (oauthResult === "connected") {
    return { page: "connectors", notice: `${connectorName} connected for your account`, errorText: "" }
  }
  const reason = params.get("reason")
  const messages: Record<string, string> = {
    denied: `${connectorName} sign-in was cancelled or access was denied. You can try again.`,
    state: `The secure ${connectorName} sign-in session expired or failed its browser check. Start again.`,
    storage: `Space Mango could not resume the ${connectorName} sign-in session. Check the workspace database setup, then retry.`,
    consent: `${connectorName} did not grant the requested permissions. Reconnect and approve the requested access.`,
    provider: `${connectorName} could not complete sign-in. Check its OAuth app settings and try again.`,
    token: `${connectorName} rejected the authorization exchange. Verify the client credentials and exact callback URL.`,
  }
  return {
    page: "connectors",
    notice: "",
    errorText: messages[reason || ""] || `${connectorName} sign-in could not be completed. Check the OAuth client and callback URL, then try again.`,
  }
}

export function SettingsPage({ onBack, onSignOut }: { onBack: () => void; onSignOut?: () => Promise<void> }) {
  const [initialOAuth] = useState(readInitialOAuthState)
  const [page, setPage] = useState<Page>(initialOAuth.page)
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null)
  const [connectors, setConnectors] = useState<Connector[]>([])
  const [loadingConnectors, setLoadingConnectors] = useState(true)
  const [connectorErrorText, setConnectorErrorText] = useState(initialOAuth.errorText)
  const [busyConnector, setBusyConnector] = useState("")
  const [notice, setNotice] = useState(initialOAuth.notice)

  async function loadConnectors(signal?: AbortSignal) {
    setLoadingConnectors(true)
    setConnectorErrorText("")
    try {
      const result = await hostRequest<ConnectorResult>("/connectors", { signal })
      setConnectors(Array.isArray(result.connectors) ? result.connectors : [])
    } catch (error) {
      if (!signal?.aborted) setConnectorErrorText(connectorError(error))
    } finally {
      if (!signal?.aborted) setLoadingConnectors(false)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams(window.location.search)
    const oauthResult = params.get("oauth") || params.get("google")
    if (oauthResult) {
      params.delete("connector")
      params.delete("oauth")
      params.delete("google")
      params.delete("reason")
      window.history.replaceState(null, "", `${window.location.pathname}${params.size ? `?${params}` : ""}${window.location.hash}`)
    }
    void hostRequest<AuthStatus>("/auth/status", { signal: controller.signal }).then(setAuthStatus).catch(() => {})
    void hostRequest<ConnectorResult>("/connectors", { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setConnectors(Array.isArray(result.connectors) ? result.connectors : []) })
      .catch((error) => { if (!controller.signal.aborted) setConnectorErrorText(connectorError(error)) })
      .finally(() => { if (!controller.signal.aborted) setLoadingConnectors(false) })
    return () => controller.abort()
  }, [])

  const showAllConnectors = useMemo(() => {
    if (import.meta.env?.DEV) return true
    if (typeof window === "undefined") return false
    return new URLSearchParams(window.location.search).get("allConnectors") === "1"
  }, [])

  const visibleConnectors = useMemo(
    () =>
      showAllConnectors
        ? connectors
        : connectors.filter((connector) => connector.state !== "setup_required"),
    [connectors, showAllConnectors],
  )

  const groupedConnectors = useMemo(() => {
    const groups = new Map<string, Connector[]>()
    for (const connector of visibleConnectors) {
      const category = connector.category || "other"
      groups.set(category, [...(groups.get(category) || []), connector])
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [visibleConnectors])

  async function changeConnector(connector: Connector) {
    if (busyConnector || !connector.configured || !connector.connectable && !connector.connected) return
    setBusyConnector(connector.id)
    setNotice("")
    setConnectorErrorText("")
    try {
      if (connector.connected) {
        await hostRequest<ConnectorActionResult>(`/connectors/${encodeURIComponent(connector.id)}/disconnect`, { method: "POST" })
        setNotice(`${connector.name} disconnected`)
        await loadConnectors()
      } else {
        const result = await hostRequest<ConnectorActionResult>(`/connectors/${encodeURIComponent(connector.id)}/connect`, { method: "POST" })
        if (result.url) window.location.assign(safeAuthUrl(result.url))
        else {
          setNotice(`${connector.name} is ready`)
          await loadConnectors()
        }
      }
    } catch (error) {
      setConnectorErrorText(connectorError(error))
    } finally {
      setBusyConnector("")
    }
  }

  const activePage = pages.find((item) => item.id === page)!
  const ActiveIcon = activePage.icon

  return (
    <main className="settings-shell" aria-label="Settings">
      <aside className="settings-sidebar">
        <div className="settings-sidebar-top">
          <button className="settings-brand" type="button" onClick={onBack} aria-label="Space Mango home">
            <img src="/brand/space-mango-orbit.png" alt="" aria-hidden="true" />
            <span>Space Mango</span>
          </button>
          <button className="settings-back" type="button" onClick={onBack}><ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />Back to app</button>
        </div>

        <nav className="settings-nav" aria-label="Settings sections">
          {pages.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" className="settings-nav-item" aria-current={page === id ? "page" : undefined} onClick={() => { setPage(id); setNotice("") }}>
              <Icon size={18} strokeWidth={1.5} aria-hidden="true" /><span>{label}</span><ChevronRight size={16} strokeWidth={1.5} className="settings-nav-chevron" aria-hidden="true" />
            </button>
          ))}
        </nav>

        {onSignOut && <div className="settings-sidebar-footer">
          <Button className="settings-signout" variant="ghost" onClick={() => void onSignOut()}><LogOut size={16} strokeWidth={1.5} aria-hidden="true" />Sign out</Button>
        </div>}
      </aside>

      <section className="settings-main" aria-labelledby="settings-title">
        <div className="settings-main-top">
          <Button className="settings-mobile-back" variant="ghost" onClick={onBack}><ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />Back to app</Button>
          <div className="settings-content">
            <header className="settings-heading">
              <span className="settings-heading-icon"><ActiveIcon size={18} strokeWidth={1.5} aria-hidden="true" /></span>
              <div><h1 id="settings-title">{activePage.label}</h1><p>Manage your Space Mango workspace</p></div>
            </header>

            {page === "general" && <GeneralSection authStatus={authStatus} />}
            {page === "connectors" && <section className="settings-section" aria-labelledby="connectors-title">
              <div className="settings-section-heading">
                <div><h2 id="connectors-title">Your connectors</h2><p>Connect services the agent can use for your account</p></div>
                <Button variant="ghost" onClick={() => void loadConnectors()} disabled={loadingConnectors} aria-label="Refresh connectors">
                  {loadingConnectors ? <LoaderCircle size={16} strokeWidth={1.5} className="settings-spin" aria-hidden="true" /> : "Refresh"}
                </Button>
              </div>
              {notice && <p className="settings-notice" role="status"><Check size={16} strokeWidth={1.5} aria-hidden="true" />{notice}</p>}
              {connectorErrorText && <div className="settings-alert" role="alert"><span>{connectorErrorText}</span><button type="button" onClick={() => void loadConnectors()} aria-label="Retry loading connectors"><RotateCcw size={16} strokeWidth={1.5} aria-hidden="true" /></button></div>}
              {loadingConnectors && !visibleConnectors.length && !connectorErrorText ? <p className="settings-loading" role="status"><LoaderCircle size={16} strokeWidth={1.5} className="settings-spin" aria-hidden="true" />Loading connectors</p>
                : connectorErrorText && !visibleConnectors.length ? null
                  : !visibleConnectors.length ? <div className="settings-empty"><PlugZap size={18} strokeWidth={1.5} aria-hidden="true" /><h3>No connectors are available yet</h3><p>Connector options will appear here when they’re enabled for this workspace</p></div>
                    : <div className="connector-groups">{groupedConnectors.map(([category, items]) => <div className="connector-group" key={category}>
                      <h3>{pretty(category)}</h3>
                      <div className="connector-list">{items.map((connector) => <ConnectorRow key={connector.id} connector={connector} busy={busyConnector === connector.id} onChange={() => void changeConnector(connector)} />)}</div>
                    </div>)}</div>}
              <p className="settings-footnote"><CircleHelp size={16} strokeWidth={1.5} aria-hidden="true" />Available connections depend on workspace setup. Credentials stay private to your account.</p>
            </section>}
            {page === "privacy" && <PrivacySection />}
          </div>
        </div>
      </section>
    </main>
  )
}

function GeneralSection({ authStatus }: { authStatus: AuthStatus | null }) {
  const identity = authStatus?.identity
  const label = identity?.name || identity?.email || (authStatus?.authenticated ? "Signed in" : "Workspace account")
  return <div className="settings-stack">
    <section className="settings-section">
      <div className="settings-section-heading"><div><h2>Account</h2><p>Identity used for this workspace session</p></div></div>
      <div className="settings-list">
        <div className="settings-row">
          <span className="settings-row-icon"><UserRound size={18} strokeWidth={1.5} aria-hidden="true" /></span>
          <div className="settings-row-copy"><strong>{label}</strong><span>{authStatus?.authenticated ? "Your apps and connector access are associated with this account" : "Account details will appear after you sign in"}</span></div>
          <span className={"settings-badge " + (authStatus?.authenticated ? "is-ready" : "")}>{authStatus?.authenticated ? "Active" : "Checking"}</span>
        </div>
      </div>
    </section>
    <section className="settings-section">
      <div className="settings-section-heading"><div><h2>Appearance</h2><p>Space Mango uses a warm cream and navy console. Generated spaces can have their own identity.</p></div></div>
      <div className="settings-list">
        <div className="settings-row">
          <span className="settings-row-icon"><Settings2 size={18} strokeWidth={1.5} aria-hidden="true" /></span>
          <div className="settings-row-copy"><strong>Workspace appearance</strong><span>Cream · Navy · Mango</span></div>
          <span className="settings-badge">Current</span>
        </div>
      </div>
    </section>
  </div>
}

function ConnectorRow({ connector, busy, onChange }: { connector: Connector; busy: boolean; onChange: () => void }) {
  const capabilities = connector.capabilities.map(pretty).join(" · ")
  const share = connector.authorizationScope === "user" && !connector.credentialsShared ? "Private to your account" : "Personal authorization required"
  const statusLabel = connector.connected ? "Connected" : connector.state === "adapter_required" ? "Adapter required" : connector.state === "setup_required" ? "Workspace setup required" : connector.connectable ? "Ready to connect" : "Unavailable"
  return <article className="connector-row">
    <span className="connector-mark" aria-hidden="true">{connector.name.trim().slice(0, 1).toLocaleUpperCase() || "C"}</span>
    <div className="connector-copy">
      <div className="connector-title-line"><h4>{connector.name}</h4><span className={"settings-badge " + (connector.connected ? "is-ready" : "")}>{statusLabel}</span></div>
      <p>{connector.description}</p>
      <span className="connector-meta">{capabilities || "No agent actions enabled"} <span aria-hidden="true">·</span> {share}</span>
      {!connector.connectable && connector.statusMessage && <span className="connector-help">{connector.statusMessage}</span>}
    </div>
    <Button className={"connector-action " + (connector.connected ? "is-connected" : "")} variant={connector.connected ? "outline" : "secondary"} title={busy ? "Updating connector" : connector.statusMessage || `Manage ${connector.name}`} disabled={busy || !connector.connected && (!connector.configured || !connector.connectable)} onClick={onChange}>
      {busy ? <LoaderCircle size={16} strokeWidth={1.5} className="settings-spin" aria-hidden="true" /> : connector.connected ? <><X size={16} strokeWidth={1.5} aria-hidden="true" />Disconnect</> : <><ExternalLink size={16} strokeWidth={1.5} aria-hidden="true" />Connect</>}
    </Button>
  </article>
}

function PrivacySection() {
  return <div className="settings-stack">
    <section className="settings-section">
      <div className="settings-section-heading"><div><h2>Connector privacy</h2><p>Access follows the account that connects a service</p></div></div>
      <div className="settings-list">
        <div className="settings-row settings-row-top"><span className="settings-row-icon"><ShieldCheck size={18} strokeWidth={1.5} aria-hidden="true" /></span><div className="settings-row-copy"><strong>Credentials stay with your account</strong><span>Connector tokens are private. Sharing an app does not share your credentials with collaborators.</span></div></div>
        <div className="settings-row settings-row-top"><span className="settings-row-icon"><PlugZap size={18} strokeWidth={1.5} aria-hidden="true" /></span><div className="settings-row-copy"><strong>App data follows its sharing settings</strong><span>Collaborators can access shared app data according to their role. External service access uses each person’s own authorized connector.</span></div></div>
      </div>
    </section>
    <section className="settings-section">
      <div className="settings-section-heading"><div><h2>Agent access</h2><p>Connector actions are limited to the capabilities shown beside each connection</p></div></div>
      <p className="settings-footnote"><CircleHelp size={16} strokeWidth={1.5} aria-hidden="true" />Disconnect a service any time from the Connectors section</p>
    </section>
  </div>
}

export default SettingsPage
