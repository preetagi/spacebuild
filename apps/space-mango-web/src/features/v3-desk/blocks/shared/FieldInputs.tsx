import { Star } from "lucide-react"
import type { SpaceFieldDefinition as EntityFieldSpec } from "@space-mango/spec"
import {
  isSafeImageUrl,
  normalizeDateTimeInputValue,
  normalizeTagsValue,
  resolveCurrencySymbol,
  toDateKey,
} from "./formatters"
import { TagsFieldInput } from "./TagsFieldInput"

export function RichFieldInput({
  inputId,
  field,
  value,
  disabled,
  compact = false,
  onChange,
}: {
  inputId?: string
  field: EntityFieldSpec
  value: unknown
  disabled: boolean
  compact?: boolean
  onChange: (nextVal: unknown) => void
}) {
  const inputCls = compact ? "v3-input v3-input--cell" : "v3-input"
  const selectCls = compact ? "v3-input v3-input--cell" : "v3-select"

  if (field.options && field.options.length > 0 && field.type !== "tags") {
    return (
      <select
        id={inputId}
        className={selectCls}
        aria-label={field.label}
        value={String(value ?? "")}
        disabled={disabled}
        required={field.required}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Choose {field.label.toLowerCase()}…</option>
        {field.options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
    )
  }

  if (field.type === "currency") {
    return (
      <div className="v3-currency-input-wrap">
        <span className="v3-currency-prefix">{resolveCurrencySymbol(field.currencyCode)}</span>
        <input
          id={inputId}
          type="number"
          className={inputCls}
          aria-label={field.label}
          min={field.minimum}
          max={field.maximum}
          step={field.step ?? 0.01}
          placeholder={field.placeholder || "0.00"}
          value={value === "" || value === null || value === undefined ? "" : String(value)}
          disabled={disabled}
          required={field.required}
          onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
        />
      </div>
    )
  }

  if (field.type === "number") {
    return (
      <input
        id={inputId}
        type="number"
        className={inputCls}
        aria-label={field.label}
        min={field.minimum}
        max={field.maximum}
        step={field.step ?? "any"}
        placeholder={field.placeholder || "0"}
        value={value === "" || value === null || value === undefined ? "" : String(value)}
        disabled={disabled}
        required={field.required}
        onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
      />
    )
  }

  if (field.type === "rating") {
    const maxR = Math.max(1, Math.min(10, Math.round(field.maxRating ?? 5)))
    const current = Math.max(0, Math.min(maxR, Math.round(Number(value) || 0)))
    return (
      <div id={inputId} className="v3-rating-stars" role="group" aria-label={field.label}>
        {Array.from({ length: maxR }, (_, i) => i + 1).map((n) => {
          const filled = n <= current
          return (
            <button
              key={n}
              type="button"
              className={`v3-rating-star-btn ${filled ? "v3-rating-star--filled" : ""}`}
              disabled={disabled}
              aria-pressed={filled}
              aria-label={`Rate ${n} out of ${maxR}`}
              onClick={() => onChange(current === n && !field.required ? 0 : n)}
            >
              <Star size={compact ? 14 : 16} fill={filled ? "currentColor" : "none"} aria-hidden="true" />
            </button>
          )
        })}
      </div>
    )
  }

  if (field.type === "progress") {
    const pct = Number.isFinite(Number(value))
      ? Math.max(0, Math.min(100, Math.round(Number(value))))
      : 0
    return (
      <div className="v3-progress-range-wrap">
        <input
          id={inputId}
          type="range"
          min={0}
          max={100}
          step={field.step ?? 1}
          disabled={disabled}
          value={pct}
          aria-label={field.label}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <span className="v3-progress-badge">{pct}%</span>
      </div>
    )
  }

  if (field.type === "tags") {
    return compact ? (
      <input
        id={inputId}
        type="text"
        className={inputCls}
        aria-label={field.label}
        placeholder="Comma-separated tags…"
        value={normalizeTagsValue(value).join(", ")}
        disabled={disabled}
        onChange={(e) => onChange(normalizeTagsValue(e.target.value))}
      />
    ) : (
      <TagsFieldInput
        inputId={inputId || ""}
        field={field}
        value={value}
        disabled={disabled}
        onChange={onChange}
      />
    )
  }

  if (field.type === "textarea") {
    return compact ? (
      <input
        id={inputId}
        type="text"
        className={inputCls}
        aria-label={field.label}
        placeholder={field.placeholder || ""}
        value={String(value ?? "")}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    ) : (
      <textarea
        id={inputId}
        className="v3-input v3-textarea"
        rows={3}
        placeholder={field.placeholder || `Add ${field.label.toLowerCase()}…`}
        value={String(value ?? "")}
        disabled={disabled}
        required={field.required}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  }

  if (field.type === "datetime") {
    return (
      <input
        id={inputId}
        type="datetime-local"
        className={inputCls}
        aria-label={field.label}
        value={normalizeDateTimeInputValue(value)}
        disabled={disabled}
        required={field.required}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  }

  if (field.type === "date") {
    return (
      <input
        id={inputId}
        type="date"
        className={inputCls}
        aria-label={field.label}
        value={toDateKey(value)}
        disabled={disabled}
        required={field.required}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  }

  if (field.type === "email") {
    return (
      <input
        id={inputId}
        type="email"
        className={inputCls}
        aria-label={field.label}
        placeholder={field.placeholder || "name@example.com"}
        value={String(value ?? "")}
        disabled={disabled}
        required={field.required}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  }

  if (field.type === "url") {
    return (
      <input
        id={inputId}
        type="url"
        className={inputCls}
        aria-label={field.label}
        placeholder={field.placeholder || "https://example.com"}
        value={String(value ?? "")}
        disabled={disabled}
        required={field.required}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  }

  if (field.type === "image") {
    const str = String(value ?? "").trim()
    return (
      <div className="v3-image-input-wrap">
        <input
          id={inputId}
          type="url"
          className={inputCls}
          aria-label={field.label}
          placeholder={field.placeholder || "https://… or data:image/…"}
          value={String(value ?? "")}
          disabled={disabled}
          required={field.required}
          onChange={(e) => onChange(e.target.value)}
        />
        {!compact && isSafeImageUrl(str) && (
          <img src={str} alt={field.label} className="v3-cell-thumb" width={36} height={36} />
        )}
      </div>
    )
  }

  if (field.type === "boolean") {
    return (
      <input
        id={inputId}
        type="checkbox"
        checked={Boolean(value)}
        disabled={disabled}
        aria-label={field.label}
        onChange={(e) => onChange(e.target.checked)}
      />
    )
  }

  return (
    <input
      id={inputId}
      type="text"
      className={inputCls}
      aria-label={field.label}
      placeholder={field.placeholder ?? ""}
      value={String(value ?? "")}
      disabled={disabled}
      required={field.required}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}
