import { evaluateFormula } from "@space-mango/spec/formula"
import type {
  CardAccess as CardAccessLevel,
  SpaceEntityDefinition as EntitySpec,
  SpaceFieldDefinition as EntityFieldSpec,
  SpaceQueryDefinition as QuerySpec,
} from "@space-mango/spec"
import type { FilterPredicate, SpaceRecord } from "../../desk/ui-types"
import type { ViewFilterState } from "./types"

export const CHART_PALETTE = [
  "var(--sm-accent)",
  "var(--sm-ink)",
  "var(--sm-ink-muted)",
  "var(--sm-border-strong)",
  "var(--sm-accent-highlight)",
]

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

export function canWriteAccess(access: CardAccessLevel, readOnly = false): boolean {
  if (readOnly) return false
  return access === "use" || access === "shape"
}

export function resolveCurrencySymbol(code?: string): string {
  const upper = (code || "USD").trim().toUpperCase()
  return CURRENCY_SYMBOLS[upper] || upper
}

export function formatCurrencyValue(
  value: unknown,
  currencyCode?: string,
  precision?: number,
): string {
  const num = Number(value)
  if (!Number.isFinite(num)) return String(value ?? "—")
  const code = (currencyCode || "USD").trim().toUpperCase()
  const hasPrecision = typeof precision === "number" && Number.isInteger(precision) && precision >= 0
  const maxDigits = hasPrecision ? Math.min(10, precision) : Number.isInteger(num) ? 0 : 2
  const minDigits = hasPrecision ? Math.min(10, precision) : undefined
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: code,
      minimumFractionDigits: minDigits,
      maximumFractionDigits: maxDigits,
    }).format(num)
  } catch {
    return `${resolveCurrencySymbol(code)}${num.toLocaleString(undefined, {
      minimumFractionDigits: minDigits,
      maximumFractionDigits: maxDigits,
    })}`
  }
}

export function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === "https:" || parsed.protocol === "http:"
  } catch {
    return false
  }
}

