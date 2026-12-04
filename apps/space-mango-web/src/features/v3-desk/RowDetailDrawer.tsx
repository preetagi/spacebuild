import { useId, useState, type FormEvent, type KeyboardEvent } from "react"
import { Dialog } from "@base-ui/react/dialog"
import {
  AlertCircle,
  Calendar,
  Check,
  Clock,
  ExternalLink,
  Image as ImageIcon,
  LoaderCircle,
  Mail,
  Plus,
  Star,
  Trash2,
  User,
  X,
} from "lucide-react"
import type {
  SpaceEntityDefinition as EntitySpec,
  SpaceFieldDefinition as EntityFieldSpec,
} from "@space-mango/spec"
import type { SpaceRecord } from "./desk/ui-types"
import { RelationPicker } from "./blocks/shared/RelationPicker"
import { AttachmentPanel } from "./blocks/shared/AttachmentPanel"
import { RecordActivityPanel } from "./blocks/shared/RecordActivityPanel"
import { compressImageFileToDataUrl } from "./blocks/shared/FieldInputs"

export type SpaceFieldTypeV4 =
  | "string"
  | "textarea"
  | "number"
  | "currency"
  | "rating"
  | "progress"
  | "boolean"
  | "date"
  | "datetime"
  | "email"
  | "url"
  | "tags"
  | "image"

export type SpaceFieldMetadataV4 = {
  currencyCode?: string
  maxRating?: number
  step?: number
  placeholder?: string
}

export type EntityFieldSpecV4 = Omit<EntityFieldSpec, "type"> &
  SpaceFieldMetadataV4 & {
    type: SpaceFieldTypeV4
    description?: string
  }

export type EntitySpecV4 = {
  slug: string
  label: string
  fields: Record<string, EntityFieldSpecV4>
}

export type RowDetailDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  entityId: string
  entity?: EntitySpecV4 | EntitySpec | null
  record: SpaceRecord | null
  readOnly?: boolean
  saving?: boolean
  onSave: (
    recordId: string,
    values: Record<string, unknown>,
    expectedVersion?: number,
  ) => void | Promise<void>
  onDelete?: (recordId: string) => void | Promise<void>
  spaceId?: string
  actorId?: string
  candidateRecords?: SpaceRecord[]
  onOpenLinkedRecord?: (entityId: string, recordId: string) => void
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  INR: "₹",
  EUR: "€",
  GBP: "£",
  JPY: "¥",
  CAD: "CA$",
  AUD: "A$",
  SGD: "S$",
  AED: "AED",
}

function resolveCurrencySymbol(code?: string): string {
  const upper = (code || "USD").trim().toUpperCase()
  return CURRENCY_SYMBOLS[upper] || upper
}

function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === "https:" || parsed.protocol === "http:"
  } catch {
    return false
  }
}

function isSafeImageUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (/^data:image\/(png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=]+$/i.test(trimmed)) {
    return true
  }
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === "https:"
  } catch {
    return false
  }
}

function isSafeEmailAddress(raw: string): boolean {
  const trimmed = raw.trim()
  return Boolean(trimmed) && !/[\s\r\n<>]/.test(trimmed) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
}

function normalizeDateValue(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return ""
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim())
  return match ? match[1] : ""
}

function normalizeDateTimeValue(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return ""
  const trimmed = raw.trim()
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    return trimmed
  }
  const date = new Date(trimmed)
  if (Number.isNaN(date.getTime())) {
    const partial = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/.exec(trimmed)
    return partial ? partial[1] : ""
  }
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function normalizeTagsValue(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item ?? "").trim()).filter(Boolean)
  }
  if (typeof raw === "string" && raw.trim()) {
    return raw
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return []
}

function buildInitialDraft(
  fields: Record<string, EntityFieldSpecV4>,
  record: SpaceRecord,
): Record<string, unknown> {
  const draft: Record<string, unknown> = {}
  for (const [fid, field] of Object.entries(fields)) {
    const val = record.values?.[fid]
    if (field.type === "boolean") {
      draft[fid] = Boolean(val)
    } else if (field.type === "tags") {
      draft[fid] = normalizeTagsValue(val)
    } else if (field.type === "progress") {
      const n = Number(val)
      draft[fid] = Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0
    } else if (field.type === "rating") {
      const max = Math.max(1, Math.min(10, Math.round(field.maxRating ?? 5)))
      const n = Number(val)
      draft[fid] = Number.isFinite(n) && n > 0 ? Math.max(1, Math.min(max, Math.round(n))) : 0
    } else if (field.type === "date") {
      draft[fid] = normalizeDateValue(val)
    } else if (field.type === "datetime") {
      draft[fid] = normalizeDateTimeValue(val)
    } else if (val === null || val === undefined) {
      draft[fid] = ""
    } else {
      draft[fid] = val
    }
  }
  return draft
}

