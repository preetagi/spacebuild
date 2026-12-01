import { useState } from "react"
import { LoaderCircle, Plus } from "lucide-react"
import type { SpaceBlockFor } from "@space-mango/spec"
import { canWriteAccess, formatLocalDateKey } from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

export default function QuickLogBlock({
  block,
  document,
  access,
  effectiveReadOnly,
  onCreateRecord,
  onRecordCreated,
}: BlockComponentProps<SpaceBlockFor<"quick-log">>) {
  const [busy, setBusy] = useState(false)
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const writable = canWriteAccess(access, effectiveReadOnly)
  const entity = document.entities[block.props.entityId]
  const buttonText =
    block.props.buttonLabel || block.props.label || block.props.title || "Quick log"

  async function handleQuickTap() {
    if (!writable || busy || !entity) return
    setBusy(true)
    setStatusMsg(null)
    try {
      const payload: Record<string, unknown> = { ...(block.props.defaultValues ?? {}) }
      const todayStr = formatLocalDateKey(new Date())
      const nowIso = new Date().toISOString()

      if (block.props.fieldId && payload[block.props.fieldId] === undefined) {
        const f = entity.fields[block.props.fieldId]
        if (f && (f.type === "number" || f.type === "currency" || f.type === "progress")) {
          payload[block.props.fieldId] = block.props.increment ?? 1
        } else if (f?.type === "boolean") {
          payload[block.props.fieldId] = true
        }
      }

      for (const [fid, f] of Object.entries(entity.fields)) {
        if (payload[fid] !== undefined) continue
        if (f.type === "date") {
          payload[fid] = todayStr
        } else if (f.type === "datetime") {
          payload[fid] = nowIso
        } else if (f.required) {
          if (f.options && f.options.length > 0) payload[fid] = f.options[0]
          else if (f.type === "number" || f.type === "currency" || f.type === "progress") {
            payload[fid] = block.props.increment ?? 1
          } else if (f.type === "boolean") {
            payload[fid] = true
          } else {
            payload[fid] = buttonText
          }
        }
      }

      const res = await onCreateRecord(block.props.entityId, payload)
      setStatusMsg({
        ok: true,
        text:
          res.status === "awaiting_approval"
            ? res.message || "Sent for approval."
            : "Logged!",
      })
      onRecordCreated?.()
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Could not log right now.",
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="v3-quicklog-block">
      <div className="v3-quicklog-info">
        {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
        {block.props.description && (
          <p className="v3-quicklog-meta">{block.props.description}</p>
        )}
      </div>
      <div className="v3-quicklog-actions">
        <button
          type="button"
          className="v3-btn v3-btn--primary v3-quicklog-btn"
          disabled={!writable || busy || !entity}
          onClick={() => void handleQuickTap()}
        >
          {busy ? (
            <LoaderCircle className="v3-spin" size={16} aria-hidden="true" />
          ) : (
            <Plus size={16} aria-hidden="true" />
          )}
          <span>{busy ? "Logging…" : buttonText}</span>
        </button>
        {statusMsg && (
          <span
            role="status"
            className={`v3-quicklog-status ${
              statusMsg.ok ? "v3-quicklog-status--ok" : "v3-quicklog-status--err"
            }`}
          >
            {statusMsg.text}
          </span>
        )}
      </div>
    </div>
  )
}