export function isSafeImageUrl(raw: string): boolean {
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

export function isSafeEmailAddress(raw: string): boolean {
  const trimmed = raw.trim()
  return Boolean(trimmed) && !/[\s\r\n<>]/.test(trimmed) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
}

export function normalizeTagsValue(raw: unknown): string[] {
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

export function toDateKey(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return ""
  const trimmed = raw.trim()
  const isoPrefix = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed)
  if (isoPrefix) return isoPrefix[1]
  const d = new Date(trimmed)
  if (Number.isNaN(d.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function formatLocalDateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function normalizeDateTimeInputValue(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return ""
  const trimmed = raw.trim()
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) return trimmed
  const d = new Date(trimmed)
  if (Number.isNaN(d.getTime())) {
    const partial = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/.exec(trimmed)
    return partial ? partial[1] : ""
  }
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatDateDisplay(raw: unknown, withTime = false): string {
  if (typeof raw !== "string" || !raw.trim()) return "—"
  const trimmed = raw.trim()
  if (!withTime && /^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split("-").map(Number)
    const dt = new Date(y, m - 1, d)
    return dt.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
  }
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) return trimmed
  return withTime
    ? parsed.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : parsed.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
}

export function formatCellValue(value: unknown, field?: EntityFieldSpec): string {
  if (value === null || value === undefined || value === "") return "—"
  if (field?.type === "boolean") return value ? "Yes" : "No"
  if (field?.type === "currency") {
    return formatCurrencyValue(value, field.currencyCode, field.precision)
  }
  if (field?.type === "progress") {
    const n = Number(value)
    if (!Number.isFinite(n)) return "—"
    const clamped = Math.max(0, Math.min(100, n))
    if (typeof field.precision === "number" && Number.isInteger(field.precision)) {
      const p = Math.max(0, Math.min(10, field.precision))
      return `${clamped.toFixed(p)}%`
    }
    return `${Math.round(clamped)}%`
  }
  if (field?.type === "rating") {
    const maxR = Math.max(1, Math.min(10, Math.round(field.maxRating ?? 5)))
    const n = Number(value)
    return Number.isFinite(n) && n > 0 ? `${n}/${maxR}` : "—"
  }
  if (field?.type === "tags") {
    const list = normalizeTagsValue(value)
    return list.length > 0 ? list.join(", ") : "—"
  }
  if (field?.type === "date") return formatDateDisplay(value, false)
  if (field?.type === "datetime") return formatDateDisplay(value, true)
  if (field?.type === "number") {
    const num = typeof value === "number" ? value : Number(value)
    if (Number.isFinite(num) && (typeof value === "number" || String(value).trim() !== "")) {
      if (typeof field.precision === "number" && Number.isInteger(field.precision)) {
        const p = Math.max(0, Math.min(10, field.precision))
        return num.toLocaleString(undefined, {
          minimumFractionDigits: p,
          maximumFractionDigits: p,
        })
      }
      return Number.isInteger(num)
        ? num.toLocaleString()
        : num.toLocaleString(undefined, { maximumFractionDigits: 2 })
    }
  }
  if (field?.type === "image" && typeof value === "string") return "Image"
  return String(value)
}

/**
 * Resolves a record's field value, evaluating `field.formula` deterministically when defined.
 */
export function resolveRecordFieldValue(
  record: Pick<SpaceRecord, "values">,
  fieldId: string,
  entity?: EntitySpec,
  visited: Set<string> = new Set(),
): unknown {
  const field = entity?.fields?.[fieldId]
  if (!field?.formula) {
    return record.values[fieldId]
  }
  if (visited.has(fieldId)) {
    return null
  }
  const nextVisited = new Set(visited)
  nextVisited.add(fieldId)

  const rowValues: Record<string, unknown> = { ...record.values }
  if (entity?.fields) {
    for (const [fid, f] of Object.entries(entity.fields)) {
      if (fid !== fieldId && f.formula && rowValues[fid] === undefined) {
        rowValues[fid] = resolveRecordFieldValue(record, fid, entity, nextVisited)
      }
      if (f.slug && rowValues[f.slug] === undefined && rowValues[fid] !== undefined) {
        rowValues[f.slug] = rowValues[fid]
      }
    }
  }
  return evaluateFormula(field.formula, rowValues)
}

/**
 * Fills safe defaults for missing required and date/datetime fields before creating a record.
 */
export function applyRequiredRecordDefaults(
  entity: EntitySpec | undefined,
  initialValues: Record<string, unknown>,
  fallbackLabel = "New item",
  numericFallback = 1,
): Record<string, unknown> {
  if (!entity) return { ...initialValues }
  const payload: Record<string, unknown> = { ...initialValues }
  const todayStr = formatLocalDateKey(new Date())
  const nowIso = new Date().toISOString()

  for (const [fid, f] of Object.entries(entity.fields)) {
    if (f.formula || payload[fid] !== undefined) continue
    if (f.defaultValue !== undefined) {
      payload[fid] = f.defaultValue
      continue
    }
    if (f.type === "date") {
      payload[fid] = todayStr
    } else if (f.type === "datetime") {
      payload[fid] = nowIso
    } else if (f.required) {
      if (f.options && f.options.length > 0) payload[fid] = f.options[0]
      else if (f.type === "number" || f.type === "currency" || f.type === "progress") {
        payload[fid] = numericFallback
      } else if (f.type === "boolean") {
        payload[fid] = false
      } else {
        payload[fid] = fallbackLabel
      }
    }
  }
  return payload
}

export function statusToneClass(value: unknown): string {
  const v = String(value ?? "").toLowerCase()
  if (/\b(done|completed?|given|paid|approved|closed|ready|active|won)\b/.test(v)) {
    return "v3-status-pill--success"
  }
  if (/\b(progress|pending|scheduled|review|upcoming|planned|building)\b/.test(v)) {
    return "v3-status-pill--warning"
  }
  if (/\b(overdue|blocked|urgent|cancel|delayed|risk|failed)\b/.test(v)) {
    return "v3-status-pill--danger"
  }
  return "v3-status-pill--neutral"
}

export function memberInitials(name: string | null | undefined): string {
  const clean = (name || "You").trim()
  const parts = clean.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  }
  return clean.slice(0, 2).toUpperCase() || "SM"
}

function resolveRelativeDate(token: string): string {
  const match = /^\$today([+-]\d+)d$/.exec(token)
  const base = new Date()
  if (match) {
    base.setDate(base.getDate() + Number(match[1]))
  }
  return formatLocalDateKey(base)
}

export function matchesPredicate(
  record: SpaceRecord,
  predicate?: FilterPredicate,
  entity?: EntitySpec,
): boolean {
  if (!predicate) return true
  const logicalChildren = predicate.children ?? predicate.predicates ?? []
  if (predicate.op === "and") {
    return logicalChildren.every((child) => matchesPredicate(record, child, entity))
  }
  if (predicate.op === "or") {
    return logicalChildren.some((child) => matchesPredicate(record, child, entity))
  }
  if (!predicate.fieldId) return true
  const rawLeft = resolveRecordFieldValue(record, predicate.fieldId, entity)
  const rawRight =
    typeof predicate.value === "string" && predicate.value.startsWith("$today")
      ? resolveRelativeDate(predicate.value)
      : predicate.value

  if (predicate.op === "in" && Array.isArray(rawRight)) {
    return rawRight.some((v) => v === rawLeft)
  }

  if (rawLeft === null || rawLeft === undefined) return false
  if (predicate.op === "eq") return rawLeft === rawRight
  if (predicate.op === "neq" || predicate.op === "ne") return rawLeft !== rawRight
  if (predicate.op === "contains") {
    return String(rawLeft).toLowerCase().includes(String(rawRight ?? "").toLowerCase())
  }

  const leftNum = typeof rawLeft === "number" ? rawLeft : Number(rawLeft)
  const rightNum = typeof rawRight === "number" ? rawRight : Number(rawRight)
  if (!Number.isNaN(leftNum) && !Number.isNaN(rightNum) && typeof rawLeft === "number") {
    if (predicate.op === "gt") return leftNum > rightNum
    if (predicate.op === "gte") return leftNum >= rightNum
    if (predicate.op === "lt") return leftNum < rightNum
    if (predicate.op === "lte") return leftNum <= rightNum
  }

  const leftStr = String(rawLeft)
  const rightStr = String(rawRight ?? "")
  if (predicate.op === "gt") return leftStr > rightStr
  if (predicate.op === "gte") return leftStr >= rightStr
  if (predicate.op === "lt") return leftStr < rightStr
  if (predicate.op === "lte") return leftStr <= rightStr
  return false
}

export function computeLocalQueryValue(
  querySpec: QuerySpec | undefined,
  recordsByEntity: Record<string, SpaceRecord[]>,
  entity?: EntitySpec,
): number | null {
  if (!querySpec) return null
  const records = (recordsByEntity[querySpec.entityId] ?? []).filter(
    (record) => !record.archived && matchesPredicate(record, querySpec.filter, entity),
  )
  if (querySpec.aggregate === "count") return records.length
  if (!querySpec.fieldId) return records.length
  const targetFieldId = querySpec.fieldId
  const nums = records
    .map((record) => {
      const raw = resolveRecordFieldValue(record, targetFieldId, entity)
      return raw === null || raw === undefined || raw === "" ? Number.NaN : Number(raw)
    })
    .filter((n) => Number.isFinite(n))
  if (nums.length === 0) return 0
  if (querySpec.aggregate === "sum") return nums.reduce((acc, n) => acc + n, 0)
  if (querySpec.aggregate === "avg") return nums.reduce((acc, n) => acc + n, 0) / nums.length
  if (querySpec.aggregate === "min") return Math.min(...nums)
  if (querySpec.aggregate === "max") return Math.max(...nums)
  return records.length
}

export function applyViewFilter(
  records: SpaceRecord[],
  filter: ViewFilterState | undefined,
  entity: EntitySpec | undefined,
): SpaceRecord[] {
  if (!filter || !entity) return records
  const q = filter.search.trim().toLowerCase()
  const statusTarget = filter.status.trim()
  const tagTarget = filter.tag.trim().toLowerCase()
  const dateFrom = filter.dateFrom.trim()
  const dateTo = filter.dateTo.trim()

  if (!q && !statusTarget && !tagTarget && !dateFrom && !dateTo) {
    return records
  }

  const fieldEntries = Object.entries(entity.fields || {})
  const statusFieldIds = fieldEntries
    .filter(([, f]) => Array.isArray(f.options) && f.options.length > 0 && f.type !== "tags")
    .map(([fid]) => fid)
  const tagFieldIds = fieldEntries
    .filter(([, f]) => f.type === "tags")
    .map(([fid]) => fid)
  const dateFieldIds = fieldEntries
    .filter(([, f]) => f.type === "date" || f.type === "datetime")
    .map(([fid]) => fid)

  return records.filter((rec) => {
    if (q) {
      const hitValues = fieldEntries.some(([fid]) => {
        const val = rec.values[fid]
        if (Array.isArray(val)) return val.join(" ").toLowerCase().includes(q)
        return String(val ?? "").toLowerCase().includes(q)
      })
      const hitActor = String(rec.updatedByName ?? "").toLowerCase().includes(q)
      if (!hitValues && !hitActor) return false
    }

    if (statusTarget && statusFieldIds.length > 0) {
      const matched = statusFieldIds.some((fid) => String(rec.values[fid] ?? "") === statusTarget)
      if (!matched) return false
    }

    if (tagTarget && tagFieldIds.length > 0) {
      const matched = tagFieldIds.some((fid) =>
        normalizeTagsValue(rec.values[fid]).some((t) => t.toLowerCase() === tagTarget),
      )
      if (!matched) return false
    }

    if ((dateFrom || dateTo) && dateFieldIds.length > 0) {
      const matched = dateFieldIds.some((fid) => {
        const key = toDateKey(rec.values[fid])
        if (!key) return false
        if (dateFrom && key < dateFrom) return false
        if (dateTo && key > dateTo) return false
        return true
      })
      if (!matched) return false
    }

    return true
  })
}

export function pickPrimaryLabelField(
  entity: EntitySpec | undefined,
  preferredIds: Array<string | undefined> = [],
): string | undefined {
  if (!entity) return undefined
  for (const id of preferredIds) {
    if (id && entity.fields[id]) return id
  }
  const entries = Object.entries(entity.fields)
  const textEntry =
    entries.find(([, f]) => f.type === "string" && !(f.options && f.options.length > 0)) ??
    entries.find(([, f]) => f.type === "string" || f.type === "textarea") ??
    entries[0]
  return textEntry?.[0]
}

export function pickDateField(
  entity: EntitySpec | undefined,
  preferredIds: Array<string | undefined> = [],
): string | undefined {
  if (!entity) return undefined
  for (const id of preferredIds) {
    if (id && entity.fields[id]) return id
  }
  return Object.entries(entity.fields).find(
    ([, f]) => f.type === "date" || f.type === "datetime",
  )?.[0]
}

export function pickStatusField(
  entity: EntitySpec | undefined,
  preferredIds: Array<string | undefined> = [],
): string | undefined {
  if (!entity) return undefined
  for (const id of preferredIds) {
    if (id && entity.fields[id]) return id
  }
  return Object.entries(entity.fields).find(
    ([, f]) => Array.isArray(f.options) && f.options.length > 0 && f.type !== "tags",
  )?.[0]
}
