import { useMemo, useState } from "react"
import { Diamond, GitBranch, List, SlidersHorizontal } from "lucide-react"
import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"
import { applyViewFilter, canWriteAccess, pickPrimaryLabelField } from "../shared/formatters"
import type { SpaceRecord } from "../../desk/ui-types"

const DAY_MS = 86400_000

function parseDateMs(raw: unknown): number | null {
  if (raw == null || raw === "") return null
  const ms = Date.parse(String(raw))
  return Number.isFinite(ms) ? ms : null
}

function toIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function normalizeDepIds(raw: unknown): string[] {
  if (raw == null || raw === "") return []
  if (Array.isArray(raw)) return raw.map((v) => String(v ?? "").trim()).filter(Boolean)
  return String(raw)
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
}

export default function DependencyGanttBlock({
  block,
  document,
  access,
  effectiveReadOnly,
  recordsByEntity,
  resolvedViewFilter,
  onUpdateRecord,
  openRowDetail,
}: BlockComponentProps<SpaceBlockFor<"dependency-gantt">>) {
  const entity = document.entities[block.props.entityId]
  const [viewMode, setViewMode] = useState<"timeline" | "list">("timeline")
  const [errorMsg, setErrorMsg] = useState("")
  const [busyId, setBusyId] = useState<string | null>(null)

  const records = useMemo(() => {
    const active = (recordsByEntity[block.props.entityId] ?? []).filter((r) => !r.archived)
    return applyViewFilter(active, resolvedViewFilter, entity)
  }, [recordsByEntity, block.props.entityId, resolvedViewFilter, entity])

  const labelFieldId = pickPrimaryLabelField(entity, [block.props.titleFieldId])
  const startFieldId = block.props.startDateFieldId
  const endFieldId = block.props.endDateFieldId
  const depFieldId = block.props.dependencyFieldId
  const milestoneFieldId = block.props.milestoneFieldId
  const writable = canWriteAccess(access, effectiveReadOnly)

  const parsedItems = useMemo(() => {
    return records.map((rec) => {
      const startMs = parseDateMs(rec.values[startFieldId])
      const endMs = parseDateMs(rec.values[endFieldId]) ?? startMs
      const isMilestone =
        Boolean(milestoneFieldId && rec.values[milestoneFieldId]) ||
        (startMs !== null && endMs !== null && Math.abs(endMs - startMs) < DAY_MS)
      const deps = depFieldId ? normalizeDepIds(rec.values[depFieldId]) : []
      const label = labelFieldId ? String(rec.values[labelFieldId] ?? "Untitled") : rec.id
      return { record: rec, label, startMs, endMs, isMilestone, deps }
    })
  }, [records, startFieldId, endFieldId, depFieldId, milestoneFieldId, labelFieldId])

  const [defaultNowMs] = useState(() => Date.now())

  const { minMs, spanMs } = useMemo(() => {
    const allDates = parsedItems
      .flatMap((it) => [it.startMs, it.endMs])
      .filter((v): v is number => v !== null)
    if (allDates.length === 0) {
      return { minMs: defaultNowMs, spanMs: 14 * DAY_MS }
    }
    const min = Math.min(...allDates)
    const max = Math.max(...allDates)
    return { minMs: min, spanMs: Math.max(7 * DAY_MS, max - min + DAY_MS) }
  }, [parsedItems, defaultNowMs])

  const labelById = useMemo(() => {
    const map = new Map<string, string>()
    for (const it of parsedItems) map.set(it.record.id, it.label)
    return map
  }, [parsedItems])

  if (!entity) {
    return (
      <div className="v3-block-empty" role="status">
        Dependency timeline needs an entity with start and end dates.
      </div>
    )
  }

  async function shiftTaskByDays(item: (typeof parsedItems)[number], deltaDays: number) {
    if (!writable || item.startMs === null) return
    setBusyId(item.record.id)
    setErrorMsg("")
    try {
      const nextStart = toIsoDate(item.startMs + deltaDays * DAY_MS)
      const nextEnd = toIsoDate((item.endMs ?? item.startMs) + deltaDays * DAY_MS)
      await onUpdateRecord(block.props.entityId, item.record.id, {
        [startFieldId]: nextStart,
        [endFieldId]: nextEnd,
      })
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update schedule dates.")
    } finally {
      setBusyId(null)
    }
  }

  function openDetail(rec: SpaceRecord) {
    openRowDetail(block.props.entityId, rec)
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-stone-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {block.props.title && <h3 className="text-sm font-semibold text-stone-900">{block.props.title}</h3>}
          <p className="text-xs text-stone-500">
            {parsedItems.length} scheduled item{parsedItems.length === 1 ? "" : "s"}
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 p-0.5">
          <button
            type="button"
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
              viewMode === "timeline" ? "bg-white text-stone-900 shadow-xs" : "text-stone-600"
            }`}
            onClick={() => setViewMode("timeline")}
          >
            <SlidersHorizontal size={13} aria-hidden="true" />
            Timeline
          </button>
          <button
            type="button"
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
              viewMode === "list" ? "bg-white text-stone-900 shadow-xs" : "text-stone-600"
            }`}
            onClick={() => setViewMode("list")}
          >
            <List size={13} aria-hidden="true" />
            List
          </button>
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {errorMsg}
        </div>
      )}

      {parsedItems.length === 0 ? (
        <div className="rounded-lg border border-dashed border-stone-200 p-6 text-center text-xs text-stone-500">
          No scheduled tasks yet. Add records with start and end dates to populate the timeline.
        </div>
      ) : viewMode === "list" ? (
        <ul className="divide-y divide-stone-100" role="list" aria-label="Dependency timeline list">
          {parsedItems.map((item) => (
            <li key={item.record.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <button
                type="button"
                className="flex flex-col text-left hover:underline"
                onClick={() => openDetail(item.record)}
              >
                <span className="flex items-center gap-1.5 text-sm font-medium text-stone-900">
                  {item.isMilestone && <Diamond size={12} className="text-amber-600" aria-label="Milestone" />}
                  {item.label}
                </span>
                <span className="text-xs text-stone-500">
                  {item.startMs ? toIsoDate(item.startMs) : "Unscheduled"}
                  {item.endMs && item.endMs !== item.startMs ? ` → ${toIsoDate(item.endMs)}` : ""}
                  {item.deps.length > 0 && ` · Depends on ${item.deps.map((d) => labelById.get(d) ?? d).join(", ")}`}
                </span>
              </button>
              {writable && item.startMs !== null && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={busyId === item.record.id}
                    className="rounded border border-stone-200 px-2 py-0.5 text-xs text-stone-700 hover:bg-stone-100"
                    onClick={() => void shiftTaskByDays(item, -1)}
                  >
                    -1d
                  </button>
                  <button
                    type="button"
                    disabled={busyId === item.record.id}
                    className="rounded border border-stone-200 px-2 py-0.5 text-xs text-stone-700 hover:bg-stone-100"
                    onClick={() => void shiftTaskByDays(item, 1)}
                  >
                    +1d
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-col gap-2 overflow-x-auto">
          <div className="flex justify-between border-b border-stone-100 pb-1 text-[11px] font-medium text-stone-400">
            <span>{toIsoDate(minMs)}</span>
            <span>{toIsoDate(minMs + Math.round(spanMs / 2))}</span>
            <span>{toIsoDate(minMs + spanMs)}</span>
          </div>
          {parsedItems.map((item) => {
            const leftPct = item.startMs !== null ? Math.max(0, Math.min(94, ((item.startMs - minMs) / spanMs) * 100)) : 0
            const durationMs = item.startMs !== null && item.endMs !== null ? Math.max(DAY_MS, item.endMs - item.startMs + DAY_MS) : DAY_MS
            const widthPct = item.startMs !== null ? Math.max(4, Math.min(100 - leftPct, (durationMs / spanMs) * 100)) : 0
            return (
              <div key={item.record.id} className="grid grid-cols-[minmax(120px,180px)_1fr] items-center gap-3 py-1">
                <div className="min-w-0">
                  <button
                    type="button"
                    className="truncate text-left text-xs font-medium text-stone-800 hover:text-amber-700 hover:underline"
                    onClick={() => openDetail(item.record)}
                  >
                    {item.label}
                  </button>
                  {item.deps.length > 0 && (
                    <div className="flex items-center gap-1 text-[10px] text-stone-500">
                      <GitBranch size={10} aria-hidden="true" />
                      <span className="truncate">After: {item.deps.map((d) => labelById.get(d) ?? d).join(", ")}</span>
                    </div>
                  )}
                </div>
                <div className="relative h-7 rounded-md bg-stone-50">
                  {item.startMs === null ? (
                    <span className="px-2 text-[11px] leading-7 text-stone-400">No dates set</span>
                  ) : item.isMilestone ? (
                    <button
                      type="button"
                      title={`${item.label} (${toIsoDate(item.startMs)})`}
                      style={{ left: `${leftPct}%` }}
                      onClick={() => openDetail(item.record)}
                      className="absolute top-1/2 -translate-y-1/2 rounded-sm bg-amber-500 p-1 text-white shadow-xs hover:bg-amber-600"
                    >
                      <Diamond size={12} aria-hidden="true" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      title={`${item.label}: ${toIsoDate(item.startMs)} → ${toIsoDate(item.endMs ?? item.startMs)}`}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      onClick={() => openDetail(item.record)}
                      className="absolute top-1 h-5 truncate rounded-md bg-amber-500/90 px-2 text-left text-[11px] font-medium text-white shadow-xs hover:bg-amber-600"
                    >
                      {item.label}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
