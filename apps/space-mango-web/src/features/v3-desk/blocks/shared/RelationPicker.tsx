import { useCallback, useEffect, useState } from "react"
import { Link2, Trash2 } from "lucide-react"
import type { SpaceRecord } from "../../desk/ui-types"
import {
  createRecordLinkApi,
  deleteRecordLinkApi,
  listRecordLinksApi,
  type RelationLinkItem,
} from "../../api-extensions"

export type RelationPickerProps = {
  spaceId: string
  recordId: string
  fieldId?: string
  readOnly?: boolean
  actorId?: string
  candidateRecords?: SpaceRecord[]
  onOpenLinkedRecord?: (entityId: string, recordId: string) => void
}

function summarizeValues(values?: Record<string, unknown>, fallback = "Linked record"): string {
  if (!values) return fallback
  for (const val of Object.values(values)) {
    if (typeof val === "string" && val.trim()) return val.trim().slice(0, 60)
  }
  return fallback
}

export function RelationPicker({
  spaceId,
  recordId,
  fieldId = "related",
  readOnly = false,
  actorId,
  candidateRecords = [],
  onOpenLinkedRecord,
}: RelationPickerProps) {
  const [links, setLinks] = useState<RelationLinkItem[]>([])
  const [selectedTargetId, setSelectedTargetId] = useState("")
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState("")

  const loadLinks = useCallback(async () => {
    if (!spaceId || !recordId) return
    try {
      const res = await listRecordLinksApi(spaceId, recordId, actorId)
      setLinks(res.links)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load linked records.")
    }
  }, [spaceId, recordId, actorId])

  useEffect(() => {
    if (!spaceId || !recordId) return
    let cancelled = false
    listRecordLinksApi(spaceId, recordId, actorId)
      .then((res) => {
        if (!cancelled) setLinks(res.links)
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : "Could not load linked records.")
      })
    return () => {
      cancelled = true
    }
  }, [spaceId, recordId, actorId])

  async function handleAddLink() {
    if (readOnly || !selectedTargetId || busy) return
    setBusy(true)
    setErrorMsg("")
    try {
      await createRecordLinkApi(spaceId, { sourceRecordId: recordId, fieldId, targetRecordId: selectedTargetId }, actorId)
      setSelectedTargetId("")
      await loadLinks()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not link record.")
    } finally {
      setBusy(false)
    }
  }

  async function handleRemoveLink(linkId: string) {
    if (readOnly || busy) return
    setBusy(true)
    setErrorMsg("")
    try {
      await deleteRecordLinkApi(spaceId, linkId, actorId)
      setLinks((prev) => prev.filter((l) => l.id !== linkId))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not unlink record.")
    } finally {
      setBusy(false)
    }
  }

  const availableCandidates = candidateRecords.filter(
    (c) => c.id !== recordId && !c.archived && !links.some((l) => l.targetRecordId === c.id),
  )

  return (
    <section className="flex flex-col gap-2 rounded-xl border border-[var(--sm-border)] bg-[var(--sm-surface-subtle)] p-3">
      <div className="flex items-center gap-2 text-xs font-semibold text-[var(--sm-ink)]">
        <Link2 size={16} strokeWidth={1.5} className="text-[var(--sm-ink-muted)]" aria-hidden="true" />
        <span>Related records ({links.length})</span>
      </div>

      {errorMsg && (
        <div role="alert" className="text-xs text-[var(--v3-danger)]">
          {errorMsg}
        </div>
      )}

      {links.length === 0 ? (
        <p className="text-xs text-[var(--sm-ink-muted)]">No linked records yet</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {links.map((link) => (
            <li
              key={link.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-surface)] px-3 py-2 text-xs"
            >
              <button
                type="button"
                className="truncate text-left font-medium text-[var(--sm-ink)] hover:text-[var(--sm-accent)] hover:underline"
                onClick={() => onOpenLinkedRecord?.(link.targetEntityId, link.targetRecordId)}
              >
                {summarizeValues(link.targetSummary, link.targetRecordId)}
              </button>
              {!readOnly && (
                <button
                  type="button"
                  aria-label="Unlink record"
                  disabled={busy}
                  onClick={() => void handleRemoveLink(link.id)}
                  className="text-[var(--sm-ink-muted)] hover:text-[var(--v3-danger)]"
                >
                  <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {!readOnly && availableCandidates.length > 0 && (
        <div className="flex items-center gap-2 pt-1">
          <select
            value={selectedTargetId}
            onChange={(e) => setSelectedTargetId(e.target.value)}
            aria-label="Choose record to link"
            className="flex-1 rounded-lg border border-[var(--sm-border-strong)] bg-[var(--sm-surface)] px-2 py-1 text-xs text-[var(--sm-ink)]"
          >
            <option value="">Link another record</option>
            {availableCandidates.slice(0, 40).map((c) => (
              <option key={c.id} value={c.id}>
                {summarizeValues(c.values, c.id)}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy || !selectedTargetId}
            onClick={() => void handleAddLink()}
            className="rounded-lg bg-[var(--sm-ink)] px-3 py-1 text-xs font-medium text-[var(--sm-bg)] hover:opacity-90 disabled:opacity-50"
          >
            Link
          </button>
        </div>
      )}
    </section>
  )
}
