import { useMemo } from "react"
import type { SpaceBlockFor } from "@space-mango/spec"
import { applyViewFilter, canWriteAccess } from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

export default function KanbanBoardBlock({
  block,
  document,
  access,
  effectiveReadOnly,
  recordsByEntity,
  resolvedViewFilter,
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
  const groupFieldId = block.props.groupFieldId || block.props.groupByFieldId || ""
  const groupField = entity?.fields[groupFieldId]
  const labelFieldId =
    block.props.labelFieldId || fieldIds.find((f) => f !== groupFieldId) || fieldIds[0]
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

  if (!entity) return null

  return (
    <div className="v3-kanban-block">
      {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
      <div className="v3-kanban-columns">
        {columnsList.map((col) => {
          const items = records.filter(
            (r) => String(r.values[groupFieldId] || columnsList[0]) === col,
          )
          const nextCol = columnsList[(columnsList.indexOf(col) + 1) % columnsList.length]
          return (
            <div key={col} className="v3-kanban-col">
              <div className="v3-kanban-col-head">
                <span>{col}</span>
                <span className="v3-badge-count">{items.length}</span>
              </div>
              <div className="v3-kanban-col-items">
                {items.length === 0 ? (
                  <p className="v3-muted-note" style={{ fontSize: "0.8rem" }}>
                    Empty
                  </p>
                ) : (
                  items.map((item) => (
                    <div key={item.id} className="v3-kanban-item">
                      <button
                        type="button"
                        className="v3-kanban-item-title"
                        onClick={() => openRowDetail(block.props.entityId, item)}
                      >
                        {String(item.values[labelFieldId] ?? "Untitled")}
                      </button>
                      {writable && columnsList.length > 1 && (
                        <button
                          type="button"
                          className="v3-btn v3-btn--ghost-xs"
                          onClick={() =>
                            void onUpdateRecord(block.props.entityId, item.id, {
                              [groupFieldId]: nextCol,
                            })
                          }
                        >
                          Move → {nextCol}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
