import { useMemo } from "react"
import type { SpaceBlockFor } from "@space-mango/spec"
import {
  applyViewFilter,
  formatDateDisplay,
  pickDateField,
  pickPrimaryLabelField,
  pickStatusField,
  statusToneClass,
  toDateKey,
} from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

export default function TimelineBlock({
  block,
  document,
  recordsByEntity,
  resolvedViewFilter,
  openRowDetail,
}: BlockComponentProps<SpaceBlockFor<"timeline">>) {
  const entity = document.entities[block.props.entityId]
  const records = useMemo(() => {
    const active = (recordsByEntity[block.props.entityId] ?? []).filter((r) => !r.archived)
    return applyViewFilter(active, resolvedViewFilter, entity)
  }, [recordsByEntity, block.props.entityId, resolvedViewFilter, entity])

  const startDateFieldId = pickDateField(entity, [
    block.props.startDateFieldId,
    block.props.dateFieldId,
  ])
  const endDateFieldId = block.props.endDateFieldId
  const titleFieldId = pickPrimaryLabelField(entity, [
    block.props.titleFieldId,
    block.props.labelFieldId,
    ...(block.props.fieldIds ?? []),
  ])
  const statusFieldId = pickStatusField(entity, [block.props.statusFieldId])

  const sortedRecords = useMemo(() => {
    return [...records].sort((a, b) => {
      const da = toDateKey(startDateFieldId ? a.values[startDateFieldId] : a.updatedAt)
      const db = toDateKey(startDateFieldId ? b.values[startDateFieldId] : b.updatedAt)
      if (!da && !db) return 0
      if (!da) return 1
      if (!db) return -1
      return da.localeCompare(db)
    })
  }, [records, startDateFieldId])

  if (!entity) {
    return (
      <div className="v3-block-empty" role="status">
        Timeline is waiting for its milestones.
      </div>
    )
  }

  return (
    <div className="v3-timeline-block">
      {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
      {sortedRecords.length === 0 ? (
        <div className="v3-table-empty" role="status">
          <p>No timeline milestones yet</p>
          <span>Add items with target dates to track phases here</span>
        </div>
      ) : (
        <ol className="v3-timeline-list">
          {sortedRecords.map((rec) => {
            const title = titleFieldId
              ? String(rec.values[titleFieldId] ?? entity.label)
              : entity.label
            const statusVal = statusFieldId ? rec.values[statusFieldId] : undefined
            const startRaw = startDateFieldId ? rec.values[startDateFieldId] : undefined
            const endRaw = endDateFieldId ? rec.values[endDateFieldId] : undefined
            const dateText = startRaw
              ? endRaw
                ? `${formatDateDisplay(startRaw)} → ${formatDateDisplay(endRaw)}`
                : formatDateDisplay(startRaw)
              : "Date not set"
            const noteEntry = Object.entries(entity.fields).find(
              ([fid, f]) => fid !== titleFieldId && f.type === "textarea",
            )
            const noteVal = noteEntry ? String(rec.values[noteEntry[0]] ?? "").trim() : ""

            return (
              <li key={rec.id} className="v3-timeline-item">
                <div className="v3-timeline-rail" aria-hidden="true">
                  <span className={`v3-timeline-dot ${statusToneClass(statusVal)}`} />
                </div>
                <button
                  type="button"
                  className="v3-timeline-card"
                  onClick={() => openRowDetail(block.props.entityId, rec)}
                >
                  <div className="v3-timeline-card-head">
                    <span className="v3-timeline-date tabular-nums">{dateText}</span>
                    {statusVal !== undefined && statusVal !== null && statusVal !== "" && (
                      <span className={`v3-status-pill ${statusToneClass(statusVal)}`}>
                        {String(statusVal)}
                      </span>
                    )}
                  </div>
                  <strong className="v3-timeline-title">{title}</strong>
                  {noteVal && <p className="v3-timeline-note">{noteVal}</p>}
                </button>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
