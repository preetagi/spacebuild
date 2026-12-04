import { useMemo, useState, type FormEvent } from "react"
import { Plus } from "lucide-react"
import type { SpaceBlockFor, SpaceFieldDefinition } from "@space-mango/spec"
import type { SpaceRecord } from "../../desk/ui-types"
import {
  applyRequiredRecordDefaults,
  applyViewFilter,
  canWriteAccess,
  pickPrimaryLabelField,
  pickStatusField,
} from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

const DONE_OPTION_RE = /\b(done|complete|completed|closed|resolved|yes|checked|finished)\b/i

function resolveStatusDoneOptions(field?: SpaceFieldDefinition): {
  doneValue: string
  undoneValue: string
} | null {
  if (!field?.options || field.options.length === 0) return null
  const doneOpt =
    field.options.find((opt) => DONE_OPTION_RE.test(opt)) ??
    field.options[field.options.length - 1]
  const undoneOpt =
    field.options.find((opt) => !DONE_OPTION_RE.test(opt) && opt !== doneOpt) ??
    field.options[0]
  return { doneValue: doneOpt, undoneValue: undoneOpt }
}

function isRecordDone(value: unknown, field?: SpaceFieldDefinition): boolean {
  if (field?.options && field.options.length > 0 && field.type !== "boolean") {
    const resolved = resolveStatusDoneOptions(field)
    if (!resolved) return false
    return String(value ?? "") === resolved.doneValue || DONE_OPTION_RE.test(String(value ?? ""))
  }
  return Boolean(value)
}

