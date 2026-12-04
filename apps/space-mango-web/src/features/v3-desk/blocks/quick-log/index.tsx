import { useEffect, useMemo, useRef, useState } from "react"
import { Check, LoaderCircle, Plus } from "lucide-react"
import type { SpaceBlockFor, SpaceEntityDefinition } from "@space-mango/spec"
import {
  applyRequiredRecordDefaults,
  canWriteAccess,
  formatCellValue,
  pickPrimaryLabelField,
} from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

interface NormalizedPreset {
  key: string
  label: string
  values: Record<string, unknown>
}

function summarizePresetValues(
  values: Record<string, unknown>,
  entity?: SpaceEntityDefinition,
): string {
  const parts: string[] = []
  for (const [fid, val] of Object.entries(values)) {
    if (val === null || val === undefined || val === "") continue
    const field = entity?.fields[fid]
    parts.push(field ? formatCellValue(val, field) : String(val))
    if (parts.length >= 2) break
  }
  return parts.join(" · ") || "Preset"
}

function normalizeQuickLogPresets(
  rawPresets: SpaceBlockFor<"quick-log">["props"]["presets"],
  entity: SpaceEntityDefinition | undefined,
  preferredFieldId?: string,
): NormalizedPreset[] {
  if (!Array.isArray(rawPresets) || rawPresets.length === 0) return []

  const numericFieldId =
    (preferredFieldId &&
    entity?.fields[preferredFieldId] &&
    (entity.fields[preferredFieldId].type === "number" ||
      entity.fields[preferredFieldId].type === "currency" ||
      entity.fields[preferredFieldId].type === "progress")
      ? preferredFieldId
      : Object.entries(entity?.fields ?? {}).find(
          ([, f]) =>
            !f.formula &&
            (f.type === "number" || f.type === "currency" || f.type === "progress"),
        )?.[0]) ?? preferredFieldId

  const textFieldId =
    (preferredFieldId && entity?.fields[preferredFieldId] ? preferredFieldId : undefined) ??
    pickPrimaryLabelField(entity)

  const normalized: NormalizedPreset[] = []
  rawPresets.forEach((raw, idx) => {
    if (typeof raw === "number" && Number.isFinite(raw)) {
      const targetFid = numericFieldId
      const field = targetFid ? entity?.fields[targetFid] : undefined
      normalized.push({
        key: `preset-${idx}`,
        label: field ? formatCellValue(raw, field) : String(raw),
        values: targetFid ? { [targetFid]: raw } : {},
      })
      return
    }

    if (typeof raw === "string") {
      const trimmed = raw.trim()
      if (!trimmed) return
      normalized.push({
        key: `preset-${idx}`,
        label: trimmed,
        values: textFieldId ? { [textFieldId]: trimmed } : {},
      })
      return
    }

    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const obj = raw as Record<string, unknown>
      const maybeValues = obj.values
      if (maybeValues && typeof maybeValues === "object" && !Array.isArray(maybeValues)) {
        const values = maybeValues as Record<string, unknown>
        const label =
          typeof obj.label === "string" && obj.label.trim()
            ? obj.label.trim()
            : typeof obj.name === "string" && obj.name.trim()
              ? obj.name.trim()
              : summarizePresetValues(values, entity)
        normalized.push({ key: `preset-${idx}`, label, values })
        return
      }

      const hasEntityLabelField = Boolean(entity?.fields?.label)
      const explicitLabel =
        typeof obj.label === "string" && obj.label.trim() ? obj.label.trim() : undefined
      const values: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(obj)) {
        if (k === "label" && !hasEntityLabelField) continue
        values[k] = v
      }
      const label = explicitLabel ?? summarizePresetValues(values, entity)
      normalized.push({ key: `preset-${idx}`, label, values })
    }
  })

  return normalized
}