function formatUpdatedTimestamp(iso: string | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

function deriveDrawerTitle(
  fields: Record<string, EntityFieldSpecV4>,
  record: SpaceRecord,
  entityLabel: string,
): string {
  for (const [fid, field] of Object.entries(fields)) {
    if (field.type === "string" || field.type === "textarea") {
      const v = record.values?.[fid]
      if (typeof v === "string" && v.trim()) {
        return v.trim().slice(0, 72)
      }
    }
  }
  return `${entityLabel} entry`
}

function TagFieldEditor({
  fieldId,
  field,
  tags,
  readOnly,
  onChange,
}: {
  fieldId: string
  field: EntityFieldSpecV4
  tags: string[]
  readOnly: boolean
  onChange: (nextTags: string[]) => void
}) {
  const [draftTag, setDraftTag] = useState("")

  const addTag = (raw: string) => {
    const cleaned = raw.trim()
    if (!cleaned) return
    if (!tags.includes(cleaned)) {
      onChange([...tags, cleaned])
    }
    setDraftTag("")
  }

  const removeTag = (target: string) => {
    onChange(tags.filter((item) => item !== target))
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault()
      addTag(draftTag)
    } else if (e.key === "Backspace" && !draftTag && tags.length > 0) {
      removeTag(tags[tags.length - 1])
    }
  }

  const suggestedOptions = (field.options ?? []).filter((opt) => !tags.includes(opt))

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
        {tags.length === 0 && readOnly && (
          <span style={{ fontSize: "0.85rem", color: "var(--sm-ink-muted, #53627A)" }}>
            No tags added
          </span>
        )}
        {tags.map((tag) => (
          <span
            key={tag}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              padding: "4px 8px",
              borderRadius: "6px",
              background: "var(--sm-surface-subtle, #F5EFEB)",
              border: "1px solid var(--sm-border, #E4DED2)",
              color: "var(--sm-ink, #0F1D3A)",
              fontSize: "0.8rem",
              fontWeight: 500,
            }}
          >
            <span>{tag}</span>
            {!readOnly && (
              <button
                type="button"
                aria-label={`Remove tag ${tag}`}
                onClick={() => removeTag(tag)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 0,
                  border: 0,
                  background: "transparent",
                  color: "var(--sm-ink-muted, #53627A)",
                  cursor: "pointer",
                }}
              >
                <X size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            )}
          </span>
        ))}
      </div>

      {!readOnly && (
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          <input
            id={fieldId}
            type="text"
            className="v3-input"
            placeholder={field.placeholder || "Type a tag and press Enter"}
            value={draftTag}
            onChange={(e) => setDraftTag(e.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={() => {
              if (draftTag.trim()) addTag(draftTag)
            }}
            style={{ flex: 1 }}
          />
          <button
            type="button"
            className="v3-btn v3-btn--ghost-xs"
            disabled={!draftTag.trim()}
            onClick={() => addTag(draftTag)}
          >
            <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>Add</span>
          </button>
        </div>
      )}

      {!readOnly && suggestedOptions.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
          {suggestedOptions.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => addTag(opt)}
              style={{
                padding: "4px 8px",
                borderRadius: "6px",
                border: "1px dashed var(--sm-border-strong, #CFC6B6)",
                background: "transparent",
                color: "var(--sm-ink-muted, #53627A)",
                fontSize: "0.75rem",
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              + {opt}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function RowDetailEditorBody({
  entityId,
  entity,
  record,
  readOnly,
  saving,
  onSave,
  onDelete,
  onClose,
  spaceId,
  actorId,
  candidateRecords,
  onOpenLinkedRecord,
}: {
  entityId: string
  entity?: EntitySpecV4 | EntitySpec | null
  record: SpaceRecord
  readOnly: boolean
  saving: boolean
  onSave: RowDetailDrawerProps["onSave"]
  onDelete?: RowDetailDrawerProps["onDelete"]
  onClose: () => void
  spaceId?: string
  actorId?: string
  candidateRecords?: SpaceRecord[]
  onOpenLinkedRecord?: (entityId: string, recordId: string) => void
}) {
  const baseId = useId()
  const fields = (entity?.fields ?? {}) as Record<string, EntityFieldSpecV4>
  const entityLabel = entity?.label || entityId || "Item"

  const [values, setValues] = useState<Record<string, unknown>>(() =>
    buildInitialDraft(fields, record),
  )
  const [errorMsg, setErrorMsg] = useState("")
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({})

  const busy = saving || deleting
  const drawerTitle = deriveDrawerTitle(fields, record, entityLabel)
  const updatedText = formatUpdatedTimestamp(record.updatedAt)

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (readOnly || busy) return
    setErrorMsg("")

    const cleaned: Record<string, unknown> = {}
    for (const [fid, field] of Object.entries(fields)) {
      const raw = values[fid]
      if (field.type === "boolean") {
        cleaned[fid] = Boolean(raw)
        continue
      }
      if (field.type === "tags") {
        const list = normalizeTagsValue(raw)
        if (field.required && list.length === 0) {
          setErrorMsg(`${field.label} needs at least one tag`)
          return
        }
        cleaned[fid] = list
        continue
      }
      if (field.type === "rating") {
        const num = Number(raw)
        if (field.required && (!Number.isFinite(num) || num < 1)) {
          setErrorMsg(`Please pick a rating for ${field.label}`)
          return
        }
        if (Number.isFinite(num) && num >= 1) {
          cleaned[fid] = num
        }
        continue
      }
      if (field.type === "progress") {
        const num = Number(raw)
        cleaned[fid] = Number.isFinite(num) ? Math.max(0, Math.min(100, Math.round(num))) : 0
        continue
      }
      if (field.type === "number" || field.type === "currency") {
        if (raw === "" || raw === null || raw === undefined) {
          if (field.required) {
            setErrorMsg(`${field.label} is required`)
            return
          }
          continue
        }
        const num = Number(raw)
        if (!Number.isFinite(num)) {
          setErrorMsg(`${field.label} must be a valid number`)
          return
        }
        cleaned[fid] = num
        continue
      }

      const strVal = typeof raw === "string" ? raw.trim() : String(raw ?? "").trim()
      if (field.required && !strVal) {
        setErrorMsg(`${field.label} is required`)
        return
      }
      if (field.type === "url" && strVal && !isSafeHttpUrl(strVal)) {
        setErrorMsg(`${field.label} must start with https:// or http://`)
        return
      }
      if (field.type === "image" && strVal && !isSafeImageUrl(strVal)) {
        setErrorMsg(`${field.label} must be a valid https:// or image data link`)
        return
      }
      if (strVal !== "") {
        cleaned[fid] = field.type === "textarea" ? String(raw ?? "") : strVal
      } else if (record.values?.[fid] !== undefined) {
        cleaned[fid] = ""
      }
    }

    try {
      await onSave(record.id, cleaned, record.recordVersion)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not save changes right now")
    }
  }

  const handleConfirmDelete = async () => {
    if (readOnly || !onDelete || busy) return
    setDeleting(true)
    setErrorMsg("")
    try {
      await onDelete(record.id)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not delete this entry right now")
    } finally {
      setDeleting(false)
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      style={{
        display: "flex",
        flexDirection: "column",
        flex: "1 1 auto",
        minHeight: 0,
        overflow: "hidden",
      }}
    >
      {/* Sticky Header */}
      <header
        style={{
          position: "sticky",
          top: 0,
          zIndex: 2,
          padding: "16px 24px",
          background: "var(--sm-surface, #FFFFFF)",
          borderBottom: "1px solid var(--sm-border, #E4DED2)",
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: "12px",
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              marginBottom: "4px",
              flexWrap: "wrap",
            }}
          >
            <span
              style={{
                fontSize: "0.75rem",
                fontWeight: 500,
                color: "var(--sm-ink-muted, #53627A)",
              }}
            >
              {entityLabel}
            </span>
            {typeof record.recordVersion === "number" && (
              <span
                style={{
                  padding: "4px 8px",
                  borderRadius: "6px",
                  fontSize: "0.75rem",
                  fontWeight: 500,
                  fontVariantNumeric: "tabular-nums",
                  background: "var(--sm-surface-subtle, #F5EFEB)",
                  border: "1px solid var(--sm-border, #E4DED2)",
                  color: "var(--sm-ink-muted, #53627A)",
                }}
              >
                v{record.recordVersion}
              </span>
            )}
            {readOnly && (
              <span
                style={{
                  padding: "4px 8px",
                  borderRadius: "6px",
                  fontSize: "0.75rem",
                  fontWeight: 500,
                  background: "var(--sm-surface-subtle, #F5EFEB)",
                  color: "var(--sm-ink-muted, #53627A)",
                }}
              >
                View only
              </span>
            )}
          </div>
          <Dialog.Title
            style={{
              margin: 0,
              fontSize: "1.125rem",
              fontWeight: 600,
              lineHeight: 1.3,
              color: "var(--sm-ink, #0F1D3A)",
              wordBreak: "break-word",
            }}
          >
            {drawerTitle}
          </Dialog.Title>
          <Dialog.Description className="v3-sr-only">
            View or edit details for this {entityLabel} entry
          </Dialog.Description>
        </div>

        <Dialog.Close
          render={
            <button
              type="button"
              className="v3-icon-btn"
              aria-label="Close"
              disabled={busy}
            >
              <X size={18} strokeWidth={1.5} aria-hidden="true" />
            </button>
          }
        />
      </header>

      {/* Scrollable Body */}
      <div
        className="max-h-[88vh] overflow-y-auto"
        style={{
          flex: "1 1 auto",
          padding: "20px 24px 24px",
          background: "var(--sm-surface, #FFFFFF)",
          display: "flex",
          flexDirection: "column",
          gap: "16px",
        }}
      >
        {/* Attribution strip */}
        {(record.createdByName || record.updatedByName || updatedText) && (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "12px",
              padding: "8px 12px",
              borderRadius: "12px",
              background: "var(--sm-surface-subtle, #F5EFEB)",
              border: "1px solid var(--sm-border, #E4DED2)",
              fontSize: "0.78rem",
              color: "var(--sm-ink-muted, #53627A)",
            }}
          >
            {record.createdByName && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                <User size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>Added by {record.createdByName}</span>
              </span>
            )}
            {record.updatedByName && record.updatedByName !== record.createdByName && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                <span>Edited by {record.updatedByName}</span>
              </span>
            )}
            {updatedText && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  marginLeft: "auto",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <Clock size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>{updatedText}</span>
              </span>
            )}
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              padding: "12px",
              borderRadius: "12px",
              background: "var(--v3-danger-bg, #FEF3F2)",
              border: "1px solid var(--sm-border, #E4DED2)",
              color: "var(--v3-danger, #B42318)",
              fontSize: "0.84rem",
              fontWeight: 500,
            }}
          >
            <AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {Object.entries(fields).length === 0 ? (
          <p style={{ margin: 0, fontSize: "0.9rem", color: "var(--sm-ink-muted, #53627A)" }}>
            No fields are set up for this item yet
          </p>
        ) : (
          Object.entries(fields).map(([fid, field]) => {
            const inputId = `${baseId}-${fid}`
            const value = values[fid]
            const hasSelectOptions =
              Array.isArray(field.options) && field.options.length > 0 && field.type !== "tags"

            return (
              <div
                key={fid}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                }}
              >
                <label
                  htmlFor={inputId}
                  style={{
                    fontSize: "0.83rem",
                    fontWeight: 500,
                    color: "var(--sm-ink, #0F1D3A)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                  }}
                >
                  <span>
                    {field.label}
                    {field.required && !readOnly && (
                      <span style={{ color: "var(--v3-danger, #B42318)", marginLeft: "4px" }}>
                        *
                      </span>
                    )}
                  </span>
                  {field.type === "progress" && (
                    <span
                      style={{
                        padding: "4px 8px",
                        borderRadius: "6px",
                        fontSize: "0.75rem",
                        fontWeight: 500,
                        fontVariantNumeric: "tabular-nums",
                        background: "var(--sm-surface-subtle, #F5EFEB)",
                        border: "1px solid var(--sm-border, #E4DED2)",
                        color: "var(--sm-ink, #0F1D3A)",
                      }}
                    >
                      {Number(value) || 0}%
                    </span>
                  )}
                </label>

                {hasSelectOptions ? (
                  <select
                    id={inputId}
                    className="v3-select"
                    disabled={readOnly || busy}
                    value={String(value ?? "")}
                    onChange={(e) => setValues((prev) => ({ ...prev, [fid]: e.target.value }))}
                  >
                    <option value="">Select {field.label.toLowerCase()}</option>
                    {field.options!.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : field.type === "textarea" ? (
                  <textarea
                    id={inputId}
                    className="v3-input"
                    rows={4}
                    readOnly={readOnly}
                    disabled={busy}
                    placeholder={field.placeholder || `Add ${field.label.toLowerCase()}`}
                    value={String(value ?? "")}
                    onChange={(e) => setValues((prev) => ({ ...prev, [fid]: e.target.value }))}
                    style={{
                      minHeight: "96px",
                      resize: "vertical",
                      lineHeight: 1.5,
                      paddingTop: "8px",
                      paddingBottom: "8px",
                    }}
                  />
                ) : field.type === "currency" ? (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        minHeight: "40px",
                        padding: "0 12px",
                        borderRadius: "8px",
                        border: "1px solid var(--sm-border-strong, #CFC6B6)",
                        background: "var(--sm-surface-subtle, #F5EFEB)",
                        color: "var(--sm-ink, #0F1D3A)",
                        fontSize: "0.88rem",
                        fontWeight: 500,
                        whiteSpace: "nowrap",
                      }}
                    >
                      {resolveCurrencySymbol(field.currencyCode)}
                    </span>
                    <input
                      id={inputId}
                      type="number"
                      className="v3-input"
                      readOnly={readOnly}
                      disabled={busy}
                      min={field.minimum}
                      max={field.maximum}
                      step={field.step ?? 0.01}
                      placeholder={field.placeholder || "0.00"}
                      value={value === "" || value === undefined ? "" : String(value)}
                      onChange={(e) => setValues((prev) => ({ ...prev, [fid]: e.target.value }))}
                    />
                  </div>
                ) : field.type === "number" ? (
                  <input
                    id={inputId}
                    type="number"
                    className="v3-input"
                    readOnly={readOnly}
                    disabled={busy}
                    min={field.minimum}
                    max={field.maximum}
                    step={field.step ?? "any"}
                    placeholder={field.placeholder || "0"}
                    value={value === "" || value === undefined ? "" : String(value)}
                    onChange={(e) => setValues((prev) => ({ ...prev, [fid]: e.target.value }))}
                  />
                ) : field.type === "rating" ? (
                  (() => {
                    const maxStars = Math.max(1, Math.min(10, Math.round(field.maxRating ?? 5)))
                    const currentRating = Number(value) || 0
                    return (
                      <div
                        id={inputId}
                        role="group"
                        aria-label={`${field.label} rating`}
                        style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}
                      >
                        {Array.from({ length: maxStars }, (_, i) => i + 1).map((n) => {
                          const filled = n <= currentRating
                          return (
                            <button
                              key={n}
                              type="button"
                              disabled={readOnly || busy}
                              aria-pressed={filled}
                              aria-label={`Rate ${n} out of ${maxStars}`}
                              onClick={() =>
                                setValues((prev) => ({
                                  ...prev,
                                  [fid]: currentRating === n && !field.required ? 0 : n,
                                }))
                              }
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                width: "36px",
                                height: "36px",
                                borderRadius: "8px",
                                border: "1px solid var(--sm-border, #E4DED2)",
                                background: filled
                                  ? "var(--sm-surface-tinted, #F4EFE6)"
                                  : "var(--sm-surface-subtle, #F5EFEB)",
                                color: filled
                                  ? "var(--sm-accent, #FF8A00)"
                                  : "var(--sm-ink-muted, #53627A)",
                                cursor: readOnly || busy ? "default" : "pointer",
                              }}
                            >
                              <Star
                                size={16}
                                strokeWidth={1.5}
                                fill={filled ? "currentColor" : "none"}
                                aria-hidden="true"
                              />
                            </button>
                          )
                        })}
                        <span
                          style={{
                            marginLeft: "4px",
                            fontSize: "0.8rem",
                            fontWeight: 500,
                            fontVariantNumeric: "tabular-nums",
                            color: "var(--sm-ink-muted, #53627A)",
                          }}
                        >
                          {currentRating > 0 ? `${currentRating} / ${maxStars}` : "Not rated"}
                        </span>
                      </div>
                    )
                  })()
                ) : field.type === "progress" ? (
                  <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                    <input
                      id={inputId}
                      type="range"
                      min={0}
                      max={100}
                      step={field.step ?? 1}
                      disabled={readOnly || busy}
                      value={Number(value) || 0}
                      onChange={(e) =>
                        setValues((prev) => ({ ...prev, [fid]: Number(e.target.value) }))
                      }
                      style={{
                        flex: 1,
                        accentColor: "var(--sm-accent, #FF8A00)",
                        cursor: readOnly ? "default" : "pointer",
                      }}
                    />
                  </div>
                ) : field.type === "boolean" ? (
                  <button
                    id={inputId}
                    type="button"
                    role="switch"
                    aria-checked={Boolean(value)}
                    disabled={readOnly || busy}
                    onClick={() => setValues((prev) => ({ ...prev, [fid]: !prev[fid] }))}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "8px",
                      alignSelf: "flex-start",
                      padding: "4px 12px 4px 8px",
                      borderRadius: "8px",
                      border: "1px solid var(--sm-border-strong, #CFC6B6)",
                      background: value
                        ? "var(--sm-surface-tinted, #F4EFE6)"
                        : "var(--sm-surface-subtle, #F5EFEB)",
                      color: "var(--sm-ink, #0F1D3A)",
                      fontSize: "0.86rem",
                      fontWeight: 500,
                      cursor: readOnly || busy ? "default" : "pointer",
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        width: "40px",
                        height: "24px",
                        padding: "4px",
                        borderRadius: "8px",
                        background: value
                          ? "var(--sm-accent, #FF8A00)"
                          : "var(--sm-border-strong, #CFC6B6)",
                        transition: "background-color 120ms cubic-bezier(0.22, 1, 0.36, 1)",
                      }}
                    >
                      <span
                        style={{
                          width: "16px",
                          height: "16px",
                          borderRadius: "4px",
                          background: "#FFFFFF",
                          transform: value ? "translateX(16px)" : "translateX(0)",
                          transition: "transform 120ms cubic-bezier(0.22, 1, 0.36, 1)",
                        }}
                      />
                    </span>
                    <span>{value ? "Yes" : "No"}</span>
                  </button>
                ) : field.type === "date" ? (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <Calendar
                      size={16}
                      strokeWidth={1.5}
                      style={{ color: "var(--sm-ink-muted, #53627A)", flexShrink: 0 }}
                      aria-hidden="true"
                    />
                    <input
                      id={inputId}
                      type="date"
                      className="v3-input"
                      readOnly={readOnly}
                      disabled={busy}
                      value={String(value ?? "")}
                      onChange={(e) => setValues((prev) => ({ ...prev, [fid]: e.target.value }))}
                    />
                  </div>
                ) : field.type === "datetime" ? (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <Clock
                      size={16}
                      strokeWidth={1.5}
                      style={{ color: "var(--sm-ink-muted, #53627A)", flexShrink: 0 }}
                      aria-hidden="true"
                    />
                    <input
                      id={inputId}
                      type="datetime-local"
                      className="v3-input"
                      readOnly={readOnly}
                      disabled={busy}
                      value={String(value ?? "")}
                      onChange={(e) => setValues((prev) => ({ ...prev, [fid]: e.target.value }))}
                    />
                  </div>
                ) : field.type === "email" ? (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <input
                      id={inputId}
                      type="email"
                      className="v3-input"
                      readOnly={readOnly}
                      disabled={busy}
                      placeholder={field.placeholder || "name@example.com"}
                      value={String(value ?? "")}
                      onChange={(e) => setValues((prev) => ({ ...prev, [fid]: e.target.value }))}
                      style={{ flex: 1 }}
                    />
                    {isSafeEmailAddress(String(value ?? "")) && (
                      <a
                        href={`mailto:${String(value).trim()}`}
                        className="v3-btn v3-btn--ghost-xs"
                        aria-label={`Email ${String(value).trim()}`}
                      >
                        <Mail size={16} strokeWidth={1.5} aria-hidden="true" />
                        <span>Email</span>
                      </a>
                    )}
                  </div>
                ) : field.type === "url" ? (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <input
                      id={inputId}
                      type="url"
                      className="v3-input"
                      readOnly={readOnly}
                      disabled={busy}
                      placeholder={field.placeholder || "https://example.com"}
                      value={String(value ?? "")}
                      onChange={(e) => setValues((prev) => ({ ...prev, [fid]: e.target.value }))}
                      style={{ flex: 1 }}
                    />
                    {isSafeHttpUrl(String(value ?? "")) && (
                      <a
                        href={String(value).trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="v3-btn v3-btn--ghost-xs"
                        aria-label={`Open link for ${field.label}`}
                      >
                        <ExternalLink size={16} strokeWidth={1.5} aria-hidden="true" />
                        <span>Open</span>
                      </a>
                    )}
                  </div>
                ) : field.type === "tags" ? (
                  <TagFieldEditor
                    fieldId={inputId}
                    field={field}
                    tags={normalizeTagsValue(value)}
                    readOnly={readOnly || busy}
                    onChange={(nextTags) => setValues((prev) => ({ ...prev, [fid]: nextTags }))}
                  />
                ) : field.type === "image" ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <input
                        id={inputId}
                        type="url"
                        className="v3-input"
                        readOnly={readOnly}
                        disabled={busy}
                        placeholder={field.placeholder || "https:// or data:image/"}
                        value={String(value ?? "")}
                        onChange={(e) => {
                          const nextUrl = e.target.value
                          setFailedImages((prev) => ({ ...prev, [fid]: false }))
                          setValues((prev) => ({ ...prev, [fid]: nextUrl }))
                        }}
                      />
                      {!readOnly && (
                        <label
                          className="v3-btn v3-btn--soft"
                          style={{ cursor: busy ? "not-allowed" : "pointer", whiteSpace: "nowrap" }}
                        >
                          <span>Choose image</span>
                          <input
                            type="file"
                            accept="image/*"
                            disabled={busy}
                            aria-label={`Choose image file for ${field.label}`}
                            style={{ display: "none" }}
                            onChange={(e) => {
                              const file = e.target.files?.[0]
                              e.currentTarget.value = ""
                              if (!file) return
                              setErrorMsg("")
                              void compressImageFileToDataUrl(file)
                                .then((dataUrl) => {
                                  setFailedImages((prev) => ({ ...prev, [fid]: false }))
                                  setValues((prev) => ({ ...prev, [fid]: dataUrl }))
                                })
                                .catch((err) => {
                                  setErrorMsg(
                                    err instanceof Error ? err.message : "Could not process selected image",
                                  )
                                })
                            }}
                          />
                        </label>
                      )}
                    </div>
                    {isSafeImageUrl(String(value ?? "")) ? (
                      failedImages[fid] ? (
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            padding: "12px",
                            borderRadius: "12px",
                            background: "var(--sm-surface-subtle, #F5EFEB)",
                            border: "1px dashed var(--sm-border-strong, #CFC6B6)",
                            color: "var(--sm-ink-muted, #53627A)",
                            fontSize: "0.8rem",
                          }}
                        >
                          <ImageIcon size={16} strokeWidth={1.5} aria-hidden="true" />
                          <span>Preview couldn’t load for this image link</span>
                        </div>
                      ) : (
                        <div
                          style={{
                            borderRadius: "12px",
                            overflow: "hidden",
                            border: "1px solid var(--sm-border, #E4DED2)",
                            background: "var(--sm-surface-subtle, #F5EFEB)",
                            maxHeight: "200px",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <img
                            src={String(value).trim()}
                            alt={field.label}
                            style={{
                              display: "block",
                              maxWidth: "100%",
                              maxHeight: "200px",
                              objectFit: "contain",
                            }}
                            onError={() =>
                              setFailedImages((prev) => ({ ...prev, [fid]: true }))
                            }
                          />
                        </div>
                      )
                    ) : String(value ?? "").trim() ? (
                      <span style={{ fontSize: "0.78rem", color: "var(--v3-danger, #B42318)" }}>
                        Enter a secure https:// or image data link to preview
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <input
                    id={inputId}
                    type="text"
                    className="v3-input"
                    readOnly={readOnly}
                    disabled={busy}
                    placeholder={field.placeholder || `Enter ${field.label.toLowerCase()}`}
                    value={String(value ?? "")}
                    onChange={(e) => setValues((prev) => ({ ...prev, [fid]: e.target.value }))}
                  />
                )}
              </div>
            )
          })
        )}

        {spaceId && (
          <div
            className="mt-4 flex flex-col gap-3 border-t pt-4"
            style={{ borderColor: "var(--sm-border, #E4DED2)" }}
          >
            <RelationPicker
              spaceId={spaceId}
              recordId={record.id}
              readOnly={readOnly}
              actorId={actorId}
              candidateRecords={candidateRecords}
              onOpenLinkedRecord={onOpenLinkedRecord}
            />
            <AttachmentPanel
              spaceId={spaceId}
              recordId={record.id}
              readOnly={readOnly}
              actorId={actorId}
            />
            <RecordActivityPanel
              spaceId={spaceId}
              recordId={record.id}
              readOnly={readOnly}
              actorId={actorId}
            />
          </div>
        )}
      </div>

      {/* Sticky Footer */}
      <footer
        style={{
          position: "sticky",
          bottom: 0,
          zIndex: 2,
          padding: "16px 24px",
          background: "var(--sm-surface, #FFFFFF)",
          borderTop: "1px solid var(--sm-border, #E4DED2)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          flexWrap: "wrap",
        }}
      >
        <div>
          {!readOnly && onDelete && (
            confirmDelete ? (
              <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                <button
                  type="button"
                  className="v3-btn v3-btn--danger-xs"
                  disabled={busy}
                  onClick={() => void handleConfirmDelete()}
                >
                  {deleting ? (
                    <>
                      <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />
                      <span>Deleting</span>
                    </>
                  ) : (
                    <span>Confirm delete</span>
                  )}
                </button>
                <button
                  type="button"
                  className="v3-btn v3-btn--ghost-xs"
                  disabled={busy}
                  onClick={() => setConfirmDelete(false)}
                >
                  Keep
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="v3-btn v3-btn--danger-xs"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>Delete</span>
              </button>
            )
          )}
        </div>

        <div style={{ display: "inline-flex", alignItems: "center", gap: "8px", marginLeft: "auto" }}>
          <button
            type="button"
            className="v3-btn v3-btn--ghost"
            disabled={busy}
            onClick={onClose}
          >
            {readOnly ? "Close" : "Cancel"}
          </button>
          {!readOnly && (
            <button type="submit" className="v3-btn v3-btn--primary" disabled={busy}>
              {saving ? (
                <>
                  <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>Saving</span>
                </>
              ) : (
                <>
                  <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>Save</span>
                </>
              )}
            </button>
          )}
        </div>
      </footer>
    </form>
  )
}

