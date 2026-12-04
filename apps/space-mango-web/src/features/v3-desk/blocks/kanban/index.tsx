import { useMemo, useState, type FormEvent } from "react"
import { GripVertical, Plus } from "lucide-react"
import type { SpaceBlockFor } from "@space-mango/spec"
import type { SpaceRecord } from "../../desk/ui-types"
import {
  applyRequiredRecordDefaults,
  applyViewFilter,
  canWriteAccess,
  pickPrimaryLabelField,
  pickStatusField,
} from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

export default function KanbanBoardBlock({
  block,
  document,
  access,
  effectiveReadOnly,
  recordsByEntity,
  resolvedViewFilter,
  onCreateRecord,
  onUpdateRecord,
  openRowDetail,
}: BlockComponentProps<SpaceBlockFor<"kanban">>) {
  const entity = document.entities[block.props.entityId]
  const records = useMemo(() => {
    const active = (recordsByEntity[block.props.entityId] ?? []).filter((r) => !r.archived)
    return applyViewFilter(active, resolvedViewFilter, entity)
  }, [recordsByEntity, block.props.entityId, resolvedViewFilter, entity])

  const writable = canWriteAccess(access, effectiveReadOnly)
  const fieldIds = block.props.fieldIds || Object.keys(entity?.fields || {})
  const groupFieldId =
    block.props.groupFieldId ||
    block.props.groupByFieldId ||
    pickStatusField(entity) ||
    ""
  const groupField = entity?.fields[groupFieldId]
  const labelFieldId =
    block.props.titleFieldId ||
    block.props.labelFieldId ||
    pickPrimaryLabelField(entity, fieldIds.filter((f) => f !== groupFieldId)) ||
    fieldIds.find((f) => f !== groupFieldId) ||
    fieldIds[0]

  const columnsList = useMemo(() => {
    const opts =
      groupField?.options && groupField.options.length > 0
        ? groupField.options
        : ["To Do", "In Progress", "Done"]
    const extras = new Set(opts)
    for (const r of records) {
      const val = String(r.values[groupFieldId] || "").trim()
      if (val) extras.add(val)
    }
    return Array.from(extras)
  }, [groupField, records, groupFieldId])

  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragOverCol, setDragOverCol] = useState<string | null>(null)
  const [optimisticMoves, setOptimisticMoves] = useState<
    Record<string, { baseCol: unknown; nextCol: string }>
  >({})
  const [addingCol, setAddingCol] = useState<string | null>(null)
  const [draftByCol, setDraftByCol] = useState<Record<string, string>>({})
  const [creatingCol, setCreatingCol] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  if (!entity) {
    return (
      <div className="v3-block-empty" role="status">
        Board data is not configured yet
      </div>
    )
  }

  function getRecordColumn(rec: SpaceRecord): string {
    const serverVal = rec.values[groupFieldId]
    const optimistic = optimisticMoves[rec.id]
    if (optimistic && optimistic.baseCol === serverVal) {
      return optimistic.nextCol
    }
    return String(serverVal || columnsList[0])
  }

  async function moveRecordToColumn(rec: SpaceRecord, targetCol: string) {
    if (!writable || !groupFieldId) return
    const baseCol = rec.values[groupFieldId]
    setErrorMsg(null)
    setOptimisticMoves((prev) => ({
      ...prev,
      [rec.id]: { baseCol, nextCol: targetCol },
    }))
    try {
      const res = await onUpdateRecord(
        block.props.entityId,
        rec.id,
        { [groupFieldId]: targetCol },
        rec.recordVersion,
      )
      if (res.status === "awaiting_approval" && res.message) {
        setErrorMsg(res.message)
      }
    } catch (err) {
      setOptimisticMoves((prev) => {
        const next = { ...prev }
        delete next[rec.id]
        return next
      })
      setErrorMsg(err instanceof Error ? err.message : "Could not move item.")
    }
  }

  async function handleColumnAdd(event: FormEvent<HTMLFormElement>, col: string) {
    event.preventDefault()
    const trimmed = (draftByCol[col] ?? "").trim()
    if (!trimmed || !writable || !groupFieldId || !labelFieldId || creatingCol) return

    setCreatingCol(col)
    setErrorMsg(null)
    try {
      const payload = applyRequiredRecordDefaults(
        entity,
        { [labelFieldId]: trimmed, [groupFieldId]: col },
        trimmed,
        1,
      )
      await onCreateRecord(block.props.entityId, payload)
      setDraftByCol((prev) => ({ ...prev, [col]: "" }))
      setAddingCol(null)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not add item.")
    } finally {
      setCreatingCol(null)
    }
  }

  return (
    <div className="v3-kanban-block v3-kanban-board">
      {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}

      {errorMsg && (
        <p className="v3-inline-feedback v3-inline-feedback--error" role="alert">
          {errorMsg}
        </p>
      )}

      {records.length === 0 && (
        <div
          className="rounded-xl border border-[var(--sm-border)] bg-[var(--sm-surface-subtle)] px-4 py-3 text-sm text-[var(--sm-ink-muted)]"
          role="status"
        >
          No {entity.label.toLowerCase()} yet — use <strong>+ Add</strong> in any column to get started
        </div>
      )}

      <div className="v3-kanban-columns">
        {columnsList.map((col) => {
          const items = records.filter((r) => getRecordColumn(r) === col)
          const nextCol = columnsList[(columnsList.indexOf(col) + 1) % columnsList.length]
          const isDropActive = dragOverCol === col
          const isAddingHere = addingCol === col

          return (
            <div
              key={col}
              className="v3-kanban-col transition-colors"
              style={
                isDropActive
                  ? { borderColor: "var(--sm-accent)", backgroundColor: "var(--sm-surface-tinted)" }
                  : undefined
              }
              onDragOver={(e) => {
                if (!writable || columnsList.length < 2) return
                e.preventDefault()
                e.dataTransfer.dropEffect = "move"
                if (dragOverCol !== col) setDragOverCol(col)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDragOverCol((prev) => (prev === col ? null : prev))
                }
              }}
              onDrop={(e) => {
                e.preventDefault()
                setDragOverCol(null)
                const recId = e.dataTransfer.getData("text/plain") || draggingId
                setDraggingId(null)
                if (!writable || !recId || !groupFieldId) return
                const rec = records.find((r) => r.id === recId)
                if (!rec) return
                if (getRecordColumn(rec) === col) return
                void moveRecordToColumn(rec, col)
              }}
            >
              <div className="v3-kanban-col-head v3-kanban-col-header">
                <span>{col}</span>
                <span className="v3-badge-count tabular-nums">{items.length}</span>
              </div>

              <div className="v3-kanban-col-items flex flex-col gap-2">
                {items.length === 0 ? (
                  <p className="v3-muted-note" style={{ fontSize: "0.8rem" }}>
                    No items
                  </p>
                ) : (
                  items.map((item) => {
                    const titleText = labelFieldId
                      ? String(item.values[labelFieldId] ?? "Untitled")
                      : item.id
                    const isDragging = draggingId === item.id
                    return (
                      <div
                        key={item.id}
                        className="v3-kanban-item"
                        style={isDragging ? { opacity: 0.55 } : undefined}
                        draggable={writable && columnsList.length > 1}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", item.id)
                          e.dataTransfer.effectAllowed = "move"
                          setDraggingId(item.id)
                        }}
                        onDragEnd={() => {
                          setDraggingId(null)
                          setDragOverCol(null)
                        }}
                      >
                        <div className="flex items-start gap-2">
                          {writable && columnsList.length > 1 && (
                            <GripVertical
                              size={16}
                              strokeWidth={1.5}
                              className="mt-1 shrink-0 cursor-grab text-[var(--sm-ink-muted)]"
                              aria-hidden="true"
                            />
                          )}
                          <button
                            type="button"
                            className="v3-kanban-item-title flex-1"
                            onClick={() => openRowDetail(block.props.entityId, item)}
                          >
                            {titleText}
                          </button>
                        </div>
                        {writable && columnsList.length > 1 && (
                          <button
                            type="button"
                            className="v3-btn v3-btn--ghost-xs"
                            aria-label={`Move ${titleText} to ${nextCol}`}
                            onClick={() => void moveRecordToColumn(item, nextCol)}
                          >
                            Move → {nextCol}
                          </button>
                        )}
                      </div>
                    )
                  })
                )}
              </div>

              {writable && groupFieldId && labelFieldId && (
                isAddingHere ? (
                  <form
                    onSubmit={(e) => void handleColumnAdd(e, col)}
                    className="mt-1 flex flex-col gap-2"
                  >
                    <input
                      type="text"
                      value={draftByCol[col] ?? ""}
                      onChange={(e) =>
                        setDraftByCol((prev) => ({ ...prev, [col]: e.target.value }))
                      }
                      placeholder={`Add to ${col}`}
                      aria-label={`New item title for ${col}`}
                      autoFocus
                      disabled={creatingCol === col}
                      className="min-h-[36px] w-full rounded-lg border border-[var(--sm-border-strong)] bg-[var(--sm-surface)] px-3 py-1 text-xs text-[var(--sm-ink)] placeholder:text-[var(--sm-ink-muted)] focus:border-[var(--sm-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--v3-focus)]"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={creatingCol === col || !(draftByCol[col] ?? "").trim()}
                        className="v3-btn v3-btn--primary-xs"
                      >
                        {creatingCol === col ? "Adding" : "Add"}
                      </button>
                      <button
                        type="button"
                        disabled={creatingCol === col}
                        className="v3-btn v3-btn--ghost-xs"
                        onClick={() => setAddingCol(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <button
                    type="button"
                    aria-label={`Add item to ${col}`}
                    onClick={() => setAddingCol(col)}
                    className="mt-1 inline-flex min-h-[36px] w-full cursor-pointer items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--sm-border-strong)] bg-[var(--sm-surface-subtle)] px-2 py-1 text-xs font-semibold text-[var(--sm-ink)] transition-colors hover:border-[var(--sm-accent)] hover:bg-[var(--sm-surface-tinted)]"
                  >
                    <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span>Add</span>
                  </button>
                )
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
