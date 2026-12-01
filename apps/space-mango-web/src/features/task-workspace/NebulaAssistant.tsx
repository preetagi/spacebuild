import { useEffect, useRef, useState, type FormEvent } from "react"
import { X } from "lucide-react"
import { authenticatedFetch } from "@/auth/client"
import { Button } from "@/components/ui/button"
import "./nebula-assistant.css"

type NebulaApp = { id: string; name: string; summary?: string; role?: string; entities: string[] }
type NebulaGrant = { id: string; appId: string; entity: string; expiresAt: string }
type NebulaMessage = { role: "user" | "assistant"; content: string }
type BridgeProposal = {
  id: string
  sourceAppName: string
  sourceEntity: string
  targetAppName: string
  targetEntity: string
  fieldMap: { sourceField: string; targetField: string }[]
}
type ToolResult = { name: string; result?: { error?: string; code?: string; proposal?: BridgeProposal; delegated?: boolean; reason?: string } }
type NebulaResponse = { reply: string; toolResults?: ToolResult[] }

async function nebulaRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await authenticatedFetch(path, {
    ...init,
    headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
  })
  const body = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Nebula could not complete that request.")
  return body as T
}

export function NebulaAssistant() {
  const [open, setOpen] = useState(false)
  const [apps, setApps] = useState<NebulaApp[]>([])
  const [grants, setGrants] = useState<NebulaGrant[]>([])
  const [selectedAppId, setSelectedAppId] = useState("")
  const [selectedEntity, setSelectedEntity] = useState("")
  const [messages, setMessages] = useState<NebulaMessage[]>([])
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const [accessBusy, setAccessBusy] = useState(false)
  const [error, setError] = useState("")
  const [pendingProposal, setPendingProposal] = useState<BridgeProposal | null>(null)
  const historyRef = useRef<NebulaMessage[]>([])
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const selectedApp = apps.find((app) => app.id === selectedAppId)

  async function refreshAccess() {
    try {
      const [appResult, grantResult] = await Promise.all([
        nebulaRequest<{ apps?: NebulaApp[] }>("/api/nebula/apps"),
        nebulaRequest<{ grants?: NebulaGrant[] }>("/api/nebula/consents"),
      ])
      const nextApps = appResult.apps || []
      setApps(nextApps)
      setGrants(grantResult.grants || [])
      if (!nextApps.some((app) => app.id === selectedAppId)) setSelectedAppId("")
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Nebula access details could not be loaded.")
    }
  }

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void Promise.all([
      nebulaRequest<{ apps?: NebulaApp[] }>("/api/nebula/apps"),
      nebulaRequest<{ grants?: NebulaGrant[] }>("/api/nebula/consents"),
    ])
      .then(([appResult, grantResult]) => {
        if (cancelled) return
        const nextApps = appResult.apps || []
        setApps(nextApps)
        setGrants(grantResult.grants || [])
        if (!nextApps.some((app) => app.id === selectedAppId)) setSelectedAppId("")
      })
      .catch((failure) => {
        if (cancelled) return
        setError(failure instanceof Error ? failure.message : "Nebula access details could not be loaded.")
      })
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40)
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) setOpen(false) }
    window.addEventListener("keydown", onKeyDown)
    return () => { cancelled = true; window.clearTimeout(timer); window.removeEventListener("keydown", onKeyDown) }
    // Access is refreshed each time the user opens the panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  async function grantRead() {
    if (!selectedApp || !selectedEntity) return
    setAccessBusy(true)
    setError("")
    try {
      await nebulaRequest("/api/nebula/consents", {
        method: "POST",
        body: JSON.stringify({ appId: selectedApp.id, entity: selectedEntity, allow: true }),
      })
      await refreshAccess()
      setMessages((current) => [...current, { role: "assistant", content: `Nebula can read ${selectedApp.name} · ${selectedEntity} for 15 minutes. Send your request again when you’re ready.` }])
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "This collection could not be approved.")
    } finally {
      setAccessBusy(false)
    }
  }

  async function revokeRead(grant: NebulaGrant) {
    setAccessBusy(true)
    setError("")
    try {
      await nebulaRequest(`/api/nebula/consents/${encodeURIComponent(grant.id)}`, { method: "DELETE" })
      await refreshAccess()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "This permission could not be revoked.")
    } finally {
      setAccessBusy(false)
    }
  }

  async function confirmBridge(proposal: BridgeProposal) {
    setBusy(true)
    setError("")
    try {
      const result = await nebulaRequest<{ transfer?: { transferred?: number } }>(`/api/nebula/bridges/${encodeURIComponent(proposal.id)}/confirm`, {
        method: "POST", body: JSON.stringify({ confirm: true }),
      })
      const count = result.transfer?.transferred || 0
      setMessages((current) => [...current, { role: "assistant", content: `Transfer complete. Copied ${count} record${count === 1 ? "" : "s"}; the source app was left unchanged.` }])
      setPendingProposal(null)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The transfer did not complete.")
    } finally {
      setBusy(false)
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const message = draft.trim()
    if (!message || busy) return
    setDraft("")
    setError("")
    setBusy(true)
    setMessages((current) => [...current, { role: "user", content: message }])
    try {
      // Current message is sent separately; history contains prior turns only.
      const response = await nebulaRequest<NebulaResponse>("/api/nebula/chat", {
        method: "POST",
        body: JSON.stringify({ message, history: historyRef.current.slice(-10) }),
      })
      const reply = response.reply || "I couldn’t find a safe next step."
      setMessages((current) => [...current, { role: "assistant", content: reply }])
      const nextHistory: NebulaMessage[] = [...historyRef.current, { role: "user", content: message }, { role: "assistant", content: reply }]
      historyRef.current = nextHistory.slice(-10)
      for (const tool of response.toolResults || []) {
        const result = tool.result
        if (tool.name === "propose_data_bridge" && result?.proposal) {
          const proposal = result.proposal
          setMessages((current) => [...current, { role: "assistant", content: `Review the transfer proposal below. No data moves until you confirm it.` }])
          setPendingProposal(proposal)
        }
        if (tool.name === "read_app_data" && result?.error) {
          setMessages((current) => [...current, { role: "assistant", content: "I need your approval before reading that collection. Choose its app and collection above, allow a temporary read, then resend your request." }])
        }
        if (tool.name === "delegate_thinking_agent" && result?.delegated === false) {
          setMessages((current) => [...current, { role: "assistant", content: result.reason || "Deeper analysis isn’t available right now." }])
        }
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Nebula could not respond. Try again.")
    } finally {
      setBusy(false)
      inputRef.current?.focus()
    }
  }

  return (
    <>
      <Button className="header-action nebula-entry" variant="ghost" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}>
        <img className="nebula-brand-mark" src="/brand/space-mango-orbit.png" alt="" aria-hidden="true" /><span>Ask Nebula</span>
      </Button>
      {open && <div className="nebula-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setOpen(false) }}>
        <section className="nebula-panel" role="dialog" aria-modal="true" aria-labelledby="nebula-title">
          <header className="nebula-panel-head">
            <div className="nebula-title-group">
              <img className="nebula-panel-brand-mark" src="/brand/space-mango-orbit.png" alt="" aria-hidden="true" />
              <div><span className="nebula-eyebrow">SPACE MANGO · CENTRAL AGENT</span><h2 id="nebula-title">Nebula</h2><p>Find your apps, recover information, or connect workflows.</p></div>
            </div>
            <Button variant="ghost" size="icon" aria-label="Close Nebula" onClick={() => !busy && setOpen(false)}><X aria-hidden="true" /></Button>
          </header>
          <div className="nebula-access">
            <div className="nebula-access-copy"><strong>App data access</strong><span>Reads are limited to one collection and expire after 15 minutes.</span></div>
            <label>App<select value={selectedAppId} onChange={(event) => { setSelectedAppId(event.target.value); setSelectedEntity("") }}>
              <option value="">Choose an app</option>{apps.map((app) => <option key={app.id} value={app.id}>{app.name}{app.role === "view" ? " · view only" : ""}</option>)}
            </select></label>
            <label>Collection<select value={selectedEntity} onChange={(event) => setSelectedEntity(event.target.value)} disabled={!selectedApp}>
              <option value="">Choose a collection</option>{(selectedApp?.entities || []).map((entity) => <option key={entity} value={entity}>{entity}</option>)}
            </select></label>
            <Button variant="outline" size="sm" onClick={() => void grantRead()} disabled={!selectedApp || !selectedEntity || accessBusy}>Allow 15-minute read</Button>
            {grants.filter((grant) => grant.appId === selectedAppId).map((grant) => <button className="nebula-revoke" key={grant.id} type="button" onClick={() => void revokeRead(grant)} disabled={accessBusy}>Revoke {grant.entity} access</button>)}
          </div>
          <div className="nebula-chat-log" role="log" aria-live="polite" aria-relevant="additions text">
            {!messages.length && <p className="nebula-welcome">Try “Find my renovation tracker” or “What’s trending on Hacker News?”</p>}
            {messages.map((item, index) => <p className={`nebula-message ${item.role}`} key={`${index}-${item.role}`}>{item.content}</p>)}
            {pendingProposal && <article className="nebula-proposal">
              <strong>{pendingProposal.sourceAppName} · {pendingProposal.sourceEntity} → {pendingProposal.targetAppName} · {pendingProposal.targetEntity}</strong>
              <p>{pendingProposal.fieldMap.map((field) => `${field.sourceField} → ${field.targetField}`).join(" · ")}</p>
              <small>This copies up to 100 active records. Source records stay unchanged.</small>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void confirmBridge(pendingProposal)}>Confirm and copy data</Button>
            </article>}
          </div>
          {error && <p className="nebula-error" role="alert">{error}</p>}
          <form className="nebula-compose" onSubmit={(event) => void sendMessage(event)}>
            <textarea ref={inputRef} rows={2} maxLength={4000} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="What are you trying to do?" aria-label="Message Nebula" disabled={busy} />
            <Button type="submit" disabled={busy || !draft.trim()}>{busy ? "Thinking…" : "Send"}</Button>
          </form>
        </section>
      </div>}
    </>
  )
}
