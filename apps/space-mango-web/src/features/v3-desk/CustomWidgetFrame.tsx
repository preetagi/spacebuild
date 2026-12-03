import { useEffect, useMemo, useRef, useState } from "react"
import { Dialog } from "@base-ui/react/dialog"
import { AlertCircle, Check, LoaderCircle, Sparkles, X } from "lucide-react"
import type { QueryResult, SpaceRecord } from "./desk/ui-types"
import {
  WIDGET_SANDBOX_PATH,
  buildSandboxedWidgetSrcdoc,
  clampWidgetHeight,
  extractThemeCssTokens,
  isAllowedWidgetCapability,
  type WidgetCapabilityV4,
  type WidgetClientPortMessageV4,
  type WidgetHostPortMessageV4,
} from "./widget-bridge"

export type WidgetWriteResultV4 = {
  status: string
  record?: SpaceRecord
  task?: unknown
  message?: string
}

export type WidgetActionExecuteResultV4 = {
  status: "executed" | "awaiting_approval" | string
  result?: unknown
  task?: unknown
}

export type CustomWidgetPropsV4 = {
  spaceId: string
  cardId: string
  widgetId?: string
  title: string
  html: string
  heightMode?: "auto" | "fixed"
  minHeightPx?: number
  maxHeightPx?: number
  boundEntityIds: string[]
  capabilities: WidgetCapabilityV4[]
  readOnly?: boolean
  themeKey?: string
  recordsByEntity?: Record<string, SpaceRecord[]>
  queries?: Record<string, QueryResult>
  onListRecords?: (params: {
    entityId: string
    filter?: unknown
    limit?: number
  }) => Promise<SpaceRecord[]> | SpaceRecord[]
  onCreateRecord?: (
    entityId: string,
    values: Record<string, unknown>,
  ) => Promise<WidgetWriteResultV4>
  onUpdateRecord?: (
    entityId: string,
    recordId: string,
    values: Record<string, unknown>,
    expectedVersion?: number,
  ) => Promise<WidgetWriteResultV4>
  onDeleteRecord?: (
    entityId: string,
    recordId: string,
  ) => Promise<{ status?: string; deletedId?: string } | void>
  onRunQuery?: (queryId: string) => Promise<QueryResult>
  onWidgetAction?: (input: {
    requestId: string
    actionKind: string
    title: string
    summary?: string
    payload: Record<string, unknown>
  }) => Promise<WidgetActionExecuteResultV4>
  subscribeRecordsUpdated?: (
    listener: (payload: { entityId: string }) => void,
  ) => () => void
  useSrcdocFallback?: boolean
}

export type CustomWidgetFrameProps = CustomWidgetPropsV4

type PendingActionPrompt = {
  callId: string
  requestId: string
  title: string
  summary: string
  actionKind: string
  payload: Record<string, unknown>
}

