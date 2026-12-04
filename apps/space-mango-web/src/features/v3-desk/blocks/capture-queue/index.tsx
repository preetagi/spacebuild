import { useMemo, useState, type FormEvent } from "react"
import { CheckCircle2, Clock, Inbox, Plus, Tag, UserCheck } from "lucide-react"
import type { SpaceBlockFor, SpaceEntityDefinition } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"
import { applyViewFilter, canWriteAccess, pickPrimaryLabelField } from "../shared/formatters"
import type { SpaceRecord } from "../../desk/ui-types"

export type CaptureQueueTriageOption = {
  value: string
  label: string
  isClassify?: boolean
  isResolve?: boolean
}

/**
 * Resolves unclassified status and triage action options dynamically from the bound entity schema (`options`).
 */
export function resolveCaptureQueueStatuses(
  entity: SpaceEntityDefinition | undefined,
  statusFieldId: string,
  props: {
    unclassifiedStatus?: string
    deferredStatus?: string
    resolvedStatus?: string
  },
): { unclassifiedValue: string; triageOptions: CaptureQueueTriageOption[] } {
  const statusField = entity?.fields?.[statusFieldId]
  const schemaOptions = Array.isArray(statusField?.options)
    ? statusField.options.map((o) => String(o).trim()).filter(Boolean)
    : []

  const unclassifiedValue = props.unclassifiedStatus ?? schemaOptions[0] ?? "Inbox"

  if (schemaOptions.length > 0) {
    const filtered = schemaOptions.filter(
      (opt) => opt.toLowerCase() !== unclassifiedValue.toLowerCase(),
    )
    if (filtered.length > 0) {
      return {
        unclassifiedValue,
        triageOptions: filtered.map((opt, idx) => ({
          value: opt,
          label: opt,
          isClassify: idx === 0,
          isResolve: idx === filtered.length - 1,
        })),
      }
    }
  }

  const deferredStatus = props.deferredStatus ?? "Deferred"
  const resolvedStatus = props.resolvedStatus ?? "Resolved"
  return {
    unclassifiedValue,
    triageOptions: [
      { value: "Triaged", label: "Classify", isClassify: true },
      { value: "Assigned", label: "Assign" },
      { value: deferredStatus, label: "Defer" },
      { value: resolvedStatus, label: "Resolve", isResolve: true },
    ],
  }
}

