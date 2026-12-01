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
import { CHART_PALETTE } from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

export default function ChartBlock({
  block,
  document,
  recordsByEntity,
}: BlockComponentProps<SpaceBlockFor<"chart">>) {
  const entity = document.entities[block.props.entityId]
  const records = useMemo(
    () => (recordsByEntity[block.props.entityId] ?? []).filter((r) => !r.archived),
    [recordsByEntity, block.props.entityId],
  )

  const series = useMemo(() => {
    const grouped = new Map<string, number>()
    for (const rec of records) {
      const rawLabel = rec.values[block.props.xFieldId]
      const label =
        rawLabel === undefined || rawLabel === null || rawLabel === "" ? "Other" : String(rawLabel)
      const rawMetric = block.props.yFieldId ? rec.values[block.props.yFieldId] : 1
      const val = Number(rawMetric ?? 1)
      grouped.set(label, (grouped.get(label) ?? 0) + (Number.isNaN(val) ? 1 : val))
    }
    return Array.from(grouped.entries()).map(([label, value]) => ({ label, value }))
  }, [records, block.props.xFieldId, block.props.yFieldId])

  const yFieldLabel =
    (block.props.yFieldId ? entity?.fields[block.props.yFieldId]?.label : undefined) ?? "Count"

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
