import { useMemo, useState } from "react"
import { Bell, Calendar as CalendarIcon, ChevronLeft, ChevronRight } from "lucide-react"
import { scheduleReminderApi } from "../../api-extensions"
import type { SpaceBlockFor } from "@space-mango/spec"
import {
  applyViewFilter,
  formatDateDisplay,
  formatLocalDateKey,
  pickDateField,
  pickPrimaryLabelField,
  pickStatusField,
  statusToneClass,
  toDateKey,
} from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"
import type { SpaceRecord } from "../../desk/ui-types"

/**
 * Slices the 7-day calendar week containing `anchorKey` (e.g. `selectedDay || todayKey`),
 * falling back to the first week if `anchorKey` is outside the rendered month grid.
 */
export function sliceCalendarWeek<T extends { key: string }>(cells: T[], anchorKey: string): T[] {
  const idx = anchorKey ? cells.findIndex((c) => c.key === anchorKey) : -1
  if (idx < 0) return cells.slice(0, 7)
  const weekStart = Math.floor(idx / 7) * 7
  return cells.slice(weekStart, weekStart + 7)
}

export default function CalendarBlock({
  block,
  document,
  effectiveSpaceId,
  actorId,
  recordsByEntity,
  resolvedViewFilter,
  openRowDetail,
}: BlockComponentProps<SpaceBlockFor<"calendar">>) {
  const entity = document.entities[block.props.entityId]
  const records = useMemo(() => {
    const active = (recordsByEntity[block.props.entityId] ?? []).filter((r) => !r.archived)
    return applyViewFilter(active, resolvedViewFilter, entity)
  }, [recordsByEntity, block.props.entityId, resolvedViewFilter, entity])

  const dateFieldId = pickDateField(entity, [block.props.dateFieldId])
  const titleFieldId = pickPrimaryLabelField(entity, [
    block.props.titleFieldId,
    block.props.labelFieldId,
    ...(block.props.fieldIds ?? []),
  ])
  const statusFieldId = pickStatusField(entity, [block.props.statusFieldId])

  const todayKey = formatLocalDateKey(new Date())
  const [monthCursor, setMonthCursor] = useState(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  })
  const [selectedDay, setSelectedDay] = useState<string>("")
  const [calMode, setCalMode] = useState<"month" | "week" | "agenda">(
    block.props.mode === "agenda" ? "agenda" : block.props.mode === "week" ? "week" : "month",
  )
  const [reminderNotice, setReminderNotice] = useState("")

  const itemsByDay = useMemo(() => {
    const grouped = new Map<string, SpaceRecord[]>()
    for (const rec of records) {
      const rawDate = dateFieldId ? rec.values[dateFieldId] : rec.updatedAt
      const key = toDateKey(rawDate)
      if (!key) continue
      const list = grouped.get(key) ?? []
      list.push(rec)
      grouped.set(key, list)
    }
    return grouped
  }, [records, dateFieldId])

  const year = monthCursor.getFullYear()
  const month = monthCursor.getMonth()
  const monthLabel = monthCursor.toLocaleDateString(undefined, { month: "long", year: "numeric" })
  const firstWeekday = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const totalCells = Math.ceil((firstWeekday + daysInMonth) / 7) * 7

  const calendarCells = useMemo(() => {
    const cells: Array<{ key: string; dayNum: number; inMonth: boolean }> = []
    for (let i = 0; i < totalCells; i++) {
      const cellDate = new Date(year, month, i - firstWeekday + 1)
      cells.push({
        key: formatLocalDateKey(cellDate),
        dayNum: cellDate.getDate(),
        inMonth: cellDate.getMonth() === month,
      })
    }
    return cells
  }, [year, month, firstWeekday, totalCells])

  const agendaDays = useMemo(() => {
    const prefix = `${year}-${String(month + 1).padStart(2, "0")}`
    const keys = Array.from(itemsByDay.keys()).sort()
    const scoped = selectedDay
      ? keys.filter((k) => k === selectedDay)
      : keys.filter((k) => k.startsWith(prefix))
    const displayKeys = scoped.length > 0 || selectedDay ? scoped : keys
    return displayKeys.map((dateKey) => ({
      dateKey,
      items: itemsByDay.get(dateKey) ?? [],
    }))
  }, [itemsByDay, year, month, selectedDay])

  if (!entity) {
    return (
      <div className="v3-block-empty" role="status">
        Calendar is waiting for a list with dates
      </div>
    )
  }

  return (
    <div className="v3-calendar-block">
      <div className="v3-calendar-toolbar">
        <div>
          {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
          <span className="v3-calendar-month-label">{monthLabel}</span>
        </div>
        <div className="v3-row-btn-group">
          <div className="mr-1 inline-flex rounded-lg border border-[var(--sm-border)] bg-[var(--sm-surface-subtle)] p-1 text-xs">
            {(["month", "week", "agenda"] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`rounded-md px-2 py-1 capitalize ${
                  calMode === m
                    ? "bg-[var(--sm-surface)] font-semibold text-[var(--sm-ink)]"
                    : "text-[var(--sm-ink-muted)]"
                }`}
                onClick={() => setCalMode(m)}
              >
                {m}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="v3-icon-btn"
            aria-label="Previous month"
            onClick={() => {
              setSelectedDay("")
              setMonthCursor((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))
            }}
          >
            <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="v3-btn v3-btn--ghost-xs"
            onClick={() => {
              const now = new Date()
              setSelectedDay("")
              setMonthCursor(new Date(now.getFullYear(), now.getMonth(), 1))
            }}
          >
            Today
          </button>
          <button
            type="button"
            className="v3-icon-btn"
            aria-label="Next month"
            onClick={() => {
              setSelectedDay("")
              setMonthCursor((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))
            }}
          >
            <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </div>

      {reminderNotice && (
        <div
          role="status"
          className="mb-2 rounded-lg border border-[var(--v3-success)] bg-[var(--v3-success-bg)] px-3 py-2 text-xs text-[var(--v3-success)]"
        >
          {reminderNotice}
        </div>
      )}

      {calMode !== "agenda" && (
      <>
      <div className="v3-calendar-weekdays" aria-hidden="true">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>

      <div className="v3-calendar-grid" role="grid" aria-label={monthLabel}>
        {(calMode === "week" ? sliceCalendarWeek(calendarCells, selectedDay || todayKey) : calendarCells).map((cell) => {
          const dayItems = itemsByDay.get(cell.key) ?? []
          const isToday = cell.key === todayKey
          const isSelected = cell.key === selectedDay
          return (
            <div
              key={cell.key}
              role="gridcell"
              aria-selected={isSelected}
              className={`v3-calendar-cell ${!cell.inMonth ? "v3-calendar-cell--outside" : ""} ${
                isToday ? "v3-calendar-cell--today" : ""
              } ${isSelected ? "v3-calendar-cell--selected" : ""}`}
              onClick={() => setSelectedDay((prev) => (prev === cell.key ? "" : cell.key))}
            >
              <span className="v3-calendar-day-num tabular-nums">{cell.dayNum}</span>
              <div className="v3-calendar-day-events">
                {dayItems.slice(0, 2).map((item) => {
                  const label = titleFieldId
                    ? String(item.values[titleFieldId] ?? "Item")
                    : "Item"
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="v3-calendar-event-pill"
                      title={label}
                      onClick={(e) => {
                        e.stopPropagation()
                        openRowDetail(block.props.entityId, item)
                      }}
                    >
                      {label}
                    </button>
                  )
                })}
                {dayItems.length > 2 && (
                  <span className="v3-calendar-more tabular-nums">+{dayItems.length - 2}</span>
                )}
              </div>
            </div>
          )
        })}
      </div>
      </>
      )}

      <div className="v3-calendar-agenda" aria-label="Schedule agenda">
        {selectedDay && (
          <div className="v3-calendar-agenda-filter">
            <span>Showing {formatDateDisplay(selectedDay)}</span>
            <button
              type="button"
              className="v3-btn v3-btn--ghost-xs"
              onClick={() => setSelectedDay("")}
            >
              Show month
            </button>
          </div>
        )}
        {agendaDays.length === 0 ? (
          <div className="v3-table-empty" role="status">
            <p>Nothing scheduled for this view yet</p>
            <span>Entries with dates will appear on the calendar automatically</span>
          </div>
        ) : (
          agendaDays.map((group) => (
            <div key={group.dateKey} className="v3-calendar-agenda-group">
              <div className="v3-calendar-agenda-date tabular-nums">
                <CalendarIcon size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>{formatDateDisplay(group.dateKey)}</span>
              </div>
              <div className="v3-calendar-agenda-items">
                {group.items.map((rec) => {
                  const title = titleFieldId
                    ? String(rec.values[titleFieldId] ?? entity.label)
                    : entity.label
                  const statusVal = statusFieldId ? rec.values[statusFieldId] : undefined
                  return (
                    <div key={rec.id} className="flex items-center gap-2">
                      <button
                        type="button"
                        className="v3-calendar-agenda-item flex-1"
                        onClick={() => openRowDetail(block.props.entityId, rec)}
                      >
                        <span className="v3-calendar-agenda-title">{title}</span>
                        {statusVal !== undefined && statusVal !== null && statusVal !== "" && (
                          <span className={`v3-status-pill ${statusToneClass(statusVal)}`}>
                            {String(statusVal)}
                          </span>
                        )}
                      </button>
                      {effectiveSpaceId && (
                        <button
                          type="button"
                          title="Set opt-in reminder"
                          aria-label={`Set reminder for ${title}`}
                          className="rounded-md border border-[var(--sm-border)] p-2 text-[var(--sm-ink-muted)] hover:border-[var(--sm-accent)] hover:text-[var(--sm-ink)]"
                          onClick={async () => {
                            try {
                              const isoDate = `${group.dateKey}T09:00:00.000Z`
                              await scheduleReminderApi(
                                effectiveSpaceId,
                                {
                                  entityId: block.props.entityId,
                                  recordId: rec.id,
                                  remindAtUtc: isoDate,
                                  optIn: true,
                                },
                                actorId,
                              )
                              setReminderNotice(`Opt-in reminder scheduled for "${title}" on ${group.dateKey}`)
                            } catch (err) {
                              setReminderNotice(err instanceof Error ? err.message : "Could not schedule reminder")
                            }
                          }}
                        >
                          <Bell size={16} strokeWidth={1.5} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
