import { useMemo, useState } from "react"
import { AlertTriangle, List, MapPin } from "lucide-react"
import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"
import { applyViewFilter, pickPrimaryLabelField } from "../shared/formatters"
import type { SpaceRecord } from "../../desk/ui-types"

function parseCoordinate(raw: unknown, min: number, max: number): number | null {
  if (raw == null || raw === "" || typeof raw === "boolean") return null
  const num = typeof raw === "number" ? raw : Number(raw)
  if (!Number.isFinite(num) || num < min || num > max) return null
  return num
}

/**
 * Coordinate-only local Map block (#11).
 * Plots explicit numeric lat [-90, 90] and lng [-180, 180] strictly in-browser with
 * ZERO external map tile requests and ZERO background geocoding.
 */
export default function MapBlock({
  block,
  document,
  recordsByEntity,
  resolvedViewFilter,
  openRowDetail,
}: BlockComponentProps<SpaceBlockFor<"map">>) {
  const entity = document.entities[block.props.entityId]
  const [viewMode, setViewMode] = useState<"map" | "list">(block.props.defaultView ?? "map")

  const records = useMemo(() => {
    const active = (recordsByEntity[block.props.entityId] ?? []).filter((r) => !r.archived)
    return applyViewFilter(active, resolvedViewFilter, entity)
  }, [recordsByEntity, block.props.entityId, resolvedViewFilter, entity])

  const labelFieldId = pickPrimaryLabelField(entity, [block.props.labelFieldId, block.props.titleFieldId])
  const latFieldId = block.props.latitudeFieldId
  const lngFieldId = block.props.longitudeFieldId
  const categoryFieldId = block.props.statusFieldId

  const { plotted, skippedCount } = useMemo(() => {
    const valid: Array<{ record: SpaceRecord; label: string; lat: number; lng: number; category: string }> = []
    let skipped = 0
    for (const rec of records) {
      const lat = parseCoordinate(rec.values[latFieldId], -90, 90)
      const lng = parseCoordinate(rec.values[lngFieldId], -180, 180)
      if (lat === null || lng === null) {
        skipped += 1
        continue
      }
      valid.push({
        record: rec,
        label: labelFieldId ? String(rec.values[labelFieldId] ?? "Location") : rec.id,
        lat,
        lng,
        category: categoryFieldId ? String(rec.values[categoryFieldId] ?? "") : "",
      })
    }
    return { plotted: valid, skippedCount: skipped }
  }, [records, latFieldId, lngFieldId, labelFieldId, categoryFieldId])

  const bounds = useMemo(() => {
    if (plotted.length === 0) return { minLat: -60, maxLat: 75, minLng: -160, maxLng: 160 }
    const lats = plotted.map((p) => p.lat)
    const lngs = plotted.map((p) => p.lng)
    const padLat = Math.max(0.2, (Math.max(...lats) - Math.min(...lats)) * 0.25)
    const padLng = Math.max(0.2, (Math.max(...lngs) - Math.min(...lngs)) * 0.25)
    return {
      minLat: Math.max(-90, Math.min(...lats) - padLat),
      maxLat: Math.min(90, Math.max(...lats) + padLat),
      minLng: Math.max(-180, Math.min(...lngs) - padLng),
      maxLng: Math.min(180, Math.max(...lngs) + padLng),
    }
  }, [plotted])

  if (!entity) {
    return (
      <div className="v3-block-empty" role="status">
        Map needs an entity with numeric latitude and longitude fields
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--sm-border)] bg-[var(--sm-surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {block.props.title && <h3 className="text-sm font-semibold text-[var(--sm-ink)]">{block.props.title}</h3>}
          <p className="text-xs tabular-nums text-[var(--sm-ink-muted)]">
            {plotted.length} plotted pin{plotted.length === 1 ? "" : "s"} · Coordinate-only view
          </p>
        </div>
        <div className="flex items-center gap-2">
          {skippedCount > 0 && (
            <span
              role="status"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--sm-border-strong)] bg-[var(--v3-warning-bg)] px-2 py-1 text-xs font-medium tabular-nums text-[var(--sm-ink)]"
            >
              <AlertTriangle size={16} strokeWidth={1.5} aria-hidden="true" />
              {skippedCount} missing/invalid coord{skippedCount === 1 ? "" : "s"} skipped
            </span>
          )}
          <div className="flex items-center gap-1 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-surface-subtle)] p-1">
            <button
              type="button"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
                viewMode === "map"
                  ? "bg-[var(--sm-surface)] text-[var(--sm-ink)]"
                  : "text-[var(--sm-ink-muted)]"
              }`}
              onClick={() => setViewMode("map")}
            >
              <MapPin size={16} strokeWidth={1.5} aria-hidden="true" />
              Map
            </button>
            <button
              type="button"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
                viewMode === "list"
                  ? "bg-[var(--sm-surface)] text-[var(--sm-ink)]"
                  : "text-[var(--sm-ink-muted)]"
              }`}
              onClick={() => setViewMode("list")}
            >
              <List size={16} strokeWidth={1.5} aria-hidden="true" />
              List
            </button>
          </div>
        </div>
      </div>

      {plotted.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--sm-border)] p-6 text-center text-xs text-[var(--sm-ink-muted)]">
          No valid coordinates to plot — enter numeric latitude (-90 to 90) and longitude (-180 to 180) on records
        </div>
      ) : viewMode === "list" ? (
        <ul className="divide-y divide-[var(--sm-border)]" role="list" aria-label="Plotted coordinates list">
          {plotted.map((p) => (
            <li key={p.record.id} className="flex items-center justify-between gap-2 py-2">
              <button
                type="button"
                className="flex flex-col text-left hover:underline"
                onClick={() => openRowDetail(block.props.entityId, p.record)}
              >
                <span className="text-sm font-medium text-[var(--sm-ink)]">{p.label}</span>
                <span className="text-xs tabular-nums text-[var(--sm-ink-muted)]">
                  {p.lat.toFixed(4)}, {p.lng.toFixed(4)}
                  {p.category ? ` · ${p.category}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="relative overflow-hidden rounded-lg border border-[var(--sm-border)] bg-[var(--sm-surface-subtle)]">
          <svg
            viewBox="0 0 600 300"
            className="h-64 w-full select-none"
            role="img"
            aria-label={block.props.title || "Coordinate map"}
          >
            {/* Subtle local graticule grid (zero external network tile calls) */}
            {[1, 2, 3, 4, 5].map((i) => (
              <line key={`v-${i}`} x1={i * 100} y1={0} x2={i * 100} y2={300} stroke="var(--sm-border)" strokeWidth="1" />
            ))}
            {[1, 2, 3, 4].map((i) => (
              <line key={`h-${i}`} x1={0} y1={i * 60} x2={600} y2={i * 60} stroke="var(--sm-border)" strokeWidth="1" />
            ))}
            {plotted.map((p) => {
              const x = ((p.lng - bounds.minLng) / Math.max(0.0001, bounds.maxLng - bounds.minLng)) * 540 + 30
              const y = ((bounds.maxLat - p.lat) / Math.max(0.0001, bounds.maxLat - bounds.minLat)) * 240 + 30
              return (
                <g
                  key={p.record.id}
                  transform={`translate(${x}, ${y})`}
                  className="cursor-pointer"
                  role="button"
                  tabIndex={0}
                  aria-label={`${p.label} (${p.lat.toFixed(3)}, ${p.lng.toFixed(3)})`}
                  onClick={() => openRowDetail(block.props.entityId, p.record)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault()
                      openRowDetail(block.props.entityId, p.record)
                    }
                  }}
                >
                  <circle r="7" fill="var(--sm-accent)" stroke="var(--sm-surface)" strokeWidth="2" />
                  <text x="11" y="4" fontSize="12" fontWeight="600" fill="var(--sm-ink)">
                    {p.label.slice(0, 24)}
                  </text>
                </g>
              )
            })}
          </svg>
        </div>
      )}
    </div>
  )
}
