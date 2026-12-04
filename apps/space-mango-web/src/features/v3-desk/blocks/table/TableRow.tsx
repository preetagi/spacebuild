import { ArrowRight, Check, Maximize2, Pencil, Trash2, X } from "lucide-react"
import type { SpaceEntityDefinition as EntitySpec } from "@space-mango/spec"
import type { SpaceRecord } from "../../desk/ui-types"
import { RichFieldInput } from "../shared/FieldInputs"
import { RecordCellDisplay } from "../shared/RecordCellDisplay"
import {
  formatCellValue,
  memberInitials,
  resolveRecordFieldValue,
  statusToneClass,
} from "../shared/formatters"
import type { BlockRendererProps } from "../shared/types"

type TableRowProps = {
  record: SpaceRecord
  entity: EntitySpec
  entityId: string
  fieldIds: string[]
  showAttribution?: boolean
  isEditing: boolean
  isDeleting: boolean
  isBusy: boolean
  editDraft: Record<string, unknown>
  setEditDraft: (updater: (prev: Record<string, unknown>) => Record<string, unknown>) => void
  allowEdit: boolean
  allowDelete: boolean
  allowRowDetail: boolean
  detailViewId?: string
  onOpenRow: (record: SpaceRecord) => void
  onOpenRowDetail: (entityId: string, record: SpaceRecord) => void
  onBeginEdit: (record: SpaceRecord) => void
  onSaveEdit: (record: SpaceRecord) => void
  onCancelEdit: () => void
  onRequestDelete: (recordId: string) => void
  onConfirmDelete: (recordId: string) => void
  onCancelDelete: () => void
  onUpdateRecord: BlockRendererProps["onUpdateRecord"]
}

export function TableRow({
  record,
  entity,
  entityId,
  fieldIds,
  showAttribution,
  isEditing,
  isDeleting,
  isBusy,
  editDraft,
  setEditDraft,
  allowEdit,
  allowDelete,
  allowRowDetail,
  detailViewId,
  onOpenRow,
  onOpenRowDetail,
  onBeginEdit,
  onSaveEdit,
  onCancelEdit,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
  onUpdateRecord,
}: TableRowProps) {
  const canClickRow = !isEditing && (allowRowDetail || Boolean(detailViewId))

  return (
    <tr
      className={canClickRow ? "v3-table-row--clickable" : undefined}
      onClick={(event) => {
        if (!canClickRow) return
        const target = event.target as HTMLElement
        if (target.closest("button, input, select, textarea, a")) return
        onOpenRow(record)
      }}
    >
      {fieldIds.map((fid, idx) => {
        const field = entity.fields[fid]
        if (!field) return null
        const isFormulaField = Boolean(field.formula)
        if (isEditing) {
          if (isFormulaField) {
            const previewValue = resolveRecordFieldValue(
              { values: { ...record.values, ...editDraft } },
              fid,
              entity,
            )
            return (
              <td key={fid}>
                <span className="text-xs font-medium tabular-nums text-[var(--sm-ink-muted)]" title="Computed formula field">
                  {formatCellValue(previewValue, field)}
                </span>
              </td>
            )
          }
          return (
            <td key={fid}>
              <RichFieldInput
                field={field}
                value={editDraft[fid]}
                disabled={isBusy}
                compact
                onChange={(nextVal) =>
                  setEditDraft((prev) => ({ ...prev, [fid]: nextVal }))
                }
              />
            </td>
          )
        }

        const resolvedValue = resolveRecordFieldValue(record, fid, entity)

        if (idx === 0 && (detailViewId || allowRowDetail)) {
          const formatted = formatCellValue(resolvedValue, field)
          return (
            <td key={fid}>
              <button
                type="button"
                className="v3-row-link-btn"
                onClick={() => onOpenRow(record)}
              >
                <span>{formatted}</span>
                <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </td>
          )
        }

        if (field.options && field.options.length > 0 && field.type !== "tags") {
          const formatted = formatCellValue(resolvedValue, field)
          const opts = field.options
          const curIdx = opts.indexOf(String(resolvedValue ?? ""))
          const nextOpt = opts[(curIdx + 1) % opts.length]
          return (
            <td key={fid}>
              {allowEdit && !isFormulaField ? (
                <button
                  type="button"
                  className={`v3-status-pill ${statusToneClass(formatted)}`}
                  title={`Click to switch to "${nextOpt}"`}
                  onClick={(e) => {
                    e.stopPropagation()
                    void onUpdateRecord(entityId, record.id, {
                      [fid]: nextOpt,
                    })
                  }}
                >
                  {formatted}
                </button>
              ) : (
                <span className={`v3-status-pill ${statusToneClass(formatted)}`}>
                  {formatted}
                </span>
              )}
            </td>
          )
        }

        return (
          <td key={fid}>
            <RecordCellDisplay
              value={resolvedValue}
              field={field}
              writable={allowEdit && !isFormulaField}
              onQuickUpdate={(nextVal) =>
                void onUpdateRecord(entityId, record.id, {
                  [fid]: nextVal,
                })
              }
            />
          </td>
        )
      })}

      {showAttribution && (
        <td>
          <span
            className="v3-avatar-mini"
            title={`Updated by ${record.updatedByName || "You"}`}
            aria-label={`Updated by ${record.updatedByName || "You"}`}
          >
            {memberInitials(record.updatedByName)}
          </span>
        </td>
      )}

      <td className="v3-table-actions-cell">
        {isEditing ? (
          <div className="v3-row-btn-group">
            <button
              type="button"
              className="v3-icon-btn v3-icon-btn--save"
              aria-label="Save row"
              disabled={isBusy}
              onClick={() => onSaveEdit(record)}
            >
              <Check size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="v3-icon-btn"
              aria-label="Cancel editing"
              onClick={onCancelEdit}
            >
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        ) : isDeleting ? (
          <div className="v3-row-btn-group">
            <button
              type="button"
              className="v3-btn v3-btn--danger-xs"
              disabled={isBusy}
              onClick={() => onConfirmDelete(record.id)}
            >
              Remove
            </button>
            <button
              type="button"
              className="v3-btn v3-btn--ghost-xs"
              onClick={onCancelDelete}
            >
              Keep
            </button>
          </div>
        ) : (
          <div className="v3-row-btn-group">
            {allowRowDetail && (
              <button
                type="button"
                className="v3-icon-btn"
                aria-label="Open entry details"
                title="Open details"
                onClick={() => onOpenRowDetail(entityId, record)}
              >
                <Maximize2 size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            )}
            {allowEdit && (
              <button
                type="button"
                className="v3-icon-btn"
                aria-label="Edit item"
                onClick={() => onBeginEdit(record)}
              >
                <Pencil size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            )}
            {allowDelete && (
              <button
                type="button"
                className="v3-icon-btn v3-icon-btn--danger"
                aria-label="Remove item"
                onClick={() => onRequestDelete(record.id)}
              >
                <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </td>
    </tr>
  )
}