export default function QuickLogBlock({
  block,
  document,
  access,
  effectiveReadOnly,
  onCreateRecord,
  onRecordCreated,
}: BlockComponentProps<SpaceBlockFor<"quick-log">>) {
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null)
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current)
    }
  }, [])

  const writable = canWriteAccess(access, effectiveReadOnly)
  const entity = document.entities[block.props.entityId]
  const buttonText =
    block.props.buttonLabel || block.props.label || block.props.title || "Quick log"

  const presets = useMemo(
    () => normalizeQuickLogPresets(block.props.presets, entity, block.props.fieldId),
    [block.props.presets, entity, block.props.fieldId],
  )

  async function submitQuickLog(
    tapKey: string,
    overrideValues: Record<string, unknown> = {},
    feedbackLabel?: string,
  ) {
    if (!writable || busyKey !== null || !entity) return
    setBusyKey(tapKey)
    setStatusMsg(null)
    try {
      const payload: Record<string, unknown> = {
        ...(block.props.defaultValues ?? {}),
        ...overrideValues,
      }

      if (block.props.fieldId && payload[block.props.fieldId] === undefined) {
        const f = entity.fields[block.props.fieldId]
        if (f && (f.type === "number" || f.type === "currency" || f.type === "progress")) {
          payload[block.props.fieldId] = block.props.increment ?? 1
        } else if (f?.type === "boolean") {
          payload[block.props.fieldId] = true
        }
      }

      const finalPayload = applyRequiredRecordDefaults(
        entity,
        payload,
        feedbackLabel || buttonText,
        block.props.increment ?? 1,
      )

      const res = await onCreateRecord(block.props.entityId, finalPayload)
      setConfirmedKey(tapKey)
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current)
      confirmTimerRef.current = setTimeout(() => setConfirmedKey(null), 1800)

      setStatusMsg({
        ok: true,
        text:
          res.status === "awaiting_approval"
            ? res.message || "Sent for approval"
            : feedbackLabel
              ? `Logged ${feedbackLabel}`
              : "Logged",
      })
      onRecordCreated?.()
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Could not log right now",
      })
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="v3-quicklog-block">
      <div className="v3-quicklog-info">
        {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
        {block.props.description && (
          <p className="v3-quicklog-meta">{block.props.description}</p>
        )}
      </div>

      <div className="v3-quicklog-actions">
        {presets.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Quick presets"
          >
            {presets.map((preset) => {
              const isBusy = busyKey === preset.key
              const isConfirmed = confirmedKey === preset.key
              return (
                <button
                  key={preset.key}
                  type="button"
                  disabled={!writable || busyKey !== null || !entity}
                  onClick={() => void submitQuickLog(preset.key, preset.values, preset.label)}
                  className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--v3-focus)] disabled:cursor-not-allowed disabled:opacity-55 ${
                    isConfirmed
                      ? "border-[var(--sm-accent)] bg-[var(--v3-warning-bg)] text-[var(--sm-ink)]"
                      : "border-[var(--sm-border-strong)] bg-[var(--sm-surface-subtle)] text-[var(--sm-ink)] hover:border-[var(--sm-accent)] hover:bg-[var(--sm-surface-tinted)]"
                  }`}
                >
                  {isBusy ? (
                    <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />
                  ) : isConfirmed ? (
                    <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                  )}
                  <span>{isBusy ? "Logging" : preset.label}</span>
                </button>
              )
            })}
          </div>
        )}

        <button
          type="button"
          className="v3-btn v3-btn--primary v3-quicklog-btn min-h-[44px]"
          disabled={!writable || busyKey !== null || !entity}
          onClick={() => void submitQuickLog("primary")}
        >
          {busyKey === "primary" ? (
            <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
          )}
          <span>{busyKey === "primary" ? "Logging" : buttonText}</span>
        </button>

        {statusMsg && (
          <span
            role="status"
            className={`v3-quicklog-status ${
              statusMsg.ok ? "v3-quicklog-status--ok" : "v3-quicklog-status--err"
            }`}
          >
            {statusMsg.text}
          </span>
        )}
      </div>
    </div>
  )
}
