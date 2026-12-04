import { useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react"
import { LoaderCircle, Wand2 } from "lucide-react"
import type {
  CardAccess as CardAccessLevel,
  SpaceBlockFor,
  SpaceDocumentV3,
  SpaceEntityDefinition as EntitySpec,
} from "@space-mango/spec"
import type { SpaceRecord } from "../../desk/ui-types"
import { RichFieldInput } from "../shared/FieldInputs"
import { canWriteAccess, formatCellValue } from "../shared/formatters"
import type { BlockComponentProps, BlockRendererProps } from "../shared/types"
import {
  aiTaskNeedsPhoto,
  buildInitialFormValues,
  mapAiOutputToFieldValues,
  validateAndCleanFormValues,
} from "./formHelpers"

function FormBlockInner({
  block,
  document,
  entity,
  records,
  isEditMode,
  activeRecord,
  access,
  readOnly,
  onSelectRecord,
  onCreateRecord,
  onUpdateRecord,
  onRunAiTask,
  onRecordCreated,
}: {
  block: SpaceBlockFor<"form">
  document: SpaceDocumentV3
  entity: EntitySpec
  records: SpaceRecord[]
  isEditMode: boolean
  activeRecord: SpaceRecord | null
  access: CardAccessLevel
  readOnly: boolean
  onSelectRecord: (record: SpaceRecord | null) => void
  onCreateRecord: BlockRendererProps["onCreateRecord"]
  onUpdateRecord: BlockRendererProps["onUpdateRecord"]
  onRunAiTask: BlockRendererProps["onRunAiTask"]
  onRecordCreated?: () => void
}) {
  const formId = useId()
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    buildInitialFormValues(block.props.fieldIds, entity, activeRecord),
  )
  const [submitting, setSubmitting] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: "success" | "pending" | "error"; text: string } | null>(null)
  const aiPhotoInputRef = useRef<HTMLInputElement>(null)

  const writable = canWriteAccess(access, readOnly)
  const aiTask = block.props.aiTaskId ? document.aiTasks?.[block.props.aiTaskId] : undefined

  async function executeAiTask(inputPayload: Record<string, unknown>) {
    if (!block.props.aiTaskId || !aiTask || !writable) return
    setAiBusy(true)
    setFeedback(null)
    try {
      const result = await onRunAiTask(block.props.aiTaskId, inputPayload)
      const mapped = mapAiOutputToFieldValues(result, entity, block.props.fieldIds)
      setValues((prev) => ({ ...prev, ...mapped }))
      setFeedback({
        kind: "success",
        text: `${aiTask.label} filled in matching details. Review and save when ready.`,
      })
    } catch (error) {
      setFeedback({
        kind: "error",
        text: error instanceof Error ? error.message : `${aiTask.label} could not run right now.`,
      })
    } finally {
      setAiBusy(false)
    }
  }

  function handleAiButtonClick() {
    if (!aiTask || !writable || aiBusy) return
    if (aiTaskNeedsPhoto(aiTask)) {
      aiPhotoInputRef.current?.click()
      return
    }
    void executeAiTask({ values })
  }

  function handleAiPhotoSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === "string") {
        void executeAiTask({ photo: reader.result })
      }
    }
    reader.onerror = () => {
      setFeedback({ kind: "error", text: "Could not read that image file." })
    }
    reader.readAsDataURL(file)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!writable || submitting) return
    if (isEditMode && !activeRecord) {
      setFeedback({ kind: "error", text: "Pick an item to update first." })
      return
    }

    const validation = validateAndCleanFormValues(block.props.fieldIds, entity, values)
    if (!validation.ok) {
      setFeedback({ kind: "error", text: validation.error })
      return
    }

    setSubmitting(true)
    setFeedback(null)
    try {
      const result = isEditMode && activeRecord
        ? await onUpdateRecord(block.props.entityId, activeRecord.id, validation.cleaned)
        : await onCreateRecord(block.props.entityId, validation.cleaned)

      if (result.status === "awaiting_approval") {
        setFeedback({
          kind: "pending",
          text: result.message || "Sent for owner approval before taking effect.",
        })
      } else {
        setFeedback({
          kind: "success",
          text: isEditMode ? "Changes saved" : "Added successfully",
        })
        if (!isEditMode) {
          setValues(buildInitialFormValues(block.props.fieldIds, entity, null))
          onRecordCreated?.()
        }
      }
    } catch (error) {
      setFeedback({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not save right now.",
      })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="v3-form-block" onSubmit={handleSubmit} noValidate>
      <div className="v3-block-header">
        <div>
          {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
          {isEditMode && records.length > 0 && (
            <label className="v3-inline-picker">
              <span className="v3-sr-only">Item to edit</span>
              <select
                className="v3-select v3-select--compact"
                value={activeRecord?.id ?? ""}
                onChange={(e) => {
                  const found = records.find((r) => r.id === e.target.value) ?? null
                  onSelectRecord(found)
                }}
              >
                {records.map((rec) => {
                  const firstFieldId = block.props.fieldIds[0]
                  const label = firstFieldId
                    ? formatCellValue(rec.values[firstFieldId], entity.fields[firstFieldId])
                    : rec.id
                  return (
                    <option key={rec.id} value={rec.id}>
                      {label}
                    </option>
                  )
                })}
              </select>
            </label>
          )}
        </div>

        {aiTask && block.props.aiTaskId && (
          <div className="v3-ai-action-wrap">
            <input
              ref={aiPhotoInputRef}
              type="file"
              accept="image/*"
              className="v3-sr-only"
              onChange={handleAiPhotoSelected}
              tabIndex={-1}
              aria-hidden="true"
            />
            <button
              type="button"
              className="v3-btn v3-btn--soft"
              onClick={handleAiButtonClick}
              disabled={!writable || aiBusy}
              aria-busy={aiBusy}
            >
              {aiBusy ? (
                <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Wand2 size={16} strokeWidth={1.5} aria-hidden="true" />
              )}
              <span>{aiBusy ? "Working" : aiTask.label}</span>
            </button>
          </div>
        )}
      </div>

      {isEditMode && !activeRecord ? (
        <p className="v3-muted-note">No items yet — add one first to edit its details here</p>
      ) : (
        <div className="v3-form-grid">
          {block.props.fieldIds.map((fieldId) => {
            const field = entity.fields[fieldId]
            if (!field) return null
            const inputId = `${formId}-${fieldId}`
            const currentVal = values[fieldId]

            if (field.type === "boolean") {
              return (
                <label key={fieldId} className="v3-checkbox-field" htmlFor={inputId}>
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={Boolean(currentVal)}
                    disabled={!writable}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, [fieldId]: e.target.checked }))
                    }
                  />
                  <span>{field.label}</span>
                </label>
              )
            }

            const isWideField = field.type === "textarea" || field.type === "tags"
            return (
              <div
                key={fieldId}
                className={`v3-field ${isWideField ? "v3-field--wide" : ""}`}
              >
                <label className="v3-field-label" htmlFor={inputId}>
                  {field.label}
                  {field.required ? <span className="v3-required" aria-hidden="true"> *</span> : null}
                </label>
                <RichFieldInput
                  inputId={inputId}
                  field={field}
                  value={currentVal}
                  disabled={!writable}
                  onChange={(nextVal) =>
                    setValues((prev) => ({ ...prev, [fieldId]: nextVal }))
                  }
                />
              </div>
            )
          })}
        </div>
      )}

      {feedback && (
        <div
          className={`v3-inline-feedback v3-inline-feedback--${feedback.kind}`}
          role={feedback.kind === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          {feedback.text}
        </div>
      )}

      <div className="v3-form-actions">
        <button
          type="submit"
          className="v3-btn v3-btn--primary"
          disabled={!writable || submitting || (isEditMode && !activeRecord)}
          aria-busy={submitting}
        >
          {submitting ? <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" /> : null}
          <span>
            {block.props.submitLabel ?? (isEditMode ? "Save changes" : `Add ${entity.label.replace(/s$/, "")}`)}
          </span>
        </button>
        {!writable && <span className="v3-readonly-tag">View only</span>}
      </div>
    </form>
  )
}

