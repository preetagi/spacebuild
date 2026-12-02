import { useMemo } from "react"
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import type { SpaceBlockFor } from "@space-mango/spec"
import {
  applyViewFilter,
  CHART_PALETTE,
  formatLocalDateKey,
  resolveRecordFieldValue,
} from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

type ChartAggregate = "sum" | "count" | "avg" | "min" | "max"
type DateBucketMode = "none" | "day" | "week" | "month"

function parseChartDate(raw: unknown): Date | null {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw
  }
  if (typeof raw !== "string" || !raw.trim()) return null
  const trimmed = raw.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split("-").map(Number)
    const dt = new Date(y, m - 1, d)
    return Number.isNaN(dt.getTime()) ? null : dt
  }
  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function resolveChartBucket(
  rawValue: unknown,
  dateBucket: DateBucketMode,
): { key: string; label: string; sortKey: string | null } {
  if (dateBucket === "none") {
    const label =
      rawValue === undefined || rawValue === null || rawValue === ""
        ? "Other"
        : String(rawValue)
    return { key: label, label, sortKey: null }
  }

  const dt = parseChartDate(rawValue)
  if (!dt) {
    return { key: "__other__", label: "Other", sortKey: "\uffff" }
  }

  if (dateBucket === "day") {
    const key = formatLocalDateKey(dt)
    const label = dt.toLocaleDateString(undefined, { month: "short", day: "numeric" })
    return { key, label, sortKey: key }
  }

  if (dateBucket === "week") {
    const day = dt.getDay()
    const diff = day === 0 ? -6 : 1 - day
    const weekStart = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + diff)
    const key = formatLocalDateKey(weekStart)
    const label = `Wk ${weekStart.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
    return { key, label, sortKey: key }
  }

  // month
  const year = dt.getFullYear()
  const month = String(dt.getMonth() + 1).padStart(2, "0")
  const key = `${year}-${month}-01`
  const label = dt.toLocaleDateString(undefined, { month: "short", year: "numeric" })
  return { key, label, sortKey: key }
}

function finalizeAggregation(
  aggregate: ChartAggregate,
  count: number,
  values: number[],
): number {
  if (aggregate === "count") return count
  if (values.length === 0) return 0
  if (aggregate === "min") return Math.min(...values)
  if (aggregate === "max") return Math.max(...values)
  const sum = values.reduce((acc, n) => acc + n, 0)
  if (aggregate === "avg") return Math.round((sum / values.length) * 100) / 100
  return Math.round(sum * 100) / 100
}

export default function ChartBlock({
  block,
  document,
  recordsByEntity,
  resolvedViewFilter,
}: BlockComponentProps<SpaceBlockFor<"chart">>) {
  const entity = document.entities[block.props.entityId]
  const records = useMemo(() => {
    const active = (recordsByEntity[block.props.entityId] ?? []).filter((r) => !r.archived)
    return applyViewFilter(active, resolvedViewFilter, entity)
  }, [recordsByEntity, block.props.entityId, resolvedViewFilter, entity])

  const aggregate: ChartAggregate = block.props.aggregate ?? "sum"
  const dateBucket: DateBucketMode = block.props.dateBucket ?? "none"

  const series = useMemo(() => {
    const grouped = new Map<
      string,
      { label: string; sortKey: string | null; count: number; values: number[] }
    >()

    for (const rec of records) {
      const rawX = resolveRecordFieldValue(rec, block.props.xFieldId, entity)
      const bucketMeta = resolveChartBucket(rawX, dateBucket)

      let entry = grouped.get(bucketMeta.key)
      if (!entry) {
        entry = {
          label: bucketMeta.label,
          sortKey: bucketMeta.sortKey,
          count: 0,
          values: [],
        }
        grouped.set(bucketMeta.key, entry)
      }
      entry.count += 1

      if (aggregate !== "count") {
        if (!block.props.yFieldId) {
          entry.values.push(1)
        } else {
          const rawMetric = resolveRecordFieldValue(rec, block.props.yFieldId, entity)
          const num =
            typeof rawMetric === "number"
              ? rawMetric
              : rawMetric === null || rawMetric === undefined || rawMetric === ""
                ? Number.NaN
                : Number(rawMetric)
          if (Number.isFinite(num)) {
            entry.values.push(num)
          }
        }
      }
    }

    const entries = Array.from(grouped.values())
    if (dateBucket !== "none") {
      entries.sort((a, b) => (a.sortKey ?? "").localeCompare(b.sortKey ?? ""))
    }

    return entries.map((entry) => ({
      label: entry.label,
      value: finalizeAggregation(aggregate, entry.count, entry.values),
    }))
  }, [records, entity, block.props.xFieldId, block.props.yFieldId, aggregate, dateBucket])

  const yField = block.props.yFieldId ? entity?.fields[block.props.yFieldId] : undefined
  const yFieldLabel =
    aggregate === "count"
      ? yField
        ? `Count · ${yField.label}`
        : "Count"
      : !yField
        ? "Count"
        : aggregate === "sum"
          ? yField.label
          : `${yField.label} (${aggregate})`

  return (
    <div className="v3-chart-block">
      <div className="v3-block-header">
        {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
        <span className="v3-chart-subtitle">{yFieldLabel}</span>
      </div>

      {series.length === 0 ? (
        <div className="v3-table-empty" role="status">
          <p>No chart data yet.</p>
          <span>Entries will show here automatically as they are logged.</span>
        </div>
      ) : (
        <div className="v3-recharts-wrap" style={{ width: "100%", height: 220 }}>
          <ResponsiveContainer width="100%" height="100%">
            {block.props.chartType === "line" ? (
              <LineChart data={series} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(15, 29, 58, 0.08)" />
                <XAxis dataKey="label" tick={{ fill: "#53627A", fontSize: 12 }} />
                <YAxis tick={{ fill: "#53627A", fontSize: 12 }} />
                <Tooltip />
                <Line
                  type="monotone"
                  dataKey="value"
                  stroke="#F4A236"
                  strokeWidth={3}
                  dot={{ fill: "#0F1D3A", r: 4 }}
                />
              </LineChart>
            ) : block.props.chartType === "area" ? (
              <AreaChart data={series} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(15, 29, 58, 0.08)" />
                <XAxis dataKey="label" tick={{ fill: "#53627A", fontSize: 12 }} />
                <YAxis tick={{ fill: "#53627A", fontSize: 12 }} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="value"
                  stroke="#F4A236"
                  fill="rgba(244, 162, 54, 0.25)"
                  strokeWidth={2.5}
                />
              </AreaChart>
            ) : block.props.chartType === "donut" ? (
              <PieChart>
                <Tooltip />
                <Pie
                  data={series}
                  dataKey="value"
                  nameKey="label"
                  innerRadius={48}
                  outerRadius={80}
                  paddingAngle={3}
                >
                  {series.map((entry, idx) => (
                    <Cell key={entry.label} fill={CHART_PALETTE[idx % CHART_PALETTE.length]} />
                  ))}
                </Pie>
              </PieChart>
            ) : (
              <BarChart data={series} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(15, 29, 58, 0.08)" />
                <XAxis dataKey="label" tick={{ fill: "#53627A", fontSize: 12 }} />
                <YAxis tick={{ fill: "#53627A", fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                  {series.map((entry, idx) => (
                    <Cell key={entry.label} fill={CHART_PALETTE[idx % CHART_PALETTE.length]} />
                  ))}
                </Bar>
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}