export default function CaptureQueueBlock({
  block,
  document,
  access,
  effectiveReadOnly,
  recordsByEntity,
  resolvedViewFilter,
  onCreateRecord,
  onUpdateRecord,
  openRowDetail,
}: BlockComponentProps<SpaceBlockFor<"capture-queue">>) {
  const entity = document.entities[block.props.entityId]
  const writable = canWriteAccess(access, effectiveReadOnly)
  const statusFieldId = block.props.statusFieldId
  const { unclassifiedValue, triageOptions } = resolveCaptureQueueStatuses(
    entity,
    statusFieldId,
    block.props,
  )
  const titleFieldId = pickPrimaryLabelField(entity, [block.props.titleFieldId])
  const categoryFieldId = block.props.categoryFieldId

  const [quickText, setQuickText] = useState("")
  const [filterMode, setFilterMode] = useState<"unclassified" | "all">("unclassified")
  const [busyId, setBusyId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [errorMsg, setErrorMsg] = useState("")

  const allActive = useMemo(() => {
    const active = (recordsByEntity[block.props.entityId] ?? []).filter((r) => !r.archived)
    return applyViewFilter(active, resolvedViewFilter, entity)
  }, [recordsByEntity, block.props.entityId, resolvedViewFilter, entity])

  const unclassifiedRecords = useMemo(() => {
    return allActive.filter((r) => {
      const val = String(r.values[statusFieldId] ?? "").trim()
      return !val || val.toLowerCase() === unclassifiedValue.toLowerCase()
    })
  }, [allActive, statusFieldId, unclassifiedValue])

  const visibleRecords = filterMode === "unclassified" ? unclassifiedRecords : allActive

  if (!entity) {
    return (
      <div className="v3-block-empty" role="status">
        Capture Queue is waiting for a configured inbox entity
      </div>
    )
  }

  async function handleQuickCapture(e: FormEvent) {
    e.preventDefault()
    if (!writable || !quickText.trim()) return
    setCreating(true)
    setErrorMsg("")
    try {
      const payload: Record<string, unknown> = {
        [statusFieldId]: unclassifiedValue,
      }
      if (titleFieldId) payload[titleFieldId] = quickText.trim()
      await onCreateRecord(block.props.entityId, payload)
      setQuickText("")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not capture item")
    } finally {
      setCreating(false)
    }
  }

  async function applyTriage(rec: SpaceRecord, nextStatus: string, extra: Record<string, unknown> = {}) {
    if (!writable) return
    setBusyId(rec.id)
    setErrorMsg("")
    try {
      const version = rec.recordVersion ?? (rec as { version?: number }).version
      await onUpdateRecord(
        block.props.entityId,
        rec.id,
        {
          [statusFieldId]: nextStatus,
          ...extra,
        },
        version,
      )
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update item (check for concurrent edits).")
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--sm-border)] bg-[var(--sm-surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Inbox size={16} strokeWidth={1.5} className="text-[var(--sm-ink-muted)]" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[var(--sm-ink)]">{block.props.title || "Capture & Review Queue"}</h3>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-surface-subtle)] p-1 text-xs">
          <button
            type="button"
            className={`rounded-md px-3 py-1 font-medium tabular-nums ${
              filterMode === "unclassified"
                ? "bg-[var(--sm-surface)] text-[var(--sm-ink)]"
                : "text-[var(--sm-ink-muted)]"
            }`}
            onClick={() => setFilterMode("unclassified")}
          >
            Unclassified ({unclassifiedRecords.length})
          </button>
          <button
            type="button"
            className={`rounded-md px-3 py-1 font-medium tabular-nums ${
              filterMode === "all"
                ? "bg-[var(--sm-surface)] text-[var(--sm-ink)]"
                : "text-[var(--sm-ink-muted)]"
            }`}
            onClick={() => setFilterMode("all")}
          >
            All ({allActive.length})
          </button>
        </div>
      </div>

      {writable && (
        <form onSubmit={(e) => void handleQuickCapture(e)} className="flex gap-2">
          <input
            type="text"
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
            placeholder="Quick capture a note, task, or link"
            aria-label="Quick capture input"
            disabled={creating}
            className="flex-1 rounded-lg border border-[var(--sm-border-strong)] bg-[var(--sm-surface)] px-3 py-2 text-sm text-[var(--sm-ink)] placeholder:text-[var(--sm-ink-muted)] focus:border-[var(--sm-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--v3-focus)]"
          />
          <button
            type="submit"
            disabled={creating || !quickText.trim()}
            className="v3-btn v3-btn--primary inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold"
          >
            <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
            Capture
          </button>
        </form>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-[var(--v3-danger)] bg-[var(--v3-danger-bg)] px-3 py-2 text-xs text-[var(--v3-danger)]"
        >
          {errorMsg}
        </div>
      )}

      {visibleRecords.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--sm-border)] p-6 text-center text-xs text-[var(--sm-ink-muted)]">
          {filterMode === "unclassified" ? "Inbox zero — all items have been triaged" : "No items captured yet"}
        </div>
      ) : (
        <ul className="divide-y divide-[var(--sm-border)]" role="list">
          {visibleRecords.map((rec) => {
            const label = titleFieldId ? String(rec.values[titleFieldId] ?? "Untitled item") : rec.id
            const status = String(rec.values[statusFieldId] ?? unclassifiedValue)
            const isBusy = busyId === rec.id
            return (
              <li key={rec.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => openRowDetail(block.props.entityId, rec)}
                >
                  <div className="truncate text-sm font-medium text-[var(--sm-ink)] hover:underline">{label}</div>
                  <div className="text-xs text-[var(--sm-ink-muted)]">Status: {status}</div>
                </button>
                {writable && (
                  <div className="flex flex-wrap items-center gap-1">
                    {triageOptions.map((opt) => {
                      const extra =
                        opt.isClassify && categoryFieldId
                          ? { [categoryFieldId]: "Classified" }
                          : {}
                      const Icon = opt.isResolve
                        ? CheckCircle2
                        : opt.isClassify
                          ? Tag
                          : opt.label.toLowerCase().includes("defer")
                            ? Clock
                            : UserCheck
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          disabled={isBusy}
                          className={
                            opt.isResolve
                              ? "inline-flex items-center gap-1 rounded-md border border-[var(--v3-success)] bg-[var(--v3-success-bg)] px-2 py-1 text-xs font-medium text-[var(--v3-success)] hover:opacity-90"
                              : "inline-flex items-center gap-1 rounded-md border border-[var(--sm-border)] bg-[var(--sm-surface)] px-2 py-1 text-xs font-medium text-[var(--sm-ink)] hover:bg-[var(--sm-surface-subtle)]"
                          }
                          onClick={() => void applyTriage(rec, opt.value, extra)}
                        >
                          <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
