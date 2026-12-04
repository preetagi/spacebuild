import type { SpaceBlockFor } from "@space-mango/spec"
import {
  computeLocalQueryValue,
  formatCellValue,
  formatCurrencyValue,
} from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

export default function MetricRowBlock({
  block,
  document,
  recordsByEntity,
  queries,
}: BlockComponentProps<SpaceBlockFor<"metric-row">>) {
  const items = Array.isArray(block.props?.items) ? block.props.items : []
  if (items.length === 0) return null

  return (
    <div className="v3-metric-row" role="group" aria-label="Key numbers">
      {items.map((item, idx) => {
        const querySpec = item.queryId ? document.queries?.[item.queryId] : undefined
        const queryEntity = querySpec ? document.entities?.[querySpec.entityId] : undefined
        const queryField =
          querySpec?.fieldId && queryEntity ? queryEntity.fields?.[querySpec.fieldId] : undefined
        const hasFormulaField = Boolean(queryField?.formula)

        const result = item.queryId ? queries[item.queryId] : undefined
        const computed = hasFormulaField
          ? computeLocalQueryValue(querySpec, recordsByEntity, queryEntity)
          : result?.value !== undefined
            ? result.value
            : item.queryId
              ? computeLocalQueryValue(querySpec, recordsByEntity, queryEntity)
              : typeof item.value === "number"
                ? item.value
                : null

        let formatted: string
        if (computed !== null) {
          const isNumericFieldMetric =
            Boolean(queryField) && querySpec?.aggregate !== "count"
          if (isNumericFieldMetric && !item.prefix && !item.suffix && queryField?.type === "currency") {
            formatted = formatCurrencyValue(computed, queryField.currencyCode, queryField.precision)
          } else if (
            isNumericFieldMetric &&
            !item.prefix &&
            !item.suffix &&
            queryField?.type === "progress"
          ) {
            formatted = formatCellValue(computed, queryField)
          } else if (
            isNumericFieldMetric &&
            typeof queryField?.precision === "number" &&
            Number.isInteger(queryField.precision)
          ) {
            const p = Math.max(0, Math.min(10, queryField.precision))
            formatted = computed.toLocaleString(undefined, {
              minimumFractionDigits: p,
              maximumFractionDigits: p,
            })
          } else {
            formatted = Number.isInteger(computed)
              ? computed.toLocaleString()
              : computed.toLocaleString(undefined, { maximumFractionDigits: 2 })
          }
        } else {
          formatted = item.value !== undefined ? String(item.value) : "—"
        }

        const variantClass = item.variant ? `v3-metric-card--${item.variant}` : ""
        return (
          <div key={`${item.queryId ?? idx}-${item.label}`} className={`v3-metric-card ${variantClass}`}>
            <span className="v3-metric-label">{item.label}</span>
            <strong className="v3-metric-value tabular-nums">
              {item.prefix ?? ""}
              {formatted}
              {item.suffix ?? ""}
            </strong>
          </div>
        )
      })}
    </div>
  )
}
