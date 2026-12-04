import { useState } from "react"
import { Star, Upload } from "lucide-react"
import type { SpaceFieldDefinition as EntityFieldSpec } from "@space-mango/spec"
import {
  isSafeImageUrl,
  normalizeDateTimeInputValue,
  normalizeTagsValue,
  resolveCurrencySymbol,
  toDateKey,
} from "./formatters"
import { TagsFieldInput } from "./TagsFieldInput"

export const MAX_IMAGE_INPUT_BYTES = 10 * 1024 * 1024
export const MAX_IMAGE_DATA_URL_BYTES = 120 * 1024
export const MAX_IMAGE_DIMENSION = 960
export const IMAGE_COMPRESSION_QUALITY = 0.78

/**
 * Validates a candidate image file before reading or encoding it.
 */
export function validateImageFileCandidate(
  file: { type?: string; size?: number; name?: string } | null | undefined,
): { ok: true } | { ok: false; error: string } {
  if (!file) {
    return { ok: false, error: "Please choose an image file." }
  }
  const mime = String(file.type || "").toLowerCase()
  const name = String(file.name || "").toLowerCase()
  const looksLikeImageExt = /\.(png|jpe?g|gif|webp|avif|bmp|heic|heif|svg)$/i.test(name)
  if (!mime.startsWith("image/") && !(mime === "" && looksLikeImageExt)) {
    return { ok: false, error: "Only image files (PNG, JPEG, WebP, GIF, AVIF) are supported." }
  }
  const size = typeof file.size === "number" ? file.size : 0
  if (size <= 0) {
    return { ok: false, error: "Selected image file is empty." }
  }
  if (size > MAX_IMAGE_INPUT_BYTES) {
    return { ok: false, error: "Image file is too large (max 10 MB before compression)." }
  }
  return { ok: true }
}

/**
 * Validates an encoded image data URL against allowed formats and the 120 KB payload budget.
 */
export function validateImageDataUrl(
  dataUrl: string,
  maxBytes = MAX_IMAGE_DATA_URL_BYTES,
): { ok: true } | { ok: false; error: string } {
  const trimmed = String(dataUrl || "").trim()
  if (!/^data:image\/(webp|jpeg|jpg|png|gif|avif);base64,[a-z0-9+/=]+$/i.test(trimmed)) {
    return { ok: false, error: "Encoded image must be a valid base64 image data URL." }
  }
  const byteLength = new TextEncoder().encode(trimmed).length
  if (byteLength > maxBytes) {
    return { ok: false, error: "Compressed image exceeds 120 KB limit. Please choose a smaller image." }
  }
  return { ok: true }
}

/**
 * Downscales and compresses an image File client-side via <canvas> (max 960px, WebP/JPEG 0.78, <= 120 KB).
 */
export async function compressImageFileToDataUrl(file: File): Promise<string> {
  const check = validateImageFileCandidate(file)
  if (!check.ok) {
    throw new Error(check.error)
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error("Could not decode the selected image file."))
      el.src = objectUrl
    })

    const naturalW = img.naturalWidth || img.width || 1
    const naturalH = img.naturalHeight || img.height || 1
    const baseScale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(naturalW, naturalH))

    const renderAt = (scaleFactor: number, quality: number, mime: "image/webp" | "image/jpeg"): string => {
      const width = Math.max(1, Math.round(naturalW * baseScale * scaleFactor))
      const height = Math.max(1, Math.round(naturalH * baseScale * scaleFactor))
      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext("2d")
      if (!ctx) throw new Error("Canvas 2D context is unavailable.")
      ctx.drawImage(img, 0, 0, width, height)
      const encoded = canvas.toDataURL(mime, quality)
      if (!encoded.startsWith(`data:${mime}`)) {
        return canvas.toDataURL("image/jpeg", quality)
      }
      return encoded
    }

    const attempts: Array<[number, number, "image/webp" | "image/jpeg"]> = [
      [1, IMAGE_COMPRESSION_QUALITY, "image/webp"],
      [1, 0.6, "image/webp"],
      [0.75, 0.55, "image/webp"],
      [0.6, 0.5, "image/jpeg"],
    ]

    for (const [scaleFactor, quality, mime] of attempts) {
      const candidate = renderAt(scaleFactor, quality, mime)
      const dataCheck = validateImageDataUrl(candidate, MAX_IMAGE_DATA_URL_BYTES)
      if (dataCheck.ok) {
        return candidate
      }
    }

    throw new Error("Compressed image exceeds 120 KB limit. Please choose a smaller image.")
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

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
  const [imageError, setImageError] = useState("")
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
        <option value="">Choose {field.label.toLowerCase()}</option>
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
              <Star size={16} strokeWidth={1.5} fill={filled ? "currentColor" : "none"} aria-hidden="true" />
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
        <span className="v3-progress-badge tabular-nums">{pct}%</span>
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
        placeholder="Comma-separated tags"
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
        placeholder={field.placeholder || `Add ${field.label.toLowerCase()}`}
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
      <div className="v3-image-input-wrap" style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <input
            id={inputId}
            type="url"
            className={inputCls}
            aria-label={field.label}
            placeholder={field.placeholder || "https:// or data:image/"}
            value={String(value ?? "")}
            disabled={disabled}
            required={field.required}
            onChange={(e) => {
              setImageError("")
              onChange(e.target.value)
            }}
          />
          {!disabled && (
            <label
              className="v3-btn v3-btn--ghost-xs"
              style={{ cursor: "pointer", whiteSpace: "nowrap" }}
              title="Upload or capture image"
            >
              <Upload size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>{compact ? "" : "Upload"}</span>
              <input
                type="file"
                accept="image/*"
                aria-label={`Upload image for ${field.label}`}
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.currentTarget.value = ""
                  if (!file) return
                  setImageError("")
                  void compressImageFileToDataUrl(file)
                    .then((dataUrl) => onChange(dataUrl))
                    .catch((err) => {
                      setImageError(err instanceof Error ? err.message : "Invalid image file.")
                    })
                }}
              />
            </label>
          )}
          {!compact && isSafeImageUrl(str) && (
            <img src={str} alt={field.label} className="v3-cell-thumb" width={36} height={36} />
          )}
        </div>
        {imageError && (
          <span role="alert" style={{ fontSize: "0.75rem", color: "var(--v3-danger)" }}>
            {imageError}
          </span>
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
