import type {
  SpaceAiTaskDefinition as AiTaskSpec,
  SpaceEntityDefinition as EntitySpec,
} from "@space-mango/spec"
import type { SpaceRecord } from "../../desk/ui-types"
import { isSafeHttpUrl, isSafeImageUrl, normalizeTagsValue } from "../shared/formatters"

export function buildInitialFormValues(
  fieldIds: string[],
  entity: EntitySpec | undefined,
  record: SpaceRecord | null,
): Record<string, unknown> {
  const next: Record<string, unknown> = {}
  for (const fieldId of fieldIds) {
    const field = entity?.fields[fieldId]
    if (!field) continue
    if (record && record.values[fieldId] !== undefined && record.values[fieldId] !== null) {
      next[fieldId] =
        field.type === "tags" ? normalizeTagsValue(record.values[fieldId]) : record.values[fieldId]
    } else if (field.type === "boolean") {
      next[fieldId] = false
    } else if (field.type === "tags") {
      next[fieldId] = []
    } else if (field.type === "progress" || field.type === "rating") {
      next[fieldId] = 0
    } else {
      next[fieldId] = ""
    }
  }
  return next
}

export function mapAiOutputToFieldValues(
  aiResult: Record<string, unknown>,
  entity: EntitySpec | undefined,
  fieldIds: string[],
): Record<string, unknown> {
  if (!entity) return {}
  const mapped: Record<string, unknown> = {}
  for (const fieldId of fieldIds) {
    const field = entity.fields[fieldId]
    if (!field) continue
    if (aiResult[fieldId] !== undefined && aiResult[fieldId] !== null) {
      mapped[fieldId] = aiResult[fieldId]
    } else if (aiResult[field.slug] !== undefined && aiResult[field.slug] !== null) {
      mapped[fieldId] = aiResult[field.slug]
    }
  }
  return mapped
}

export function aiTaskNeedsPhoto(aiTask: AiTaskSpec | undefined): boolean {
  if (!aiTask) return false
  const props = aiTask.inputSchema.properties as Record<string, { format?: string }> | undefined
  if (!props) return false
  return Object.values(props).some((prop) => prop?.format === "image-data-url")
}

export function validateAndCleanFormValues(
  fieldIds: string[],
  entity: EntitySpec,
  values: Record<string, unknown>,
): { ok: true; cleaned: Record<string, unknown> } | { ok: false; error: string } {
  const cleaned: Record<string, unknown> = {}
  for (const fieldId of fieldIds) {
    const field = entity.fields[fieldId]
    if (!field) continue
    const val = values[fieldId]
    if (field.type === "boolean") {
      cleaned[fieldId] = Boolean(val)
      continue
    }
    if (field.type === "tags") {
      const list = normalizeTagsValue(val)
      if (field.required && list.length === 0) {
        return { ok: false, error: `${field.label} needs at least one tag.` }
      }
      if (list.length > 0) cleaned[fieldId] = list
      continue
    }
    if (field.type === "rating") {
      const num = Number(val)
      if (field.required && (!Number.isFinite(num) || num < 1)) {
        return { ok: false, error: `Please choose a rating for ${field.label}.` }
      }
      if (Number.isFinite(num) && num >= 1) cleaned[fieldId] = num
      continue
    }
    if (field.type === "progress") {
      const num = Number(val)
      cleaned[fieldId] = Number.isFinite(num) ? Math.max(0, Math.min(100, Math.round(num))) : 0
      continue
    }
    if (field.type === "number" || field.type === "currency") {
      if (val === "" || val === null || val === undefined) {
        if (field.required) {
          return { ok: false, error: `${field.label} is required.` }
        }
        continue
      }
      const num = Number(val)
      if (!Number.isFinite(num)) {
        return { ok: false, error: `${field.label} must be a valid number.` }
      }
      cleaned[fieldId] = num
      continue
    }
    const strVal = typeof val === "string" ? val.trim() : String(val ?? "").trim()
    if (field.required && !strVal) {
      return { ok: false, error: `${field.label} is required.` }
    }
    if (field.type === "url" && strVal && !isSafeHttpUrl(strVal)) {
      return { ok: false, error: `${field.label} must start with https:// or http://.` }
    }
    if (field.type === "image" && strVal && !isSafeImageUrl(strVal)) {
      return { ok: false, error: `${field.label} must be a valid https:// or image link.` }
    }
    if (strVal !== "") {
      cleaned[fieldId] = field.type === "textarea" ? String(val ?? "") : strVal
    }
  }
  return { ok: true, cleaned }
}
