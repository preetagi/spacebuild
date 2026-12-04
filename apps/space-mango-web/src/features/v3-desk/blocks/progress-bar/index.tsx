import type { SpaceBlockFor } from "@space-mango/spec"
import { computeLocalQueryValue, formatCurrencyValue } from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

export default function ProgressBarBlock({
  block,
  document,
  recordsByEntity,
  queries,
}: BlockComponentProps<SpaceBlockFor<"progress-bar">>) {
  const { queryId, targetQueryId, entityId, fieldId, targetValue, value, max, unit, title, label } =
    block.props

  let current = 0
  if (queryId) {
    const qRes = queries[queryId]?.value
    const computed =
      qRes !== undefined
        ? qRes
        : computeLocalQueryValue(document.queries?.[queryId], recordsByEntity)
    current = computed ?? 0
  } else if (entityId && fieldId) {
    const rows = (recordsByEntity[entityId] ?? []).filter((r) => !r.archived)
    const nums = rows.map((r) => Number(r.values[fieldId])).filter((n) => Number.isFinite(n))
    const fType = document.entities?.[entityId]?.fields?.[fieldId]?.type
    if (nums.length > 0) {
      current =
        fType === "progress"
          ? nums.reduce((a, b) => a + b, 0) / nums.length
          : nums.reduce((a, b) => a + b, 0)
    }
  } else if (typeof value === "number" && Number.isFinite(value)) {
    current = value
  }

  let target = typeof targetValue === "number" ? targetValue : typeof max === "number" ? max : 100
  if (targetQueryId) {
    const tRes = queries[targetQueryId]?.value
    const computedTarget =
      tRes !== undefined
        ? tRes
        : computeLocalQueryValue(document.queries?.[targetQueryId], recordsByEntity)
    if (computedTarget !== null && computedTarget > 0) {
      target = computedTarget
    }
  }

  const safeTarget = target > 0 ? target : 100
  const pct = Math.max(0, Math.min(100, Math.round((current / safeTarget) * 100)))
  const currencyField =
    entityId && fieldId ? document.entities?.[entityId]?.fields?.[fieldId] : undefined
  const isCurrency = currencyField?.type === "currency"

  const formatNum = (n: number) =>
    isCurrency
      ? formatCurrencyValue(n, currencyField?.currencyCode)
      : `${Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 1 })}${unit ? ` ${unit}` : ""}`

  return (
    <div className="v3-progress-block" aria-label={title || label || "Progress"}>
      <div className="v3-progress-block-head">
        <span className="v3-block-title">{title || label || "Progress"}</span>
        <span className="v3-progress-badge tabular-nums">{pct}%</span>
      </div>
      <div className="v3-progress-block-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="v3-progress-block-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="v3-progress-block-meta tabular-nums">
        <span>{formatNum(current)}</span>
        <span>Goal: {formatNum(safeTarget)}</span>
      </div>
    </div>
  )
}