export default function ChecklistBlock({
  block,
  document,
  access,
  effectiveReadOnly,
  recordsByEntity,
  resolvedViewFilter,
  onUpdateRecord,
  onCreateRecord,
}: BlockComponentProps<SpaceBlockFor<"checklist">>) {
  const entityId = block.props.entityId
  const entity = entityId ? document.entities?.[entityId] : undefined

  const doneFieldId = useMemo(() => {
    if (!entity) return undefined
    if (block.props.fieldId && entity.fields[block.props.fieldId]) {
      return block.props.fieldId
    }
    const boolField = Object.entries(entity.fields).find(([, f]) => f.type === "boolean")?.[0]
    if (boolField) return boolField
    return pickStatusField(entity)
  }, [entity, block.props.fieldId])

  const doneField = doneFieldId && entity ? entity.fields[doneFieldId] : undefined

  const labelFieldId = useMemo(() => {
    if (!entity) return undefined
    const primary = pickPrimaryLabelField(entity)
    if (primary && primary !== doneFieldId) return primary
    return Object.keys(entity.fields).find((fid) => fid !== doneFieldId) ?? primary
  }, [entity, doneFieldId])

  const entityRecords = useMemo(() => {
    if (!entityId || !entity) return []
    const active = (recordsByEntity[entityId] ?? []).filter((r) => !r.archived)
    return applyViewFilter(active, resolvedViewFilter, entity)
  }, [entityId, entity, recordsByEntity, resolvedViewFilter])

  const isEntityBound = Boolean(entityId && entity && doneFieldId)
  const useEntityRecords = isEntityBound && entityRecords.length > 0

  // Optimistic toggle cache keyed by record ID; cleared automatically when server value changes.
  const [optimisticRecords, setOptimisticRecords] = useState<
    Record<string, { baseValue: unknown; nextChecked: boolean }>
  >({})
  const [busyRecordId, setBusyRecordId] = useState<string | null>(null)
  const [newItemLabel, setNewItemLabel] = useState("")
  const [addingItem, setAddingItem] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  // Static fallback state when checklist is unbound
  const itemsSignature = block.props.items
    .map((item) => `${item.id}:${Boolean(item.checked)}`)
    .join("|")
  const [overridesState, setOverridesState] = useState<{
    signature: string
    map: Record<string, boolean>
  }>({ signature: itemsSignature, map: {} })

  const activeOverrides = useMemo(
    () => (overridesState.signature === itemsSignature ? overridesState.map : {}),
    [overridesState, itemsSignature],
  )
  const staticCheckedMap = useMemo(() => {
    const map: Record<string, boolean> = {}
    for (const item of block.props.items) {
      map[item.id] = item.id in activeOverrides ? activeOverrides[item.id] : Boolean(item.checked)
    }
    return map
  }, [block.props.items, activeOverrides])

  const writable = canWriteAccess(access, effectiveReadOnly)

  function getRecordChecked(record: SpaceRecord): boolean {
    if (!doneFieldId) return false
    const serverVal = record.values[doneFieldId]
    const optimistic = optimisticRecords[record.id]
    if (optimistic && optimistic.baseValue === serverVal) {
      return optimistic.nextChecked
    }
    return isRecordDone(serverVal, doneField)
  }

  async function handleToggleRecord(record: SpaceRecord) {
    if (!writable || !entityId || !doneFieldId || busyRecordId === record.id) return
    const currentChecked = getRecordChecked(record)
    const nextChecked = !currentChecked
    const baseValue = record.values[doneFieldId]
    const statusOpts =
      doneField?.type !== "boolean" ? resolveStatusDoneOptions(doneField) : null
    const nextFieldValue = statusOpts
      ? nextChecked
        ? statusOpts.doneValue
        : statusOpts.undoneValue
      : nextChecked

    setErrorMsg(null)
    setBusyRecordId(record.id)
    setOptimisticRecords((prev) => ({
      ...prev,
      [record.id]: { baseValue, nextChecked },
    }))

    try {
      const res = await onUpdateRecord(
        entityId,
        record.id,
        { ...record.values, [doneFieldId]: nextFieldValue },
        record.recordVersion,
      )
      if (res.status === "awaiting_approval" && res.message) {
        setErrorMsg(res.message)
      }
    } catch (err) {
      setOptimisticRecords((prev) => {
        const next = { ...prev }
        delete next[record.id]
        return next
      })
      setErrorMsg(err instanceof Error ? err.message : "Could not update checklist item.")
    } finally {
      setBusyRecordId((prev) => (prev === record.id ? null : prev))
    }
  }

  async function handleAddItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = newItemLabel.trim()
    if (!trimmed || !writable || !entityId || !entity || addingItem) return

    setAddingItem(true)
    setErrorMsg(null)
    try {
      const initialValues: Record<string, unknown> = {}
      if (labelFieldId) {
        initialValues[labelFieldId] = trimmed
      }
      if (doneFieldId) {
        const statusOpts =
          doneField?.type !== "boolean" ? resolveStatusDoneOptions(doneField) : null
        initialValues[doneFieldId] = statusOpts ? statusOpts.undoneValue : false
      }
      const payload = applyRequiredRecordDefaults(entity, initialValues, trimmed, 1)
      await onCreateRecord(entityId, payload)
      setNewItemLabel("")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not add checklist item.")
    } finally {
      setAddingItem(false)
    }
  }

  const totalCount = useEntityRecords ? entityRecords.length : block.props.items.length
  const doneCount = useEntityRecords
    ? entityRecords.filter((rec) => getRecordChecked(rec)).length
    : block.props.items.filter((item) => staticCheckedMap[item.id]).length

  return (
    <div className="v3-checklist-block">
      <div className="v3-block-header">
        {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
        <span className="v3-checklist-progress tabular-nums">
          {doneCount} of {totalCount} done
        </span>
      </div>

      {errorMsg && (
        <p className="v3-inline-feedback v3-inline-feedback--error" role="alert">
          {errorMsg}
        </p>
      )}

      {useEntityRecords ? (
        <ul className="v3-checklist-list">
          {entityRecords.map((record) => {
            const checked = getRecordChecked(record)
            const labelText = labelFieldId
              ? String(record.values[labelFieldId] ?? "Untitled")
              : record.id
            return (
              <li key={record.id} className="v3-checklist-item">
                <label
                  className={
                    checked ? "v3-checklist-label v3-checklist-label--done" : "v3-checklist-label"
                  }
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!writable || busyRecordId === record.id}
                    onChange={() => void handleToggleRecord(record)}
                  />
                  <span>{labelText}</span>
                </label>
              </li>
            )
          })}
        </ul>
      ) : block.props.items.length > 0 ? (
        <ul className="v3-checklist-list">
          {block.props.items.map((item) => {
            const checked = Boolean(staticCheckedMap[item.id])
            return (
              <li key={item.id} className="v3-checklist-item">
                <label
                  className={
                    checked ? "v3-checklist-label v3-checklist-label--done" : "v3-checklist-label"
                  }
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!writable}
                    onChange={() =>
                      setOverridesState({
                        signature: itemsSignature,
                        map: {
                          ...activeOverrides,
                          [item.id]: !checked,
                        },
                      })
                    }
                  />
                  <span>{item.label}</span>
                </label>
                {item.note && <span className="v3-checklist-note">{item.note}</span>}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="v3-muted-note">No items yet — add one below</p>
      )}

      {isEntityBound && writable && typeof onCreateRecord === "function" && (
        <form
          onSubmit={(e) => void handleAddItem(e)}
          className="mt-3 flex items-center gap-2"
        >
          <input
            type="text"
            value={newItemLabel}
            onChange={(e) => setNewItemLabel(e.target.value)}
            placeholder="Add item"
            aria-label="Add checklist item"
            disabled={addingItem}
            className="min-h-[40px] flex-1 rounded-xl border border-[var(--sm-border-strong)] bg-[var(--sm-surface-subtle)] px-3 py-2 text-sm text-[var(--sm-ink)] placeholder:text-[var(--sm-ink-muted)] focus:border-[var(--sm-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--v3-focus)]"
          />
          <button
            type="submit"
            disabled={addingItem || newItemLabel.trim().length === 0}
            className="v3-btn v3-btn--soft"
            style={{ minHeight: "40px", padding: "8px 12px" }}
          >
            <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>{addingItem ? "Adding" : "Add item"}</span>
          </button>
        </form>
      )}
    </div>
  )
}
