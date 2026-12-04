import { useState } from "react"
import { ExternalLink, Image as ImageIcon, Mail, Star } from "lucide-react"
import type { SpaceFieldDefinition as EntityFieldSpec } from "@space-mango/spec"
import {
  formatCellValue,
  isSafeEmailAddress,
  isSafeHttpUrl,
  isSafeImageUrl,
  normalizeTagsValue,
} from "./formatters"

export function RecordCellDisplay({
  value,
  field,
  writable,
  onQuickUpdate,
}: {
  value: unknown
  field: EntityFieldSpec
  writable: boolean
  onQuickUpdate?: (nextValue: unknown) => void
}) {
  const [imgFailed, setImgFailed] = useState(false)

  if (field.type === "rating") {
    const maxR = Math.max(1, Math.min(10, Math.round(field.maxRating ?? 5)))
    const current = Math.max(0, Math.min(maxR, Math.round(Number(value) || 0)))
    return (
      <div className="v3-rating-stars" role={writable ? "group" : undefined} aria-label={field.label}>
        {Array.from({ length: maxR }, (_, idx) => idx + 1).map((n) => {
          const filled = n <= current
          if (!writable || !onQuickUpdate) {
            return (
              <Star
                key={n}
                size={16}
                strokeWidth={1.5}
                className={filled ? "v3-rating-star--filled" : "v3-rating-star--empty"}
                fill={filled ? "currentColor" : "none"}
                aria-hidden="true"
              />
            )
          }
          return (
            <button
              key={n}
              type="button"
              className={`v3-rating-star-btn v3-rating-star-btn--compact ${
                filled ? "v3-rating-star--filled" : ""
              }`}
              aria-label={`Rate ${n} out of ${maxR}`}
              aria-pressed={filled}
              onClick={(e) => {
                e.stopPropagation()
                onQuickUpdate(current === n && !field.required ? 0 : n)
              }}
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
      <div className="v3-progress-cell" aria-label={`${field.label}: ${pct}%`}>
        <div className="v3-progress-track">
          <div className="v3-progress-fill" style={{ width: `${pct}%` }} />
        </div>
        <span className="v3-progress-label tabular-nums">{pct}%</span>
      </div>
    )
  }

  if (field.type === "tags") {
    const tags = normalizeTagsValue(value)
    if (tags.length === 0) return <span>—</span>
    return (
      <div className="v3-tags-row">
        {tags.slice(0, 4).map((tag) => (
          <span key={tag} className="v3-tag-chip">
            {tag}
          </span>
        ))}
        {tags.length > 4 && <span className="v3-tag-chip">+{tags.length - 4}</span>}
      </div>
    )
  }

  if (field.type === "email") {
    const str = String(value ?? "").trim()
    if (!str) return <span>—</span>
    if (!isSafeEmailAddress(str)) return <span>{str}</span>
    return (
      <a
        href={`mailto:${str}`}
        className="v3-cell-link"
        onClick={(e) => e.stopPropagation()}
      >
        <Mail size={16} strokeWidth={1.5} aria-hidden="true" />
        <span>{str}</span>
      </a>
    )
  }

  if (field.type === "url") {
    const str = String(value ?? "").trim()
    if (!str) return <span>—</span>
    if (!isSafeHttpUrl(str)) return <span>{str}</span>
    let display = str
    try {
      display = new URL(str).hostname.replace(/^www\./, "")
    } catch {
      display = str
    }
    return (
      <a
        href={str}
        target="_blank"
        rel="noopener noreferrer"
        className="v3-cell-link"
        onClick={(e) => e.stopPropagation()}
      >
        <span>{display}</span>
        <ExternalLink size={16} strokeWidth={1.5} aria-hidden="true" />
      </a>
    )
  }

  if (field.type === "image") {
    const str = String(value ?? "").trim()
    if (!str) return <span>—</span>
    if (!isSafeImageUrl(str) || imgFailed) {
      return (
        <span className="v3-cell-thumb-fallback" title="Image link">
          <ImageIcon size={16} strokeWidth={1.5} aria-hidden="true" />
        </span>
      )
    }
    return (
      <img
        src={str}
        alt={field.label}
        className="v3-cell-thumb"
        width={36}
        height={36}
        onError={() => setImgFailed(true)}
      />
    )
  }

  if (field.type === "textarea") {
    const str = String(value ?? "").trim()
    if (!str) return <span>—</span>
    return (
      <span className="v3-cell-snippet" title={str}>
        {str}
      </span>
    )
  }

  if (field.type === "boolean") {
    return (
      <span className={`v3-status-pill ${value ? "v3-status-pill--success" : "v3-status-pill--neutral"}`}>
        {value ? "Yes" : "No"}
      </span>
    )
  }

  return <span>{formatCellValue(value, field)}</span>
}
