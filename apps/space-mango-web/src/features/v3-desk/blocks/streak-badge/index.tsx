import { useMemo } from "react"
import { Flame } from "lucide-react"
import type { SpaceBlockFor } from "@space-mango/spec"
import { formatLocalDateKey, pickDateField, toDateKey } from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

export default function StreakBadgeBlock({
  block,
  document,
  recordsByEntity,
}: BlockComponentProps<SpaceBlockFor<"streak-badge">>) {
  const entity = document.entities[block.props.entityId]
  const records = useMemo(
    () => (recordsByEntity[block.props.entityId] ?? []).filter((r) => !r.archived),
    [recordsByEntity, block.props.entityId],
  )
  const dateFieldId = pickDateField(entity, [block.props.dateFieldId])

  const { currentStreak, totalDays } = useMemo(() => {
    const daySet = new Set<string>()
    for (const rec of records) {
      const raw = dateFieldId ? rec.values[dateFieldId] : rec.updatedAt
      const key = toDateKey(raw) || toDateKey(rec.updatedAt)
      if (key) daySet.add(key)
    }
    if (daySet.size === 0) return { currentStreak: 0, totalDays: 0 }

    const today = new Date()
    const todayKey = formatLocalDateKey(today)
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
    const yesterdayKey = formatLocalDateKey(yesterday)

    let cursor: Date | null = null
    if (daySet.has(todayKey)) {
      cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate())
    } else if (daySet.has(yesterdayKey)) {
      cursor = yesterday
    }

    let streak = 0
    while (cursor && daySet.has(formatLocalDateKey(cursor))) {
      streak += 1
      cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() - 1)
    }
    return { currentStreak: streak, totalDays: daySet.size }
  }, [records, dateFieldId])

  const unit = block.props.unit || "day"
  const targetDays = block.props.targetDays

  return (
    <div className="v3-streak-block" role="status" aria-label={block.props.title || "Streak"}>
      <div className="v3-streak-flame" style={{ color: "inherit" }} aria-hidden="true">
        <Flame size={18} strokeWidth={1.5} color="currentColor" />
      </div>
      <div className="v3-streak-body">
        <strong className="v3-streak-count tabular-nums">
          {currentStreak > 0
            ? `${currentStreak}-${unit} streak`
            : "Ready to start your streak"}
        </strong>
        <span className="v3-streak-meta tabular-nums">
          {block.props.title || block.props.label || `${totalDays} active ${totalDays === 1 ? unit : `${unit}s`}`}
          {targetDays ? ` · Goal: ${targetDays} ${unit}s` : ""}
        </span>
      </div>
    </div>
  )
}
