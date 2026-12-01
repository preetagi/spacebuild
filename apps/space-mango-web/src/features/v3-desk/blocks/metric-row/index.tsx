import type { SpaceBlockFor } from "@space-mango/spec"
import { computeLocalQueryValue } from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

export default function MetricRowBlock({
  block,
  document,
  recordsByEntity,
  queries,
}: BlockComponentProps<SpaceBlockFor<"metric-row">>) {
  return (
    <div className="v3-metric-row" role="group" aria-label="Key numbers">
      {block.props.items.map((item, idx) => {
        const result = item.queryId ? queries[item.queryId] : undefined
        const computed =
          result?.value !== undefined
            ? result.value
            : item.queryId
              ? computeLocalQueryValue(document.queries?.[item.queryId], recordsByEntity)
              : typeof item.value === "number"
                ? item.value
                : null
        const formatted =
          computed !== null
            ? Number.isInteger(computed)
              ? computed.toLocaleString()
              : computed.toLocaleString(undefined, { maximumFractionDigits: 2 })
            : item.value !== undefined
              ? String(item.value)
              : "—"
        const variantClass = item.variant ? `v3-metric-card--${item.variant}` : ""
        return (
          <div key={`${item.queryId ?? idx}-${item.label}`} className={`v3-metric-card ${variantClass}`}>
            <span className="v3-metric-label">{item.label}</span>
            <strong className="v3-metric-value">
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
