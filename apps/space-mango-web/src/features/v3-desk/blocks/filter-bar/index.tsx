import { useMemo } from "react"
import { Search, X } from "lucide-react"
import type { SpaceBlockFor } from "@space-mango/spec"
import { normalizeTagsValue, pickStatusField } from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"
import { EMPTY_VIEW_FILTER } from "../shared/viewFilterStore"

export default function FilterBarBlock({
  block,
  document,
  recordsByEntity,
  resolvedViewFilter,
  setResolvedViewFilter,
}: BlockComponentProps<SpaceBlockFor<"filter-bar">>) {
  const entityId = block.props.entityId || Object.keys(document.entities || {})[0] || ""
  const entity = entityId ? document.entities[entityId] : undefined
  const records = useMemo(
    () => (entityId ? (recordsByEntity[entityId] ?? []).filter((r) => !r.archived) : []),
    [recordsByEntity, entityId],
  )

  const statusFieldId = pickStatusField(entity, [block.props.statusFieldId])
  const tagFieldId =
    block.props.tagFieldId ||
    Object.entries(entity?.fields ?? {}).find(([, f]) => f.type === "tags")?.[0]

  const statusOptions = useMemo(() => {
    if (!statusFieldId || !entity?.fields[statusFieldId]) return []
    const defined = entity.fields[statusFieldId].options ?? []
    const seen = new Set(defined)
    for (const r of records) {
      const v = String(r.values[statusFieldId] ?? "").trim()
      if (v) seen.add(v)
    }
    return Array.from(seen)
  }, [entity, statusFieldId, records])

  const tagOptions = useMemo(() => {
    if (!tagFieldId) return []
    const seen = new Set<string>(entity?.fields[tagFieldId]?.options ?? [])
    for (const r of records) {
      for (const t of normalizeTagsValue(r.values[tagFieldId])) {
        seen.add(t)
      }
    }
    return Array.from(seen)
  }, [entity, tagFieldId, records])

  const hasActive = Boolean(
    resolvedViewFilter.search ||
      resolvedViewFilter.status ||
      resolvedViewFilter.tag ||
      resolvedViewFilter.dateFrom ||
      resolvedViewFilter.dateTo,
  )

  return (
    <div className="v3-filterbar" role="search" aria-label={block.props.title || "Filter items"}>
      {block.props.title && <span className="v3-filterbar-title">{block.props.title}</span>}
      <div className="v3-filterbar-controls">
        {block.props.searchEnabled !== false && block.props.searchable !== false && (
          <label className="v3-search-box v3-filterbar-search">
            <Search size={16} strokeWidth={1.5} aria-hidden="true" />
            <span className="v3-sr-only">Search items</span>
            <input
              type="search"
              className="v3-search-input"
              placeholder="Filter items"
              value={resolvedViewFilter.search}
              onChange={(e) => setResolvedViewFilter({ ...resolvedViewFilter, search: e.target.value })}
            />
          </label>
        )}

        {statusOptions.length > 0 && (
          <select
            className="v3-select v3-select--compact v3-filterbar-select"
            aria-label="Filter by status"
            value={resolvedViewFilter.status}
            onChange={(e) => setResolvedViewFilter({ ...resolvedViewFilter, status: e.target.value })}
          >
            <option value="">All statuses</option>
            {statusOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        )}

        {tagOptions.length > 0 && (
          <select
            className="v3-select v3-select--compact v3-filterbar-select"
            aria-label="Filter by tag"
            value={resolvedViewFilter.tag}
            onChange={(e) => setResolvedViewFilter({ ...resolvedViewFilter, tag: e.target.value })}
          >
            <option value="">All tags</option>
            {tagOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        )}

        {hasActive && (
          <button
            type="button"
            className="v3-btn v3-btn--ghost-xs"
            onClick={() => setResolvedViewFilter(EMPTY_VIEW_FILTER)}
          >
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>Clear</span>
          </button>
        )}
      </div>
    </div>
  )
}