export default function FormBlock({
  block,
  document,
  access,
  effectiveReadOnly,
  recordsByEntity,
  selectedRecord,
  onSelectRecord,
  onCreateRecord,
  onUpdateRecord,
  onRunAiTask,
  onRecordCreated,
}: BlockComponentProps<SpaceBlockFor<"form">>) {
  const entity = document.entities[block.props.entityId]
  const records = useMemo(
    () => (recordsByEntity[block.props.entityId] ?? []).filter((r) => !r.archived),
    [recordsByEntity, block.props.entityId],
  )
  const isEditMode = block.props.mode === "edit"
  const activeRecord = isEditMode
    ? selectedRecord && selectedRecord.entityId === block.props.entityId
      ? selectedRecord
      : records[0] ?? null
    : null

  if (!entity) {
    return (
      <div className="v3-block-empty" role="status">
        This form is waiting for its data fields
      </div>
    )
  }

  const formKey = `${block.id}::${block.props.mode ?? "create"}::${activeRecord?.id ?? "new"}::${block.props.fieldIds.join(",")}::${Object.keys(entity.fields).join(",")}`

  return (
    <FormBlockInner
      key={formKey}
      block={block}
      document={document}
      entity={entity}
      records={records}
      isEditMode={isEditMode}
      activeRecord={activeRecord}
      access={access}
      readOnly={effectiveReadOnly}
      onSelectRecord={onSelectRecord}
      onCreateRecord={onCreateRecord}
      onUpdateRecord={onUpdateRecord}
      onRunAiTask={onRunAiTask}
      onRecordCreated={onRecordCreated}
    />
  )
}
