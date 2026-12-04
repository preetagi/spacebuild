import { useState, type KeyboardEvent } from "react"
import { X } from "lucide-react"
import type { SpaceFieldDefinition as EntityFieldSpec } from "@space-mango/spec"
import { normalizeTagsValue } from "./formatters"

export function TagsFieldInput({
  inputId,
  field,
  value,
  disabled,
  onChange,
}: {
  inputId: string
  field: EntityFieldSpec
  value: unknown
  disabled: boolean
  onChange: (next: string[]) => void
}) {
  const [draft, setDraft] = useState("")
  const tags = normalizeTagsValue(value)

  const addTag = (raw: string) => {
    const clean = raw.trim()
    if (!clean) return
    if (!tags.includes(clean)) {
      onChange([...tags, clean])
    }
    setDraft("")
  }

  const removeTag = (target: string) => {
    onChange(tags.filter((item) => item !== target))
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault()
      addTag(draft)
    } else if (e.key === "Backspace" && !draft && tags.length > 0) {
      removeTag(tags[tags.length - 1])
    }
  }

  const suggested = (field.options ?? []).filter((opt) => !tags.includes(opt))

  return (
    <div className="v3-tag-input-wrap">
      {tags.length > 0 && (
        <div className="v3-tags-row">
          {tags.map((tag) => (
            <span key={tag} className="v3-tag-chip">
              <span>{tag}</span>
              {!disabled && (
                <button
                  type="button"
                  className="v3-tag-remove-btn"
                  aria-label={`Remove ${tag}`}
                  onClick={() => removeTag(tag)}
                >
                  <X size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {!disabled && (
        <div className="v3-tag-add-row">
          <input
            id={inputId}
            type="text"
            className="v3-input"
            placeholder={field.placeholder || "Type tag & press Enter"}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={() => {
              if (draft.trim()) addTag(draft)
            }}
          />
          <button
            type="button"
            className="v3-btn v3-btn--ghost-xs"
            disabled={!draft.trim()}
            onClick={() => addTag(draft)}
          >
            Add
          </button>
        </div>
      )}
      {!disabled && suggested.length > 0 && (
        <div className="v3-tags-row">
          {suggested.map((opt) => (
            <button
              key={opt}
              type="button"
              className="v3-tag-suggestion"
              onClick={() => addTag(opt)}
            >
              + {opt}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