function RequestActionModal({
  open,
  cardTitle,
  pendingAction,
  busy,
  errorText,
  onConfirm,
  onCancel,
}: {
  open: boolean
  cardTitle: string
  pendingAction: PendingActionPrompt | null
  busy: boolean
  errorText: string
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) {
          onCancel()
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop
          className="fixed inset-0 z-50"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 130,
            backgroundColor: "rgba(15, 29, 58, 0.52)",
            backdropFilter: "blur(4px)",
          }}
        />
        <Dialog.Popup
          className="z-50"
          style={{
            position: "fixed",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            width: "min(460px, calc(100vw - 24px))",
            maxHeight: "88vh",
            zIndex: 131,
            backgroundColor: "var(--sm-surface, #FFFFFF)",
            color: "var(--sm-ink, #0F1D3A)",
            border: "1px solid var(--sm-border, #E4DED2)",
            borderRadius: "20px",
            boxShadow: "0 24px 60px rgba(15, 29, 58, 0.24)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          <header
            style={{
              padding: "18px 22px 14px",
              borderBottom: "1px solid var(--sm-border, #E4DED2)",
              backgroundColor: "var(--sm-surface, #FFFFFF)",
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: "12px",
            }}
          >
            <div>
              <span
                style={{
                  display: "block",
                  fontSize: "0.72rem",
                  fontWeight: 700,
                  letterSpacing: "0.04em",
                  textTransform: "uppercase",
                  color: "var(--sm-ink-muted, #53627A)",
                  marginBottom: "3px",
                }}
              >
                {cardTitle || "Live Card"}
              </span>
              <Dialog.Title
                style={{
                  margin: 0,
                  fontSize: "1.08rem",
                  fontWeight: 700,
                  color: "var(--sm-ink, #0F1D3A)",
                }}
              >
                Confirm action
              </Dialog.Title>
            </div>
            <Dialog.Close
              render={
                <button
                  type="button"
                  className="v3-icon-btn"
                  aria-label="Close"
                  disabled={busy}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              }
            />
          </header>

          <div
            className="max-h-[88vh] overflow-y-auto"
            style={{
              padding: "18px 22px",
              display: "flex",
              flexDirection: "column",
              gap: "12px",
            }}
          >
            {pendingAction && (
              <>
                <div
                  style={{
                    fontSize: "0.95rem",
                    fontWeight: 700,
                    color: "var(--sm-ink, #0F1D3A)",
                  }}
                >
                  {pendingAction.title}
                </div>
                <Dialog.Description
                  style={{
                    margin: 0,
                    fontSize: "0.88rem",
                    lineHeight: 1.55,
                    color: "var(--sm-ink-muted, #53627A)",
                  }}
                >
                  {pendingAction.summary ||
                    "Review this change before applying it to your Space."}
                </Dialog.Description>
              </>
            )}

            {errorText && (
              <div
                role="alert"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "10px 12px",
                  borderRadius: "12px",
                  background: "var(--v3-danger-bg, #FEF3F2)",
                  border: "1px solid #F5BFB9",
                  color: "var(--v3-danger, #B42318)",
                  fontSize: "0.83rem",
                  fontWeight: 600,
                }}
              >
                <AlertCircle size={15} aria-hidden="true" />
                <span>{errorText}</span>
              </div>
            )}
          </div>

          <footer
            style={{
              padding: "14px 22px",
              borderTop: "1px solid var(--sm-border, #E4DED2)",
              backgroundColor: "var(--sm-surface, #FFFFFF)",
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: "10px",
            }}
          >
            <button
              type="button"
              className="v3-btn v3-btn--ghost"
              disabled={busy}
              onClick={onCancel}
            >
              Cancel
            </button>
            <button
              type="button"
              className="v3-btn v3-btn--primary"
              disabled={busy}
              onClick={onConfirm}
            >
              {busy ? (
                <>
                  <LoaderCircle className="v3-spin" size={15} aria-hidden="true" />
                  <span>Confirming…</span>
                </>
              ) : (
                <>
                  <Check size={15} aria-hidden="true" />
                  <span>Confirm</span>
                </>
              )}
            </button>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function SandboxedLiveCardInstance(
  props: CustomWidgetPropsV4 & { srcdoc: string },
) {
  const {
    title,
    srcdoc,
    minHeightPx = 240,
    maxHeightPx = 960,
    boundEntityIds,
    themeKey,
    recordsByEntity,
    onWidgetAction,
    subscribeRecordsUpdated,
    useSrcdocFallback = false,
  } = props

  const clampedInitialHeight = clampWidgetHeight(minHeightPx, minHeightPx, maxHeightPx)
  const [heightPx, setHeightPx] = useState<number>(clampedInitialHeight)
  const [revealed, setRevealed] = useState(false)
  const [pendingAction, setPendingAction] = useState<PendingActionPrompt | null>(null)
  const [actionBusy, setActionBusy] = useState(false)
  const [actionError, setActionError] = useState("")

  const containerRef = useRef<HTMLDivElement>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const portRef = useRef<MessagePort | null>(null)
  const connectedWindowRef = useRef<Window | null>(null)
  const pendingActionRef = useRef<PendingActionPrompt | null>(null)
  const prevRecordsRef = useRef<Record<string, SpaceRecord[]> | undefined>(recordsByEntity)
  const prevThemeKeyRef = useRef<string | undefined>(themeKey)
  const latestPropsRef = useRef(props)

  useEffect(() => {
    latestPropsRef.current = props
    pendingActionRef.current = pendingAction
  })

  const postToPort = (message: WidgetHostPortMessageV4) => {
    const port = portRef.current
    if (!port) return
    try {
      port.postMessage(message)
    } catch {
      // Ignore closed channel posts during teardown
    }
  }

  // Fallback reveal timer so slow static Live Cards still appear without flash.
  useEffect(() => {
    if (revealed) return
    const timer = window.setTimeout(() => {
      setRevealed(true)
      postToPort({ kind: "reveal" })
    }, 4000)
    return () => window.clearTimeout(timer)
  }, [revealed])

  // Private MessageChannel handshake and typed host-enforced RPC dispatcher.
  useEffect(() => {
    const sendRpcSuccess = (callId: string, result: unknown) => {
      postToPort({ kind: "rpc-response", callId, ok: true, result })
    }

    const sendRpcError = (callId: string, error: string) => {
      postToPort({ kind: "rpc-response", callId, ok: false, error })
    }

    const handleRpc = async (
      callId: string,
      method: string,
      params: Record<string, unknown>,
    ) => {
      const current = latestPropsRef.current
      const isReadOnly = Boolean(current.readOnly)
      const caps = current.capabilities
      const allowedEntities = Array.isArray(current.boundEntityIds)
        ? current.boundEntityIds
        : []

      const assertEntityBound = (entityId: string) => {
        if (!entityId || !allowedEntities.includes(entityId)) {
          throw new Error("This Live Card isn’t connected to that list.")
        }
      }

      if (method === "listRecords") {
        if (!isAllowedWidgetCapability(caps, "read", isReadOnly)) {
          throw new Error("Reading entries is not enabled for this Live Card.")
        }
        const entityId = String(params.entityId ?? "")
        assertEntityBound(entityId)

        if (current.onListRecords) {
          const rows = await current.onListRecords({
            entityId,
            filter: params.filter,
            limit: typeof params.limit === "number" ? params.limit : undefined,
          })
          return Array.isArray(rows) ? rows : []
        }

        const localRows = (current.recordsByEntity?.[entityId] ?? []).filter(
          (row) => !row.archived,
        )
        const limit = typeof params.limit === "number" && params.limit > 0 ? params.limit : localRows.length
        return localRows.slice(0, limit)
      }

      if (method === "createRecord") {
        if (!isAllowedWidgetCapability(caps, "write", isReadOnly)) {
          throw new Error("This Live Card is view-only.")
        }
        const entityId = String(params.entityId ?? "")
        assertEntityBound(entityId)
        if (!current.onCreateRecord) {
          throw new Error("Adding entries isn’t available right now.")
        }
        const values =
          params.values && typeof params.values === "object"
            ? (params.values as Record<string, unknown>)
            : {}
        return await current.onCreateRecord(entityId, values)
      }

      if (method === "updateRecord") {
        if (!isAllowedWidgetCapability(caps, "write", isReadOnly)) {
          throw new Error("This Live Card is view-only.")
        }
        const entityId = String(params.entityId ?? "")
        assertEntityBound(entityId)
        const recordId = String(params.recordId ?? "")
        if (!recordId) {
          throw new Error("Choose an entry to update first.")
        }
        if (!current.onUpdateRecord) {
          throw new Error("Updating entries isn’t available right now.")
        }
        const values =
          params.values && typeof params.values === "object"
            ? (params.values as Record<string, unknown>)
            : {}
        const expectedVersion =
          typeof params.expectedVersion === "number" ? params.expectedVersion : undefined
        return await current.onUpdateRecord(entityId, recordId, values, expectedVersion)
      }

      if (method === "deleteRecord") {
        if (!isAllowedWidgetCapability(caps, "write", isReadOnly)) {
          throw new Error("This Live Card is view-only.")
        }
        const entityId = String(params.entityId ?? "")
        assertEntityBound(entityId)
        const recordId = String(params.recordId ?? "")
        if (!recordId) {
          throw new Error("Choose an entry to remove first.")
        }
        if (!current.onDeleteRecord) {
          throw new Error("Removing entries isn’t available right now.")
        }
        const res = await current.onDeleteRecord(entityId, recordId)
        return res ?? { status: "deleted", deletedId: recordId }
      }

      if (method === "runQuery") {
        if (!isAllowedWidgetCapability(caps, "read", isReadOnly)) {
          throw new Error("Reading summaries is not enabled for this Live Card.")
        }
        const queryId = String(params.queryId ?? "")
        if (!queryId) {
          throw new Error("Specify which summary to check.")
        }
        if (current.onRunQuery) {
          return await current.onRunQuery(queryId)
        }
        const localResult = current.queries?.[queryId]
        if (localResult) {
          return localResult
        }
        throw new Error("That summary isn’t available in this Live Card.")
      }

      if (method === "requestAction") {
        if (!isAllowedWidgetCapability(caps, "request_action", isReadOnly)) {
          throw new Error("This Live Card is view-only.")
        }
        const payload =
          params.payload && typeof params.payload === "object"
            ? (params.payload as Record<string, unknown>)
            : {}
        if (payload.entityId !== undefined && payload.entityId !== null && payload.entityId !== "") {
          assertEntityBound(String(payload.entityId))
        }
        if (pendingActionRef.current) {
          throw new Error("Finish the current confirmation first.")
        }
        setActionError("")
        setPendingAction({
          callId,
          requestId: String(params.requestId ?? `req_${Date.now()}`),
          title: String(params.title ?? "Confirm action"),
          summary: String(params.summary ?? ""),
          actionKind: String(params.actionKind ?? "action"),
          payload,
        })
        return undefined
      }

      throw new Error("That action isn’t supported by this Live Card.")
    }

    const handlePortMessage = (event: MessageEvent<WidgetClientPortMessageV4>) => {
      const msg = event.data
      if (!msg || typeof msg !== "object") return

      if (msg.kind === "ready") {
        setRevealed(true)
        return
      }

      if (msg.kind === "height") {
        const current = latestPropsRef.current
        if ((current.heightMode ?? "auto") === "fixed") return
        const next = clampWidgetHeight(
          msg.value,
          current.minHeightPx ?? 240,
          current.maxHeightPx ?? 960,
        )
        setHeightPx((prev) => (prev === next ? prev : next))
        return
      }

      if (msg.kind === "rpc" && msg.callId && msg.method) {
        void handleRpc(msg.callId, msg.method, msg.params ?? {})
          .then((result) => {
            if (msg.method !== "requestAction") {
              sendRpcSuccess(msg.callId, result)
            }
          })
          .catch((err) => {
            const message =
              err instanceof Error && err.message
                ? err.message
                : "Could not complete that request."
            sendRpcError(msg.callId, message)
          })
      }
    }

    const handleWindowMessage = (event: MessageEvent) => {
      const iframeWindow = iframeRef.current?.contentWindow
      if (!iframeWindow || event.source !== iframeWindow) return
      const data = event.data as { type?: unknown; sandbox?: unknown } | null
      if (!data || data.type !== "sm-widget-ready") return

      if (data.sandbox === true) {
        const channel = new MessageChannel()
        const themeTokens = extractThemeCssTokens(containerRef.current)
        channel.port1.start()
        iframeWindow.postMessage(
          { type: "sm-widget-connect", themeTokens },
          "*",
          [channel.port2],
        )
        channel.port1.postMessage({
          kind: "init",
          html: latestPropsRef.current.srcdoc,
          themeTokens,
        } satisfies WidgetHostPortMessageV4)
        return
      }

      if (connectedWindowRef.current === iframeWindow && portRef.current) return

      if (portRef.current) {
        try {
          portRef.current.close()
        } catch {
          // Ignore close errors
        }
      }

      const channel = new MessageChannel()
      connectedWindowRef.current = iframeWindow
      portRef.current = channel.port1
      channel.port1.onmessage = handlePortMessage
      channel.port1.start()

      const themeTokens = extractThemeCssTokens(containerRef.current)
      iframeWindow.postMessage(
        { type: "sm-widget-connect", themeTokens },
        "*",
        [channel.port2],
      )
    }

    window.addEventListener("message", handleWindowMessage)
    return () => {
      window.removeEventListener("message", handleWindowMessage)
      connectedWindowRef.current = null
      if (portRef.current) {
        try {
          portRef.current.close()
        } catch {
          // Ignore cleanup errors
        }
        portRef.current = null
      }
    }
  }, [])

  // Forward optional external subscription notifications (e.g. Realtime) into the Live Card.
  useEffect(() => {
    if (!subscribeRecordsUpdated) return
    return subscribeRecordsUpdated((payload) => {
      const entityId = payload?.entityId ?? ""
      if (
        boundEntityIds.length === 0 ||
        !entityId ||
        boundEntityIds.includes(entityId)
      ) {
        postToPort({ kind: "records-updated", entityId })
      }
    })
  }, [subscribeRecordsUpdated, boundEntityIds])

  // Forward reactive recordsByEntity updates into the Live Card without reloading it.
  useEffect(() => {
    const prev = prevRecordsRef.current
    prevRecordsRef.current = recordsByEntity
    if (!prev || prev === recordsByEntity) return

    if (boundEntityIds.length === 0) {
      postToPort({ kind: "records-updated", entityId: "" })
      return
    }
    for (const eid of boundEntityIds) {
      if (prev[eid] !== recordsByEntity?.[eid]) {
        postToPort({ kind: "records-updated", entityId: eid })
      }
    }
  }, [recordsByEntity, boundEntityIds])

  // Forward Space theme changes into the Live Card cleanly over the private channel.
  useEffect(() => {
    if (prevThemeKeyRef.current === themeKey) return
    prevThemeKeyRef.current = themeKey
    const themeTokens = extractThemeCssTokens(containerRef.current)
    postToPort({ kind: "theme", themeTokens })
  }, [themeKey])

  const handleConfirmPendingAction = async () => {
    if (!pendingAction || actionBusy) return
    setActionBusy(true)
    setActionError("")
    try {
      if (!onWidgetAction) {
        postToPort({
          kind: "rpc-response",
          callId: pendingAction.callId,
          ok: true,
          result: { status: "approved" },
        })
        setPendingAction(null)
        return
      }
      const res = await onWidgetAction({
        requestId: pendingAction.requestId,
        actionKind: pendingAction.actionKind,
        title: pendingAction.title,
        summary: pendingAction.summary,
        payload: pendingAction.payload,
      })
      const mappedStatus =
        res.status === "awaiting_approval" ? "awaiting_approval" : "approved"
      postToPort({
        kind: "rpc-response",
        callId: pendingAction.callId,
        ok: true,
        result: {
          status: mappedStatus,
          result: res.result,
          task: res.task,
        },
      })
      setPendingAction(null)
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Could not complete that action right now."
      setActionError(msg)
    } finally {
      setActionBusy(false)
    }
  }

  const handleCancelPendingAction = () => {
    if (!pendingAction || actionBusy) return
    postToPort({
      kind: "rpc-response",
      callId: pendingAction.callId,
      ok: true,
      result: { status: "cancelled" },
    })
    setActionError("")
    setPendingAction(null)
  }

  return (
    <div
      ref={containerRef}
      style={{
        position: "relative",
        width: "100%",
        height: `${heightPx}px`,
        minHeight: `${clampWidgetHeight(minHeightPx, minHeightPx, maxHeightPx)}px`,
        borderRadius: "14px",
        overflow: "hidden",
        border: "1px solid var(--sm-border, #E4DED2)",
        background: "var(--sm-surface, #FFFFFF)",
        transition: "height 160ms ease",
      }}
    >
      {!revealed && (
        <div
          aria-live="polite"
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 2,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "10px",
            padding: "20px",
            background: "var(--sm-surface-subtle, #F5EFEB)",
            color: "var(--sm-ink-muted, #53627A)",
          }}
        >
          <Sparkles
            size={20}
            style={{ color: "var(--sm-accent, #FF8A00)" }}
            aria-hidden="true"
          />
          <span style={{ fontSize: "0.86rem", fontWeight: 600 }}>
            Opening {title || "Live Card"}…
          </span>
        </div>
      )}

      <iframe
        ref={iframeRef}
        title={title || "Live Card"}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        {...(useSrcdocFallback ? { srcDoc: srcdoc } : { src: WIDGET_SANDBOX_PATH })}
        style={{
          display: "block",
          width: "100%",
          height: "100%",
          border: 0,
          background: "transparent",
          opacity: revealed ? 1 : 0,
          transition: "opacity 160ms ease",
        }}
      />

      <RequestActionModal
        open={Boolean(pendingAction)}
        cardTitle={title}
        pendingAction={pendingAction}
        busy={actionBusy}
        errorText={actionError}
        onConfirm={() => void handleConfirmPendingAction()}
        onCancel={handleCancelPendingAction}
      />
    </div>
  )
}

/**
 * Isolated Live Card host mounting validated self-contained HTML with zero host storage/DOM access,
 * calm zero-flash reveal, bound entity/capability enforcement, and native action confirmation.
 */
export function CustomWidgetFrame(props: CustomWidgetPropsV4) {
  const { html, minHeightPx = 240, spaceId, cardId, widgetId } = props

  const srcdoc = useMemo(() => {
    const hostElement =
      typeof document !== "undefined"
        ? document.querySelector(".v3-desk") ?? document.documentElement
        : null
    const initialTokens = extractThemeCssTokens(hostElement)
    return buildSandboxedWidgetSrcdoc({
      html,
      themeTokens: initialTokens,
      minHeightPx,
    })
  }, [html, minHeightPx])

  return (
    <SandboxedLiveCardInstance
      key={`${spaceId}:${cardId}:${widgetId ?? ""}:${srcdoc}`}
      {...props}
      srcdoc={srcdoc}
    />
  )
}