/**
 * Accessible opaque slide-over drawer for viewing and editing any Space entry across all 13 V4 field types.
 */
export function RowDetailDrawer({
  open,
  onOpenChange,
  entityId,
  entity,
  record,
  readOnly = false,
  saving = false,
  onSave,
  onDelete,
  spaceId,
  actorId,
  candidateRecords,
  onOpenLinkedRecord,
}: RowDetailDrawerProps) {
  const isOpen = Boolean(open && record)

  return (
    <Dialog.Root open={isOpen} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop
          className="fixed inset-0 z-50"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 120,
            backgroundColor: "rgba(0, 0, 0, 0.4)",
          }}
        />
        <Dialog.Popup
          className="z-50"
          style={{
            position: "fixed",
            top: "50%",
            right: "16px",
            transform: "translateY(-50%)",
            width: "min(520px, calc(100vw - 24px))",
            maxHeight: "88vh",
            zIndex: 121,
            backgroundColor: "var(--sm-surface, #FFFFFF)",
            color: "var(--sm-ink, #0F1D3A)",
            border: "1px solid var(--sm-border, rgba(0, 0, 0, 0.08))",
            borderRadius: "20px",
            boxShadow: "var(--sm-shadow-elevated, 0 12px 32px rgba(0, 0, 0, 0.12))",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          {record && (
            <RowDetailEditorBody
              key={`${record.id}:${record.recordVersion}:${open ? "open" : "closed"}`}
              entityId={entityId}
              entity={entity}
              record={record}
              readOnly={readOnly}
              saving={saving}
              onSave={onSave}
              onDelete={onDelete}
              onClose={() => onOpenChange(false)}
              spaceId={spaceId}
              actorId={actorId}
              candidateRecords={candidateRecords}
              onOpenLinkedRecord={onOpenLinkedRecord}
            />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
